/**
 * @fileoverview The MFA challenge: exchanging an MFA temp token and a TOTP or recovery code for
 * full session tokens, on either identity plane.
 *
 * @layer Service
 */

import { Inject, Injectable, Logger, Optional } from '@nestjs/common'

import {
  BYMAX_AUTH_OPTIONS,
  GUARDED_PLATFORM_USER_REPOSITORY,
  GUARDED_USER_REPOSITORY
} from '../bymax-auth.constants'
import type { ResolvedOptions } from '../config/resolved-options'
import { verifyTotp } from '../crypto/totp'
import { AUTH_ERROR_CODES } from '../errors/auth-error-codes'
import { AuthException } from '../errors/auth-exception'
import type { IAuthHooks } from '../interfaces/auth-hooks.interface'
import type { AuthResult, PlatformAuthResult } from '../interfaces/auth-result.interface'
import type {
  AuthPlatformUser,
  IPlatformUserRepository
} from '../interfaces/platform-user-repository.interface'
import type { AuthUser, IUserRepository } from '../interfaces/user-repository.interface'
import { logEvent } from '../observability/log-event'
import { markingPlane, onPlane } from '../observability/observed-outcome'
import { recordLogin } from '../utils/announce-login'
import { assertTenantUsable } from '../utils/assert-tenant-usable'
import { AuthHooksRef } from '../utils/auth-hooks-ref'
import type { LockoutVerdict } from '../utils/lockout-verdict'
import { MFA_LOG_CONTEXT } from '../utils/mfa-log-context'
import { assertDashboardTenant } from '../utils/mfa-plane-tenant'
import { verifyRecoveryCode } from '../utils/mfa-recovery-codes'
import {
  platformUserAsSafeUser,
  toAccountView,
  toSafePlatformUser,
  toSafeUser
} from '../utils/mfa-safe-user'
import { decryptWithRotation, encryptMfaSecret, holdsSecret } from '../utils/mfa-secret-cipher'
import { recordAccountEvent } from '../utils/record-account-event'
import { runDetached } from '../utils/run-detached'
import { checked, pinned, PinnedAll } from '../utils/settle'
import { AuthEventsRecorder } from './auth-events.recorder'
import { MfaFlowLockoutService } from './mfa-flow-lockout.service'
import { MfaRecordService, type MfaRecordUpdate } from './mfa-record.service'
import { SessionService } from './session.service'
import { TenantGateService } from './tenant-gate.service'
import { TokenManagerService } from './token-manager.service'

/** The resolved MFA configuration group, present whenever the MFA services are registered. */
export type MfaConfig = Required<NonNullable<ResolvedOptions['mfa']>>

/** The plane, account and tenant an MFA challenge belongs to, as read from the temp token. */
interface ChallengeScope {
  userId: string
  context: 'dashboard' | 'platform'
  tenantId: string | undefined
  /** The epoch the temp token was stamped with, read before the account at sign-in. */
  epoch: number
}

/**
 * The record update that spends one recovery code, computed against the record as it stands
 * inside the transition lock.
 *
 * Returns `null` to abandon the write when the record moved underneath the challenge:
 * - MFA stopped being enabled — a `disable` that already completed. Writing would re-enable it
 *   with the pre-disable secret, so the code stays spent (its `rcu:` claim stands) and nothing is
 *   written back.
 * - The secret the challenge opened was replaced — a re-enrolment — and the code belongs to the
 *   list that went with it. A record a sibling challenge only re-encrypted still holds the same
 *   secret and is spliced.
 * - The spent digest is no longer in the current list.
 *
 * @param current - The record inside the lock.
 * @param spentDigest - The stored digest the challenge's recovery code matched.
 * @param opened - The decrypted secret the challenge opened, and whether it opened under a retired
 *   key, in which case this write also re-encrypts it and drains the rotation for free.
 * @param mfa - The resolved MFA configuration.
 * @returns The update to write, or `null` to abandon.
 */
