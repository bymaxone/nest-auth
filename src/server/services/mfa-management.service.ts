/**
 * @fileoverview Changing an MFA enrolment that already exists: turning it off with a TOTP code,
 * removing it administratively, and replacing its recovery codes.
 *
 * @layer Service
 */

import { Inject, Injectable, Logger, Optional } from '@nestjs/common'

import {
  BYMAX_AUTH_EMAIL_PROVIDER,
  BYMAX_AUTH_OPTIONS,
  GUARDED_PLATFORM_USER_REPOSITORY,
  GUARDED_USER_REPOSITORY
} from '../bymax-auth.constants'
import type { ResolvedOptions } from '../config/resolved-options'
import { verifyTotp } from '../crypto/totp'
import { AUTH_ERROR_CODES } from '../errors/auth-error-codes'
import { AuthException } from '../errors/auth-exception'
import type { IAuthHooks } from '../interfaces/auth-hooks.interface'
import type { IEmailProvider } from '../interfaces/email-provider.interface'
import type {
  AuthPlatformUser,
  IPlatformUserRepository
} from '../interfaces/platform-user-repository.interface'
import type { AuthUser, IUserRepository } from '../interfaces/user-repository.interface'
import { logEvent } from '../observability/log-event'
import { AuthRedisService } from '../redis/auth-redis.service'
import { AuthHooksRef } from '../utils/auth-hooks-ref'
import { MFA_LOG_CONTEXT } from '../utils/mfa-log-context'
import { notifyMfaChange } from '../utils/mfa-notify'
import { assertPlaneTenant } from '../utils/mfa-plane-tenant'
import { DEFAULT_RECOVERY_CODE_COUNT, generateRecoveryCodes } from '../utils/mfa-recovery-codes'
import { committedSafeUser, platformUserAsSafeUser, toSafeUser } from '../utils/mfa-safe-user'
import { decryptMfaSecret } from '../utils/mfa-secret-cipher'
import {
  NO_REQUEST,
  attemptInOrder,
  recordAccountEvent,
  recordAfter,
  type AccountEventClient
} from '../utils/record-account-event'
import { runDetached } from '../utils/run-detached'
import { revokeEverySession, type RevocationRow } from '../utils/session-revocation'
import { checked, pinned, PinnedAll } from '../utils/settle'
import { AuthEventsRecorder } from './auth-events.recorder'
import type { MfaConfig } from './mfa-challenge.service'
import { MfaFlowLockoutService, type MfaFlowPlane } from './mfa-flow-lockout.service'
import { MfaRecordService } from './mfa-record.service'

/** The plane, account and tenant an MFA change applies to. */
interface AccountScope {
  userId: string
  context: 'dashboard' | 'platform'
  tenantId: string | undefined
}

/** Turns an enrolment off, removes it administratively, or replaces its recovery codes. */
@PinnedAll()
@Injectable()
export class MfaManagementService {
  private readonly logger = new Logger(MFA_LOG_CONTEXT)

  constructor(
    @Inject(BYMAX_AUTH_OPTIONS) private readonly options: ResolvedOptions,
    @Optional()
    @Inject(GUARDED_PLATFORM_USER_REPOSITORY)
    private readonly platformUserRepo: IPlatformUserRepository | null,
    @Inject(AuthRedisService) private readonly redis: AuthRedisService,
    @Inject(MfaFlowLockoutService) private readonly flowLockout: MfaFlowLockoutService,
    @Inject(MfaRecordService) private readonly records: MfaRecordService,
    @Inject(BYMAX_AUTH_EMAIL_PROVIDER) private readonly emailProvider: IEmailProvider,
    @Inject(AuthHooksRef) private readonly hooksRef: AuthHooksRef,
    @Inject(GUARDED_USER_REPOSITORY) private readonly userRepo: IUserRepository,
    @Inject(AuthEventsRecorder)
    @Optional()
    private readonly events: AuthEventsRecorder | null = null
  ) {}

  /** The host's hooks, read from the module's binding when a hook is needed. */
  private get hooks(): IAuthHooks {
    return this.hooksRef.require()
  }