function spliceSpentCode(
  current: AuthUser | AuthPlatformUser,
  spentDigest: string,
  opened: { secret: string; stale: boolean },
  mfa: MfaConfig
): MfaRecordUpdate | null {
  if (!current.mfaEnabled) return null
  if (!holdsSecret(current.mfaSecret, opened.secret, mfa)) return null
  const currentCodes = current.mfaRecoveryCodes
  // A record that lists no codes, absent or cleared to `null` by a write, has none to spend.
  if (!currentCodes) return null
  // Re-locate the code in the CURRENT list: its position in the earlier read may name a
  // different code, or none, after a concurrent write.
  const liveIndex = currentCodes.indexOf(spentDigest)
  if (liveIndex < 0) return null
  const updatedCodes = [...currentCodes]
  updatedCodes.splice(liveIndex, 1)
  return {
    mfaEnabled: true,
    mfaSecret: opened.stale ? encryptMfaSecret(opened.secret, mfa) : current.mfaSecret,
    mfaRecoveryCodes: updatedCodes
  }
}

/** Completes an MFA challenge: verifies the code, spends the temp token and issues the session. */
@PinnedAll()
@Injectable()
export class MfaChallengeService {
  private readonly logger = new Logger(MFA_LOG_CONTEXT)

  constructor(
    @Inject(BYMAX_AUTH_OPTIONS) private readonly options: ResolvedOptions,
    @Inject(GUARDED_USER_REPOSITORY) private readonly userRepo: IUserRepository,
    @Optional()
    @Inject(GUARDED_PLATFORM_USER_REPOSITORY)
    private readonly platformUserRepo: IPlatformUserRepository | null,
    @Inject(TokenManagerService) private readonly tokenManager: TokenManagerService,
    @Inject(MfaFlowLockoutService) private readonly flowLockout: MfaFlowLockoutService,
    @Inject(MfaRecordService) private readonly records: MfaRecordService,
    @Inject(SessionService) private readonly sessionService: SessionService,
    @Inject(AuthHooksRef) private readonly hooksRef: AuthHooksRef,
    @Inject(AuthEventsRecorder)
    @Optional()
    private readonly events: AuthEventsRecorder | null = null,
    @Inject(TenantGateService)
    @Optional()
    private readonly tenantGate: TenantGateService | null = null
  ) {}

  /** The host's hooks, read from the module's binding when a hook is needed. */
  private get hooks(): IAuthHooks {
    return this.hooksRef.require()
  }

  /**
   * Validates a TOTP or recovery code and exchanges the MFA temp token for full
   * access tokens.
   *
   * Handles both `'dashboard'` and `'platform'` contexts. Applies brute-force
   * protection per-user. TOTP codes include anti-replay protection via a short-lived
   * Redis key keyed on an HMAC of the code and user ID.
   *
   * The order is part of the contract: the temp token is verified but NOT consumed until the code
   * passes, so a mistyped digit is retryable (`MFA_INVALID_CODE`) rather than a dead end
   * (`MFA_TEMP_TOKEN_INVALID`); the lockout counter caps how many wrong codes one token can try;
   * and the consume must win before a session is issued.
   *
   * @param mfaTempToken - Short-lived MFA challenge JWT issued at login.
   * @param code - 6-digit TOTP code or `dddd-dddd-dddd` recovery code.
   * @param ip - Client IP address for session audit.
   * @param userAgent - User-Agent header for session description.
   * @param mfa - The resolved MFA configuration (cipher keys and TOTP window).
   * @returns `AuthResult` for dashboard context, `PlatformAuthResult` for platform context.
   * @throws `MFA_TEMP_TOKEN_INVALID` if the token is invalid or already consumed.
   * @throws `ACCOUNT_LOCKED` if the brute-force threshold has been reached.
   * @throws `MFA_INVALID_CODE` if the submitted code is incorrect.
   * @throws The tenant gate's refusal when the temp token's tenant is unknown, suspended or pending
   *   deletion, or the registry cannot answer, in `enforce`; nothing has been consumed then.
   */
  async challenge(
    mfaTempToken: string,
    code: string,
    ip: string,
    userAgent: string,
    mfa: MfaConfig
  ): Promise<AuthResult | PlatformAuthResult> {
    // Step 1: verify, without consuming, the MFA temp token.
    const {
      userId,
      context,
      tenantId,
      epoch,
      jti: tempTokenJti
    } = await pinned(this.tokenManager.verifyMfaTempToken(mfaTempToken))
    const scope: ChallengeScope = { userId, context, tenantId, epoch }

    // The token verified, so its plane is known: every way the rest of the challenge can end carries it.
    return checked(
      await pinned(
        markingPlane(context, async () =>
          checked(await this.admitChallenge(scope, tempTokenJti, code, ip, userAgent, mfa))
        )
      )
    )
  }

  /** The checks and the session of one challenge, run on the plane the temp token names. */
  private async admitChallenge(
    scope: ChallengeScope,
    tempTokenJti: string,
    code: string,
    ip: string,
    userAgent: string,
    mfa: MfaConfig
  ): Promise<AuthResult | PlatformAuthResult> {
    const { userId, context, tenantId, epoch: expectedEpoch } = scope
    // A dashboard token has a tenant and a platform token none. The gate answers before the lockout
    // counter is read, so a refused tenant leaves the counter and the temp token untouched.
    if (tenantId !== undefined)
      await pinned(assertTenantUsable(this.options, this.tenantGate, tenantId))
    await pinned(this.assertNotLocked(scope))

    // The epoch is the one the temp token was stamped with, taken before the account was read at
    // sign-in: a removal or reset that finished since must be seen by the session write.
    const user = await pinned(this.records.loadAccount(context, userId, tenantId))
    if (!user.mfaEnabled || !user.mfaSecret) {
      throw new AuthException(AUTH_ERROR_CODES.MFA_NOT_ENABLED)
    }

    const opened = decryptWithRotation(user.mfaSecret, mfa)
    const { verdict, spentDigest } = await pinned(
      this.checkCode(user, scope, opened.secret, code, mfa)
    )
    // A wrong code and a right one tried after the limit are answered by the same function as the
    // early read, and the counter was already settled with the verdict.
    if (verdict === 'locked') this.refuseLocked(scope)
    if (verdict === 'wrong') await pinned(this.refuseWrongCode(scope, user.email, ip, userAgent))

    await pinned(this.consumeOrRefuse(tempTokenJti))
    await pinned(this.settleRecovery(scope, opened, spentDigest, mfa))
    await pinned(this.recordCompleted(scope, user.email, ip, userAgent))

    logEvent(this.logger, 'AUTH_MFA_CHALLENGE_PASSED', { plane: context, userId })
    return checked(
      await pinned(
        context === 'dashboard'
          ? this.issueDashboardSession(user as AuthUser, userId, ip, userAgent, expectedEpoch)
          : this.issuePlatformSession(
              user as AuthPlatformUser,
              userId,
              ip,
              userAgent,
              expectedEpoch
            )
      )
    )
  }

  /**
   * Proves a dashboard account holds its second factor, without issuing a session: the check a
   * sign-in challenge makes, spending the same attempt counter, so a caller gets no guesses beyond
   * the sign-in's. A TOTP code is claimed against replay and a recovery code is spent.
   *
   * @param userId - The account.
   * @param tenantId - The tenant the account belongs to.
   * @param code - A six-digit TOTP code or a recovery code.
   * @param mfa - The resolved MFA configuration.
   * It opens no session and does not refuse an account whose deletion is scheduled, whatever its
   * status. A recovery code is spent inside the transition lock, which refuses a blocked account
   * with nothing scheduled and a row whose final deletion began.
   * @throws {@link AuthException} `ACCOUNT_LOCKED` at the ceiling, `MFA_NOT_ENABLED` when the
   *   account has no factor, `MFA_INVALID_CODE` on a wrong code; for a recovery code also
   *   `MFA_STATE_CONFLICT` when another transition holds the lock, `ACCOUNT_STATE_CONFLICT` once
   *   the final deletion began, or the status error of a blocked account with nothing scheduled.
   */
  async proveDashboardCode(
    userId: string,
    tenantId: string,
    code: string,
    mfa: MfaConfig
  ): Promise<void> {
    const context = 'dashboard'
    const scope: ChallengeScope = { userId, context, tenantId, epoch: 0 }
    await pinned(this.assertNotLocked(scope))
    const user = await pinned(this.records.loadForDeletionProof(userId, tenantId))
    if (!user.mfaEnabled || !user.mfaSecret) {
      throw new AuthException(AUTH_ERROR_CODES.MFA_NOT_ENABLED)
    }
    const opened = decryptWithRotation(user.mfaSecret, mfa)
    const { verdict, spentDigest } = await pinned(
      this.checkCode(user, scope, opened.secret, code, mfa)
    )
    if (verdict === 'locked') this.refuseLocked(scope)
    // No `mfa_challenge_failed` record: this proves a deletion, it is not a sign-in challenge.
    if (verdict === 'wrong') {
      logEvent(this.logger, 'AUTH_MFA_CODE_INVALID', { plane: context, flow: 'challenge' })
      throw new AuthException(AUTH_ERROR_CODES.MFA_INVALID_CODE)
    }
    await pinned(this.settleRecovery(scope, opened, spentDigest, mfa, true))
  }