  /**
   * Disables MFA on a user's account after verifying a current TOTP code.
   *
   * Only TOTP codes are accepted — recovery codes cannot disable MFA by design.
   * See {@link MfaDisableDto} for the rationale.
   *
   * Supports both dashboard users and platform administrators. The caller must
   * pass the correct `context` value derived from the authenticated JWT `type`
   * claim so the right repository is used.
   *
   * All refresh sessions are invalidated so that the
   * next rotation produces tokens with `mfaEnabled: false` and `mfaVerified: false`,
   * clearing any stale `mfaVerified: true` claims from previously issued access tokens.
   *
   * @param userId - Internal ID of the user disabling MFA.
   * @param code - 6-digit TOTP code from the authenticator app.
   * @param ip - Client IP address (forwarded to hooks).
   * @param userAgent - User-Agent header (forwarded to hooks).
   * @param context - Which repository to use: `'dashboard'` or `'platform'`.
   * @param tenantId - The tenant on the dashboard plane; absent on the platform plane.
   * @param mfa - The resolved MFA configuration (cipher keys and TOTP window).
   * @throws `FORBIDDEN` on the platform plane while `platform.mfa` is `'required'`.
   * @throws `TOKEN_INVALID` if the user is not found.
   * @throws `MFA_NOT_ENABLED` if MFA is not currently active.
   * @throws `ACCOUNT_LOCKED` if the brute-force threshold has been reached.
   * @throws `MFA_INVALID_CODE` if the submitted TOTP code is incorrect.
   */
  async disable(
    userId: string,
    code: string,
    ip: string,
    userAgent: string,
    context: 'dashboard' | 'platform',
    tenantId: string | undefined,
    mfa: MfaConfig
  ): Promise<void> {
    assertPlaneTenant(context, tenantId)
    // Switching the factor off would put the administrator back outside the policy.
    if (context === 'platform' && this.options.platform.mfa === 'required') {
      throw new AuthException(AUTH_ERROR_CODES.FORBIDDEN)
    }
    const scope: AccountScope = { userId, context, tenantId }
    const user = await pinned(this.records.loadAccount(context, userId, tenantId))
    if (!user.mfaEnabled) throw new AuthException(AUTH_ERROR_CODES.MFA_NOT_ENABLED)

    // Stryker disable next-line StringLiteral: spendTotpAttempt compares its origin only to 'regenerateRecoveryCodes', so any other string (the empty one included) takes the same path and no test can tell them apart
    await pinned(this.spendTotpAttempt('disable', scope, user, code, mfa))
    await pinned(
      this.removeFactor(
        scope,
        () => {
          logEvent(this.logger, 'AUTH_MFA_DISABLED', { plane: context, userId })
          this.notifyDisabled('mfa_disabled_notice', user)
          this.fireDisabledHook(scope, user, ip, userAgent)
        },
        () => this.recordRemoval('mfa_disabled', scope, user, ip, userAgent),
        { ip, userAgent }
      )
    )
  }