  /** The claims prove the sign-in, so its record follows them and precedes the session. */
  private async recordCompleted(
    scope: ChallengeScope,
    email: string,
    ip: string,
    userAgent: string
  ): Promise<void> {
    const { userId, context, tenantId } = scope
    await pinned(
      recordLogin(this.events, userId, tenantId ?? '', email, ip, userAgent, context, 'mfa')
    )
  }

  /**
   * Consumes the temp token, and the consume must WIN: two concurrent submissions both see the marker, and on the recovery-code
   * path one code and one token would mint two sessions. The loser is reported as an invalid temp token.
   */
  private async consumeOrRefuse(tempTokenJti: string): Promise<void> {
    if (!(await pinned(this.tokenManager.consumeMfaTempToken(tempTokenJti)))) {
      throw new AuthException(AUTH_ERROR_CODES.MFA_TEMP_TOKEN_INVALID)
    }
  }

  /**
   * Refuses a challenge for an account at its failure ceiling.
   *
   * The 'challenge' counter is namespaced away from 'disable', so a pre-auth attacker holding only
   * a temp token cannot lock the user out of `disable()`, and away from the other identity plane,
   * whose id space may collide.
   *
   * @param scope - The plane, account and tenant the challenge belongs to.
   * @throws {@link AuthException} `ACCOUNT_LOCKED` at the ceiling.
   */
  private async assertNotLocked(scope: ChallengeScope): Promise<void> {
    const { userId, context, tenantId } = scope
    if (await pinned(this.flowLockout.isLockedOut('challenge', context, userId, tenantId))) {
      this.refuseLocked(scope)
    }
  }

  /**
   * Answers a challenge the counter has locked, whether the read or the settled attempt found it.
   *
   * @throws {@link AuthException} `ACCOUNT_LOCKED`, always, with no retry hint.
   */
  private refuseLocked({ context }: ChallengeScope): never {
    logEvent(this.logger, 'AUTH_MFA_LOCKED', { plane: context, flow: 'challenge' })
    throw new AuthException(AUTH_ERROR_CODES.ACCOUNT_LOCKED)
  }

  /**
   * Refuses a wrong code, already counted by the settle. The temp token stays alive: the user can retry under it
   * until the lockout surfaces `ACCOUNT_LOCKED`.
   *
   * @param scope - The plane, account and tenant the challenge belongs to.
   * @param email - The address of the account, for the event.
   * @param ip - The request's address.
   * @param userAgent - The request's agent.
   * @throws {@link AuthException} `MFA_INVALID_CODE`, always.
   */
  private async refuseWrongCode(
    scope: ChallengeScope,
    email: string,
    ip: string,
    userAgent: string
  ): Promise<never> {
    const { userId, context, tenantId } = scope
    logEvent(this.logger, 'AUTH_MFA_CODE_INVALID', { plane: context, flow: 'challenge' })
    await pinned(
      recordAccountEvent(
        this.events,
        'mfa_challenge_failed',
        { userId, plane: context, tenantId, email },
        { ip, userAgent }
      )
    )
    throw new AuthException(AUTH_ERROR_CODES.MFA_INVALID_CODE)
  }