  /**
   * Removes a user's second factor without their TOTP code, for a support desk facing a user
   * who has lost their authenticator AND their recovery codes.
   *
   * Every self-service exit from MFA needs the factor itself: {@link disable} wants a valid
   * TOTP code, and the recovery codes want the codes. A user who has lost both is locked out
   * permanently, by the control that exists to protect them — ASVS v5 §6.1.1 asks for an
   * administrative path out for exactly that reason.
   *
   * **Authorising the caller is the consumer's job.** The library deliberately ships no route
   * for this, the same decision and for the same reason as {@link AuthService.unlockAccount}:
   * who may reset whom is a question only the host application can answer, and every route
   * this library ships is scoped to the caller's own account.
   *
   * Resetting an account that has no second factor succeeds and ends its sessions, so a support
   * desk repeating a reset that cleared the factor and could not end them completes it. It sends
   * no notification and fires no `afterMfaDisabled`.
   *
   * Three things happen beyond clearing the record, and none of them are optional:
   *
   * - **Sessions are invalidated and the token epoch is bumped**, so access tokens carrying
   *   `mfaVerified: true` die with the factor rather than outliving it.
   * - **The user is notified**, through the same channel {@link disable} uses. An
   *   administrative reset that the account holder cannot see is an account-takeover path:
   *   an attacker who reaches the support desk removes the second factor silently. The
   *   notification is what makes it an event the owner can detect and dispute.
   * - **It is logged** under its own prefix, so an administrative removal is distinguishable
   *   from a user-initiated one in the library's own log.
   *
   * Stays allowed under `platform.mfa: 'required'`, which closes {@link disable}: it is the way
   * out for a lost authenticator, and the account must then enrol again.
   *
   * The `afterMfaDisabled` hook fires too, so consumer-side alerting keeps working. It is not
   * given a separate hook: the consumer is the one calling this method, so they already know
   * an administrative reset happened — the hook exists to tell them about the paths they do
   * not initiate.
   *
   * @param userId - Internal ID of the user whose second factor is being removed.
   * @param context - Which identity plane the user belongs to: `'dashboard'` or `'platform'`.
   *   Must match the plane the account lives in, or the lookup misses.
   * @param tenantId - The tenant on the dashboard plane; absent on the platform plane.
   * @throws `TOKEN_INVALID` if no user with that ID exists in the given plane.
   */
  async resetMfa(
    userId: string,
    context: 'dashboard' | 'platform',
    tenantId: string | undefined
  ): Promise<void> {
    assertPlaneTenant(context, tenantId)
    const scope: AccountScope = { userId, context, tenantId }
    const user = await pinned(this.records.loadAccount(context, userId, tenantId))

    if (!user.mfaEnabled) {
      logEvent(this.logger, 'AUTH_MFA_NOTHING_TO_RESET', { plane: context, userId })
      const row = await pinned(this.endEverySession(scope, NO_REQUEST))
      await pinned(row())
      return
    }

    await pinned(
      this.removeFactor(
        scope,
        () => {
          logEvent(this.logger, 'AUTH_MFA_RESET', { plane: context })
          this.notifyDisabled('mfa_reset_notice', user)
          // No request context: this call does not come from one. Empty rather than invented, so a
          // consumer logging the hook cannot mistake a placeholder for a real address.
          this.fireDisabledHook(scope, user, '', '')
        },
        () => this.recordRemoval('mfa_reset', scope, user, '', ''),
        NO_REQUEST
      )
    )
  }

  /**
   * Regenerates the user's MFA recovery codes after verifying a current TOTP code.
   *
   * Mirrors {@link disable} in its security posture: only TOTP codes are accepted
   * (recovery codes cannot rotate themselves by design), the brute-force counter
   * is checked, and the regeneration is fired against the correct repository for
   * the supplied `context`. The TOTP secret on the user record is unchanged — only
   * the recovery code list is replaced.
   *
   * The order is deliberate and differs from the challenge: the account is read and the enrolment
   * checked BEFORE the lockout. The challenge runs its brute-force check first because it is a
   * PUBLIC endpoint, where an attacker who knows a userId could otherwise force a database read
   * per request. This and `disable` sit behind a JWT guard that binds the caller to a userId, so
   * the counter exists to throttle repeated TOTP guesses by the legitimate user, or by someone
   * holding their access token, and a read per request from an authenticated session is
   * acceptable for that threat model. Do not reorder it to match the challenge.
   *
   * Returns the plain-text codes once. They are NOT persisted in plain form; only a
   * keyed HMAC-SHA-256 of each goes into the database. The caller is responsible for showing the
   * codes to the user exactly once and warning them to save them safely.
   *
   * @remarks
   * **Sessions are intentionally NOT invalidated after this call.** Unlike
   * {@link disable}, which flips `mfaEnabled` back to `false`, this method does not change
   * the verification credential — the TOTP secret stays the same and existing
   * `mfaVerified: true` access tokens remain valid. Invalidating sessions here
   * would force a redundant re-auth on every recovery-code rotation, which is a
   * routine hygiene action a user might perform several times over the lifetime
   * of an account.
   *
   * @param userId - Internal ID of the user rotating recovery codes.
   * @param totpCode - 6-digit TOTP code from the authenticator app.
   * @param ip - Client IP address (forwarded to hooks).
   * @param userAgent - User-Agent header (forwarded to hooks).
   * @param context - Which repository to use: `'dashboard'` or `'platform'`.
   * @param tenantId - The tenant on the dashboard plane; absent on the platform plane.
   * @param mfa - The resolved MFA configuration (cipher keys, TOTP window, code count).
   * @throws `TOKEN_INVALID` if the user is not found or `mfaSecret` is missing
   *   when `mfaEnabled` is `true` (database inconsistency).
   * @throws `MFA_NOT_ENABLED` if MFA is not currently active, or if
   *   `context === 'platform'` and the platform user repository was not
   *   configured at module registration.
   * @throws `ACCOUNT_LOCKED` if the brute-force threshold has been reached.
   * @throws `MFA_INVALID_CODE` if the submitted TOTP code is incorrect.
   * @returns The freshly generated plain-text recovery codes, one-time display.
   */
  async regenerateRecoveryCodes(
    userId: string,
    totpCode: string,
    ip: string,
    userAgent: string,
    context: 'dashboard' | 'platform',
    tenantId: string | undefined,
    mfa: MfaConfig
  ): Promise<{ recoveryCodes: string[] }> {
    assertPlaneTenant(context, tenantId)
    if (context === 'platform' && !this.platformUserRepo) {
      // Same misconfiguration guard as setup() and verifyAndEnable().
      throw new AuthException(AUTH_ERROR_CODES.MFA_NOT_ENABLED)
    }
    const scope: AccountScope = { userId, context, tenantId }
    const user = await pinned(this.records.loadAccount(context, userId, tenantId))
    if (!user.mfaEnabled) throw new AuthException(AUTH_ERROR_CODES.MFA_NOT_ENABLED)

    // The 'disable' counter is shared: both flows are TOTP-gated MFA changes from an
    // authenticated user, so they draw on one lockout pool, which is already isolated from the
    // public 'challenge' counter.
    await pinned(this.spendTotpAttempt('regenerateRecoveryCodes', scope, user, totpCode, mfa))

    // Same entropy, formatting and keyed-MAC digesting as the initial setup() path.
    const recoveryCount = mfa.recoveryCodeCount ?? DEFAULT_RECOVERY_CODE_COUNT
    const { plainCodes, hashedCodes } = generateRecoveryCodes(recoveryCount, this.options.hmacKey)

    // Serialized against every other MFA transition: the prior set is replaced wholesale so an
    // old code can never coexist with the new one, which a challenge that read the old list could
    // otherwise undo by splicing it back after this write. The TOTP secret is preserved.
    const replaced = await pinned(
      this.records.transition(context, userId, tenantId, (current) => {
        // MFA was disabled while the new codes were being derived. Writing them would re-enable
        // it with the pre-disable secret, so the caller is told the factor is gone instead.
        if (!current.mfaEnabled) return null
        return { mfaEnabled: true, mfaSecret: current.mfaSecret, mfaRecoveryCodes: hashedCodes }
      })
    )
    if (!replaced) throw new AuthException(AUTH_ERROR_CODES.MFA_NOT_ENABLED)

    logEvent(this.logger, 'AUTH_MFA_RECOVERY_CODES_REGENERATED', { plane: context, userId })
    this.fireRegeneratedHook(scope, user, ip, userAgent)

    return checked({ recoveryCodes: plainCodes })
  }