  /**
   * Validates the submitted code against the account: a six-digit TOTP code with anti-replay, or a
   * recovery code compared in constant time and then claimed for exactly one challenge.
   *
   * @param user - The account, holding the stored recovery-code digests.
   * @param scope - The plane, account and tenant the challenge belongs to.
   * @param secretBase32 - The decrypted TOTP secret.
   * @param code - The submitted code.
   * @param mfa - The resolved MFA configuration.
   * @returns The settled verdict, and the stored recovery digest the code matched (`undefined`
   *   for TOTP and for a recovery code that matched nothing).
   */
  private async checkCode(
    user: AuthUser | AuthPlatformUser,
    scope: ChallengeScope,
    secretBase32: string,
    code: string,
    mfa: MfaConfig
  ): Promise<{ verdict: LockoutVerdict; spentDigest: string | undefined }> {
    const { userId, context, tenantId } = scope
    if (/^\d{6}$/.test(code)) {
      const verdict = await pinned(
        this.flowLockout.settleCode('challenge', context, userId, tenantId, {
          valid: verifyTotp(secretBase32, code, mfa.totpWindow),
          claim: () => this.records.claimTotp(context, userId, code, mfa.totpWindow, tenantId)
        })
      )
      return checked({ verdict, spentDigest: undefined })
    }
    const recoveryCodes = user.mfaRecoveryCodes
    const recoveryIndex = await pinned(
      verifyRecoveryCode(code, recoveryCodes, this.options.hmacKey, this.options.previousHmacKeys)
    )
    // `-1` (no match) reads as `undefined`, like every index outside the list.
    const spentDigest = recoveryCodes?.[recoveryIndex]
    const verdict = await pinned(
      this.flowLockout.settleCode('challenge', context, userId, tenantId, {
        valid: spentDigest !== undefined,
        claim: () => this.records.claimRecoveryCode(context, userId, code, tenantId)
      })
    )
    return checked({ verdict, spentDigest })
  }

  /**
   * Spends the recovery code a challenge used, or migrates the secret to the current key.
   *
   * A recovery challenge removes the matched digest in a serialized transition, spliced against
   * the record as it stands INSIDE the lock rather than the copy read earlier: splicing the stale
   * copy would roll a concurrent `regenerateRecoveryCodes` back wholesale and undo a completed
   * `disable` — see `MfaRecordService.transition`. A TOTP challenge writes nothing on its own, so
   * a secret that opened under a retired key is re-encrypted by a detached write: the challenge
   * has already succeeded and the retired key still opens the secret, so a failure costs the
   * migration and nothing else.
   *
   * @param scope - The plane, account and tenant the challenge belongs to.
   * @param opened - The decrypted secret, and whether it opened under a retired key.
   * @param spentDigest - The stored digest the recovery code matched, or `undefined` after a TOTP
   *   challenge.
   * @param mfa - The resolved MFA configuration.
   * @param forDeletionProof - The proof that withdraws a scheduled deletion: its writes read the
   *   account the way that proof does, so a pending deletion does not refuse them.
   */
  private async settleRecovery(
    scope: ChallengeScope,
    opened: { secret: string; stale: boolean },
    spentDigest: string | undefined,
    mfa: MfaConfig,
    forDeletionProof = false
  ): Promise<void> {
    const { userId, context, tenantId } = scope
    if (spentDigest === undefined) {
      if (opened.stale) {
        void this.records.reencryptSecret(
          userId,
          context,
          opened.secret,
          tenantId,
          mfa,
          forDeletionProof
        )
      }
      return
    }
    const splice = (current: AuthUser | AuthPlatformUser): MfaRecordUpdate | null =>
      spliceSpentCode(current, spentDigest, opened, mfa)
    if (!forDeletionProof) {
      await pinned(this.records.transition(context, userId, tenantId, splice))
      return
    }
    assertDashboardTenant(tenantId)
    await pinned(this.records.transitionForDeletionProof(userId, tenantId, splice))
  }