  /**
   * Checks the lockout, then verifies a TOTP code for an authenticated MFA change, counting a
   * wrong code and clearing the counter on a right one.
   *
   * The 'disable' counter is namespaced away from 'challenge', so a pre-auth attacker holding only
   * a temp token cannot exhaust the threshold and block the authenticated user's own changes.
   *
   * @param origin - The calling flow, for the log lines.
   * @param scope - The plane, account and tenant the change applies to.
   * @param user - The account, holding the encrypted secret.
   * @param code - The submitted TOTP code.
   * @param mfa - The resolved MFA configuration.
   * @throws {@link AuthException} `ACCOUNT_LOCKED` at the ceiling, `TOKEN_INVALID` when the secret
   *   is absent on an enabled account (a database inconsistency), `MFA_INVALID_CODE` on a wrong
   *   code.
   */
  private async spendTotpAttempt(
    origin: string,
    scope: AccountScope,
    user: AuthUser | AuthPlatformUser,
    code: string,
    mfa: MfaConfig
  ): Promise<void> {
    const { userId, context, tenantId } = scope
    const flow = origin === 'regenerateRecoveryCodes' ? 'recovery_codes' : 'disable'
    if (await pinned(this.flowLockout.isLockedOut('disable', context, userId, tenantId))) {
      this.refuseLocked(context, flow)
    }
    if (!user.mfaSecret) {
      // mfaEnabled is true but mfaSecret is absent — database inconsistency.
      throw new AuthException(AUTH_ERROR_CODES.TOKEN_INVALID)
    }
    const secret = decryptMfaSecret(user.mfaSecret, mfa)
    // A wrong code, a replayed one and a right one tried after the limit are settled against the
    // counter in the order the verdict needs; the locked answer is the one the early read gives.
    const verdict = await pinned(
      this.flowLockout.settleCode('disable', context, userId, tenantId, {
        valid: verifyTotp(secret, code, mfa.totpWindow),
        claim: () => this.records.claimTotp(context, userId, code, mfa.totpWindow, tenantId)
      })
    )
    if (verdict === 'locked') this.refuseLocked(context, flow)
    if (verdict === 'wrong') {
      logEvent(this.logger, 'AUTH_MFA_CODE_INVALID', { plane: context, flow })
      throw new AuthException(AUTH_ERROR_CODES.MFA_INVALID_CODE)
    }
  }

  /** Answers a change the counter has locked, whether the read or the settled attempt found it. */
  private refuseLocked(context: MfaFlowPlane, flow: string): never {
    logEvent(this.logger, 'AUTH_MFA_LOCKED', { plane: context, flow })
    throw new AuthException(AUTH_ERROR_CODES.ACCOUNT_LOCKED)
  }

  /**
   * Ends the sessions, clears the MFA record, announces the removal if this call made it, and ends
   * whatever signed in meanwhile.
   *
   * Serialized against every other MFA transition, so a challenge that read the record a moment
   * earlier cannot splice `mfaEnabled: true` and the old secret back on top of this. Sessions are
   * ended and the token epoch advances so outstanding access tokens die with the factor: an
   * auth-state change revokes everything issued under the previous state, in both directions, the
   * same rule the password-reset flow applies. Scoped to the caller's own identity plane.
   *
   * The sessions end first, so a refused call leaves the factor for a repeat to remove, notice and
   * hook included. A sign-in that completes between that sweep and the clear is issued under the
   * factor still enabled and nothing else ends it, so the sweep runs again after the clear. The
   * owner is told between the two, so a refusal of the second sweep cannot lose the notice. The
   * removal is stored after the second sweep, so ending sessions never waits for the event store. A
   * call that finds the factor already cleared by another announces nothing.
   *
   * @param scope - The plane, account and tenant to clear.
   * @param announce - Tells the owner and the host; runs only for the call that cleared the factor.
   * @param record - Stores the removal event; runs only for the call that cleared the factor, after
   *   the closing sweep, which a refused or slow append never holds back. A refused sweep still
   *   stores the event, and its refusal is the error the caller gets when both are refused.
   * @param client - The request's address and agent, stored with each `sessions_revoked` row; empty
   *   when no request made the call.
   */
  private async removeFactor(
    scope: AccountScope,
    announce: () => void,
    record: () => Promise<void>,
    client: AccountEventClient
  ): Promise<void> {
    const { userId, context, tenantId } = scope
    const rows: RevocationRow[] = [await pinned(this.endEverySession(scope, client))]
    let cleared = false
    await pinned(
      recordAfter(
        async () => {
          cleared = await pinned(
            this.records.transition(context, userId, tenantId, (current) =>
              current.mfaEnabled
                ? { mfaEnabled: false, mfaSecret: null, mfaRecoveryCodes: null }
                : null
            )
          )
          if (!cleared) return
          announce()
          rows.push(await pinned(this.endEverySession(scope, client)))
        },
        () => attemptInOrder([...(cleared ? [record] : []), ...rows])
      )
    )
  }