  /**
   * Issues the dashboard session for a challenge that passed.
   *
   * @param user - The dashboard account.
   * @param userId - The account id from the temp token, for the hook context.
   * @param ip - Client IP address for session audit.
   * @param userAgent - User-Agent header for session description.
   * @param expectedEpoch - The epoch read before the account was read.
   * @returns The dashboard auth result.
   */
  private async issueDashboardSession(
    user: AuthUser,
    userId: string,
    ip: string,
    userAgent: string,
    expectedEpoch: number
  ): Promise<AuthResult> {
    const safeUser = toAccountView(user)
    const result = await pinned(
      this.tokenManager.issueTokens(safeUser, ip, userAgent, expectedEpoch, {
        mfaVerified: true,
        credentialProved: true,
        refusedWith: AUTH_ERROR_CODES.MFA_TEMP_TOKEN_INVALID
      })
    )

    // Track the session when sessions are enabled (enforces concurrent session limit).
    if (this.options.sessions.enabled) {
      await pinned(
        this.sessionService.createSession({
          userId: safeUser.id,
          tenantId: safeUser.tenantId,
          rawRefreshToken: result.rawRefreshToken,
          ip,
          userAgent
        })
      )
    }

    // The login the password step (or the OAuth callback) stopped short of: for an MFA account
    // this is the only place the last-login time can move.
    runDetached(
      this.logger,
      () => this.userRepo.updateLastLogin({ id: safeUser.id, tenantId: safeUser.tenantId }),
      'updateLastLogin'
    )

    this.announceDashboardLogin(user, userId, ip, userAgent)

    return checked(result)
  }

  /**
   * Starts the host's `afterLogin` hook for a dashboard challenge that passed, without waiting for
   * it. The hook gets the safe projection of the account, never the view with `hasPassword`.
   */
  private announceDashboardLogin(
    user: AuthUser,
    userId: string,
    ip: string,
    userAgent: string
  ): void {
    if (!this.hooks.afterLogin) return
    const afterLogin = this.hooks.afterLogin.bind(this.hooks)
    runDetached(
      this.logger,
      () =>
        afterLogin(toSafeUser(user), {
          plane: 'dashboard',
          userId,
          ip,
          userAgent,
          sanitizedHeaders: {}
        }),
      'afterLogin'
    )
  }

  /**
   * Issues the platform session for a challenge that passed, reusing the account already fetched
   * to avoid a TOCTOU double-read. The platform repository's presence was validated by
   * `MfaRecordService.loadAccount`, so the cast below is safe.
   *
   * @param platformUser - The platform administrator.
   * @param userId - The account id from the temp token, for the hook context.
   * @param ip - Client IP address for session audit.
   * @param userAgent - User-Agent header for session description.
   * @param expectedEpoch - The epoch read before the account was read.
   * @returns The platform auth result.
   */
  private async issuePlatformSession(
    platformUser: AuthPlatformUser,
    userId: string,
    ip: string,
    userAgent: string,
    expectedEpoch: number
  ): Promise<PlatformAuthResult> {
    const result = await pinned(
      this.tokenManager.issuePlatformTokens(
        toSafePlatformUser(platformUser),
        ip,
        userAgent,
        expectedEpoch,
        { mfaVerified: true, refusedWith: AUTH_ERROR_CODES.MFA_TEMP_TOKEN_INVALID }
      )
    )

    runDetached(
      this.logger,
      () => (this.platformUserRepo as IPlatformUserRepository).updateLastLogin(platformUser.id),
      'updateLastLogin'
    )

    if (this.hooks.afterLogin) {
      const afterLogin = this.hooks.afterLogin.bind(this.hooks)
      runDetached(
        this.logger,
        () =>
          afterLogin(platformUserAsSafeUser(platformUser), {
            plane: 'platform',
            userId,
            ip,
            userAgent,
            sanitizedHeaders: {}
          }),
        'afterLogin'
      )
    }

    return checked(result)
  }

  /**
   * The challenge for an entry point that serves the platform plane only.
   *
   * Reads the plane from the temp token first and refuses a dashboard token with
   * `PLATFORM_AUTH_REQUIRED` before anything is spent. {@link MfaChallengeService.challenge} consumes the
   * token, burns the TOTP code, stores a session, stamps the last login and fires the hooks, so
   * refusing after it leaves an orphan session nobody holds a token for. The first verification only
   * reads: it touches neither the brute-force counter nor the TOTP anti-replay key. The challenge
   * verifies the token again, and the plane is a signed claim, so both reads see the same one.
   *
   * @param mfaTempToken - Short-lived MFA challenge JWT issued at platform login.
   * @param code - 6-digit TOTP code or `dddd-dddd-dddd` recovery code.
   * @param ip - Client IP address for session audit.
   * @param userAgent - User-Agent header for session description.
   * @param mfa - The resolved MFA configuration (cipher keys and TOTP window).
   * @returns The platform auth result.
   * @throws `PLATFORM_AUTH_REQUIRED` if the token is for the dashboard plane.
   * @throws `MFA_TEMP_TOKEN_INVALID` if the token is invalid or already consumed.
   * @throws `ACCOUNT_LOCKED` if the brute-force threshold has been reached.
   * @throws `MFA_INVALID_CODE` if the submitted code is incorrect.
   */
  async challengePlatformOnly(
    mfaTempToken: string,
    code: string,
    ip: string,
    userAgent: string,
    mfa: MfaConfig
  ): Promise<PlatformAuthResult> {
    const { context } = await pinned(this.tokenManager.verifyMfaTempToken(mfaTempToken))
    if (context !== 'platform') {
      throw new AuthException(AUTH_ERROR_CODES.PLATFORM_AUTH_REQUIRED)
    }
    const result = await pinned(this.challenge(mfaTempToken, code, ip, userAgent, mfa))
    // The plane was verified above, so a dashboard-shaped result means the two disagree.
    if (!('admin' in result)) {
      throw new AuthException(AUTH_ERROR_CODES.PLATFORM_AUTH_REQUIRED)
    }
    return checked(result)
  }

  /**
   * The challenge for an entry point that must not issue a platform session: a platform temp
   * token is refused with `MFA_TEMP_TOKEN_INVALID` before anything is spent.
   *
   * The dashboard route answers a platform session's tokens in the body, which platform cookie
   * delivery forbids. Reading the plane first keeps the token, the brute-force counter, the TOTP
   * anti-replay key, the session store and the hooks untouched, so the same token still completes
   * on the platform route. The first verification only reads, and the plane is a signed claim, so
   * the challenge sees the same one.
   *
   * @param mfaTempToken - Short-lived MFA challenge JWT.
   * @param code - 6-digit TOTP code or `dddd-dddd-dddd` recovery code.
   * @param ip - Client IP address for session audit.
   * @param userAgent - User-Agent header for session description.
   * @param mfa - The resolved MFA configuration (cipher keys and TOTP window).
   * @returns The dashboard auth result.
   * @throws `MFA_TEMP_TOKEN_INVALID` if the token is invalid, already consumed or for the platform plane.
   * @throws `ACCOUNT_LOCKED` if the brute-force threshold has been reached.
   * @throws `MFA_INVALID_CODE` if the submitted code is incorrect.
   */
  async challengeDashboardOnly(
    mfaTempToken: string,
    code: string,
    ip: string,
    userAgent: string,
    mfa: MfaConfig
  ): Promise<AuthResult> {
    const { context } = await pinned(this.tokenManager.verifyMfaTempToken(mfaTempToken))
    if (context === 'platform') {
      throw onPlane('platform', new AuthException(AUTH_ERROR_CODES.MFA_TEMP_TOKEN_INVALID))
    }
    const result = await pinned(this.challenge(mfaTempToken, code, ip, userAgent, mfa))
    // The plane was verified above, so a platform-shaped result means the two disagree.
    if ('admin' in result) {
      throw new AuthException(AUTH_ERROR_CODES.MFA_TEMP_TOKEN_INVALID)
    }
    return checked(result)
  }
}