  /** Records the removal of the factor after the closing session sweep, so a refusal in required mode leaves it removed. */
  private async recordRemoval(
    type: 'mfa_disabled' | 'mfa_reset',
    scope: AccountScope,
    user: AuthUser | AuthPlatformUser,
    ip: string,
    userAgent: string
  ): Promise<void> {
    const { userId, context, tenantId } = scope
    await pinned(
      recordAccountEvent(
        this.events,
        type,
        { userId, plane: context, tenantId, email: user.email },
        { ip, userAgent }
      )
    )
  }

  /** Ends every session of the account and its access tokens, under the reason `mfa_disabled`. */
  private async endEverySession(
    { userId, context, tenantId }: AccountScope,
    client: AccountEventClient
  ): Promise<RevocationRow> {
    return checked(
      await pinned(
        revokeEverySession(
          this.redis,
          this.hooks,
          this.logger,
          {
            userId,
            ...(tenantId === undefined ? {} : { tenantId }),
            plane: context,
            reason: 'mfa_disabled'
          },
          this.events,
          client
        )
      )
    )
  }

  /**
   * Tells the account holder their second factor was turned off.
   *
   * @param kind - The flow that turned the factor off, for the event.
   * @param user - The account, read for its address.
   */
  private notifyDisabled(
    kind: 'mfa_disabled_notice' | 'mfa_reset_notice',
    user: AuthUser | AuthPlatformUser
  ): void {
    notifyMfaChange(
      this.logger,
      this.emailProvider,
      this.userRepo,
      kind,
      user,
      (provider, tenant, email, ...locale) =>
        provider.sendMfaDisabledNotification(tenant, email, ...locale)
    )
  }

  /**
   * Fires the `afterMfaDisabled` hook, fire-and-forget: its failure must not undo a completed
   * removal.
   *
   * @param scope - The plane, account and tenant that changed.
   * @param user - The account as read before the change.
   * @param ip - Client IP address, or empty for an administrative call.
   * @param userAgent - User-Agent header, or empty for an administrative call.
   */
  private fireDisabledHook(
    scope: AccountScope,
    user: AuthUser | AuthPlatformUser,
    ip: string,
    userAgent: string
  ): void {
    const safeUser = committedSafeUser(scope.context, user, false)

    if (this.hooks.afterMfaDisabled) {
      const afterMfaDisabled = this.hooks.afterMfaDisabled.bind(this.hooks)
      runDetached(
        this.logger,
        () =>
          afterMfaDisabled(safeUser, {
            plane: scope.context,
            userId: scope.userId,
            ip,
            userAgent,
            sanitizedHeaders: {}
          }),
        'afterMfaDisabled'
      )
    }
  }

  /**
   * Fires the `afterMfaRecoveryCodesRegenerated` hook, fire-and-forget: its failure must not undo
   * a completed regeneration.
   *
   * @param scope - The plane, account and tenant that changed.
   * @param user - The account as read before the change.
   * @param ip - Client IP address.
   * @param userAgent - User-Agent header.
   */
  private fireRegeneratedHook(
    scope: AccountScope,
    user: AuthUser | AuthPlatformUser,
    ip: string,
    userAgent: string
  ): void {
    if (this.hooks.afterMfaRecoveryCodesRegenerated) {
      const safeUser =
        scope.context === 'platform'
          ? platformUserAsSafeUser(user as AuthPlatformUser)
          : toSafeUser(user as AuthUser)
      const afterRegenerated = this.hooks.afterMfaRecoveryCodesRegenerated.bind(this.hooks)
      runDetached(
        this.logger,
        () =>
          afterRegenerated(safeUser, {
            plane: scope.context,
            userId: scope.userId,
            ip,
            userAgent,
            sanitizedHeaders: {}
          }),
        'afterMfaRecoveryCodesRegenerated'
      )
    }
  }
}
