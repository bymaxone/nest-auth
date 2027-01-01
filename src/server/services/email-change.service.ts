import { Inject, Injectable, Logger, Optional } from '@nestjs/common'
import type { OnModuleInit } from '@nestjs/common'

import type { PendingEmailChange } from '../../shared/types/pending-email-change.types'
import {
  BYMAX_AUTH_EMAIL_PROVIDER,
  BYMAX_AUTH_OPTIONS,
  GUARDED_USER_REPOSITORY
} from '../bymax-auth.constants'
import type { ResolvedOptions } from '../config/resolved-options'
import { emailChangeIndexKey, emailChangeRecordKey } from '../constants/email-change-keys'
import { reproofCounterId } from '../constants/reproof-counter'
import { generateSecureToken, sha256 } from '../crypto/secure-token'
import type { ChangeEmailDto } from '../dto/change-email.dto'
import type { ConfirmEmailChangeDto } from '../dto/confirm-email-change.dto'
import { AUTH_ERROR_CODES } from '../errors/auth-error-codes'
import { AuthException } from '../errors/auth-exception'
import type {
  EmailChangeLifecycleEvent,
  HookContext,
  IAuthHooks
} from '../interfaces/auth-hooks.interface'
import type { IEmailProvider } from '../interfaces/email-provider.interface'
import type { AuthUser, IUserRepository } from '../interfaces/user-repository.interface'
import { logEvent, logDelivery } from '../observability/log-event'
import { AuthRedisService } from '../redis/auth-redis.service'
import type { EmailChangeIndexFields } from '../redis/email-change.script'
import {
  consumeEmailChange,
  dropEmailChange,
  indexValue,
  readIndexValue,
  storeEmailChange
} from '../redis/email-change.script'
import { assertAccountUsable } from '../utils/assert-not-blocked'
import { assertTenantUsable } from '../utils/assert-tenant-usable'
import { AuthHooksRef } from '../utils/auth-hooks-ref'
import { stringifyJson } from '../utils/captured-builtins'
import { redactedChannelError } from '../utils/describe-error'
import { sendWithLocale } from '../utils/email-locale'
import { passwordHashOrNull } from '../utils/has-password'
import { settleReproof } from '../utils/lockout-verdict'
import { normalizeEmail } from '../utils/normalize-email'
import { recordAccountEvent, recordAfter } from '../utils/record-account-event'
import { runDetached } from '../utils/run-detached'
import { createEmptyHookContext } from '../utils/sanitize-headers'
import { checked, pinned, PinnedAll } from '../utils/settle'
import { AuthEventsRecorder } from './auth-events.recorder'
import { BruteForceService } from './brute-force.service'
import {
  EMAIL_CHANGE_RESEND_INTERVAL_MS,
  loadPendingChange,
  readPendingChange,
  resendRetryAfterSeconds,
  toPendingChange
} from './email-change-pending'
import type { LoadedPendingChange, PendingChangeRead } from './email-change-pending'
import {
  isBoundToPassword,
  parseEmailChangeContext,
  type EmailChangeContext
} from './email-change-record'
import { PasswordService } from './password.service'
import { ReauthenticationService } from './reauthentication.service'
import { TenantGateService } from './tenant-gate.service'

/** How often a request reads the account index again after a concurrent request replaced it. */
const STORE_ATTEMPTS = 3

/** Bytes of entropy in an address-change token before hex encoding (256-bit, 64 hex chars). */
const EMAIL_CHANGE_TOKEN_BYTES = 32

/**
 * Changing the address on an account, in two steps.
 *
 * The address is the account's recovery credential: whoever controls it can drive a password
 * reset to a mailbox the owner does not read. That makes moving it a security operation, not
 * a profile edit, and it is why the flow costs three things rather than one.
 *
 * **The current password is re-proved.** A stolen access token alone cannot move the recovery
 * address — the thief has to already hold the credential that would let them take the account
 * anyway. It is also why no session is revoked here: anyone who can complete this flow could
 * already sign in, so ending the caller's other sessions would cost the user their devices and
 * buy nothing. A password *change* does revoke, because there the factor itself moved.
 *
 * **The new address is proved before it is adopted.** A token goes to it and nowhere else, so
 * a typo cannot lock the owner out of their own account and an attacker cannot point the
 * account at a mailbox they merely claim.
 *
 * **The old address is told.** NIST SP 800-63B §4.6 asks for notification of a credential
 * change, and this is the one that matters most: it is the last message the owner can receive
 * at an address they still control, and it is what turns a silent takeover into one they can
 * see happening.
 *
 * @layer Service
 */
@PinnedAll()
@Injectable()
export class EmailChangeService implements OnModuleInit {
  private readonly logger = new Logger(EmailChangeService.name)

  constructor(
    @Inject(BYMAX_AUTH_OPTIONS) private readonly options: ResolvedOptions,
    @Inject(GUARDED_USER_REPOSITORY) private readonly userRepo: IUserRepository,
    @Inject(BYMAX_AUTH_EMAIL_PROVIDER) private readonly emailProvider: IEmailProvider,
    @Inject(PasswordService) private readonly passwordService: PasswordService,
    @Inject(AuthRedisService) private readonly redis: AuthRedisService,
    @Inject(BruteForceService) private readonly bruteForce: BruteForceService,
    @Inject(ReauthenticationService) private readonly reauthentication: ReauthenticationService,
    @Inject(AuthHooksRef) @Optional() private readonly hooksRef?: AuthHooksRef,
    @Inject(AuthEventsRecorder)
    @Optional()
    private readonly events: AuthEventsRecorder | null = null,
    @Inject(TenantGateService)
    @Optional()
    private readonly tenantGate: TenantGateService | null = null
  ) {}

  /** The host's hooks, read from the module's binding when a hook is needed. */
  private get hooks(): IAuthHooks | null {
    return this.hooksRef?.get() ?? null
  }

  /**
   * Refuses to boot when the flow is enabled but the provider cannot deliver its token.
   *
   * This service is registered only when `controllers.emailChange` is on, so its presence is
   * the flow being enabled. Checking at startup rather than on the first request is the
   * difference between a deployment that fails immediately and one that mints `ec:` keys
   * nobody ever receives — a failure that looks like success from every side, and that a user
   * experiences as a verification email that simply never arrives.
   *
   * @throws When the configured {@link IEmailProvider} implements no
   *   `sendEmailChangeVerification`.
   */
  onModuleInit(): void {
    if (typeof this.emailProvider.sendEmailChangeVerification !== 'function') {
      throw new Error(
        'BymaxAuthModule: controllers.emailChange is enabled but the configured email provider ' +
          'implements no sendEmailChangeVerification. The address-change flow cannot deliver ' +
          'its token without it.'
      )
    }
  }

  // ---------------------------------------------------------------------------
  // requestChange()
  // ---------------------------------------------------------------------------

  /**
   * Starts an address change: re-proves the password, then mails a single-use token to the
   * new address. Nothing about the account changes until that token comes back.
   *
   * @param userId - The authenticated caller, from their own claims — never the body.
   * @param tenantId - The tenant that caller belongs to, from the same claims; scopes the
   *   account read, because a repository id is unique only within a tenant.
   * @param dto - The new address and, for an account with a password, the current password.
   * @param context - Request metadata for `onEmailChangeLifecycle`.
   * @param sid - The caller's session id; an account with no password proves itself by the recent
   *   real sign-in of that session.
   * @throws {@link AuthException} `INVALID_CREDENTIALS` when the subject no longer exists, or the
   *   account has a password and the submitted one is missing or wrong — the same code a failed
   *   login returns, so a thief holding an access token learns nothing they did not already know.
   * @throws {@link AuthException} `REAUTHENTICATION_REQUIRED` when the account has no password and
   *   its session has no recent real sign-in.
   * @throws {@link AuthException} `EMAIL_ALREADY_EXISTS` when the address is the account's own
   *   or belongs to another account in the tenant.
   */
  async requestChange(
    userId: string,
    tenantId: string,
    dto: ChangeEmailDto,
    context?: HookContext,
    sid?: string
  ): Promise<void> {
    const newEmail = normalizeEmail(dto.newEmail)

    const user = await pinned(this.userRepo.findById({ id: userId, tenantId }))
    if (!user) throw new AuthException(AUTH_ERROR_CODES.INVALID_CREDENTIALS)

    const currentHash = passwordHashOrNull(user)
    await pinned(this.proveCaller(user, currentHash, tenantId, dto.currentPassword, sid))

    await pinned(this.assertAddressIsFree(user, newEmail))

    const rawToken = generateSecureToken(EMAIL_CHANGE_TOKEN_BYTES)
    const record: EmailChangeContext = {
      userId,
      newEmail,
      tenantId: user.tenantId,
      // Binds the token to the password in force right now, exactly as a reset token is bound.
      // An attacker who plants a change request and waits loses it the moment the victim
      // changes their password — which is the first thing a victim does.
      passwordFingerprint: currentHash === null ? '' : sha256(currentHash)
    }
    const stored = await pinned(
      this.storeOverPending(userId, user.tenantId, sha256(rawToken), record)
    )

    await pinned(this.deliverVerification(userId, user.tenantId, newEmail, rawToken))
    if (stored.replaced) logEvent(this.logger, 'AUTH_EMAIL_CHANGE_REPLACED', { userId })
    else logEvent(this.logger, 'AUTH_EMAIL_CHANGE_REQUESTED', { userId })
    this.announce(context, {
      type: stored.replaced ? 'replaced' : 'requested',
      userId,
      tenantId: user.tenantId,
      newEmail,
      expiresAt: stored.expiresAt
    })
  }

  // ---------------------------------------------------------------------------
  // confirmChange()
  // ---------------------------------------------------------------------------

  /**
   * Completes an address change against a token that came back from the new address.
   *
   * @param dto - The single-use token.
   * @param request - Request metadata for `onEmailChangeLifecycle`.
   * @throws {@link AuthException} `EMAIL_CHANGE_TOKEN_INVALID` when the token is unknown,
   *   expired, already used, malformed, or no longer bound to the account's password.
   * @throws {@link AuthException} `EMAIL_ALREADY_EXISTS` when the address was taken between
   *   the request and the confirmation.
   */
  async confirmChange(dto: ConfirmEmailChangeDto, request?: HookContext): Promise<void> {
    const context = await pinned(this.consumeToken(sha256(dto.token)))
    const user = await pinned(
      this.userRepo.findById({ id: context.userId, tenantId: context.tenantId })
    )
    if (!user) {
      throw new AuthException(AUTH_ERROR_CODES.EMAIL_CHANGE_TOKEN_INVALID)
    }

    this.assertStillBound(context, user)
    // Standing is re-read too: a token minted before a suspension must not move the recovery
    // address (where a password reset goes) of an account that has since been blocked.
    assertAccountUsable(user, this.options.blockedStatuses)
    // Re-checked here and not only at request time: the two are separated by the whole TTL,
    // and whoever registers the address in between would otherwise lose it to this change.
    await pinned(this.assertAddressIsFree(user, context.newEmail))

    const oldEmail = user.email
    await pinned(
      this.userRepo.updateEmail({
        id: context.userId,
        tenantId: context.tenantId,
        email: context.newEmail
      })
    )
    logEvent(this.logger, 'AUTH_EMAIL_CHANGED', { userId: context.userId })
    this.announce(request, {
      type: 'confirmed',
      userId: context.userId,
      tenantId: context.tenantId,
      newEmail: context.newEmail,
      previousEmail: oldEmail,
      expiresAt: null
    })

    await pinned(this.notifyAndRecord(user, oldEmail, context.newEmail, request))
  }

  /**
   * Proves the caller is the account holder: the password when the account has one, else the recent
   * real sign-in of the caller's own session.
   *
   * A missing password is a wrong one: it pays the same KDF, counts the same failure and answers
   * the same code, so the caller learns nothing from leaving it out.
   */
  private async proveCaller(
    user: AuthUser,
    currentHash: string | null,
    tenantId: string,
    currentPassword: string | undefined,
    sid: string | undefined
  ): Promise<void> {
    if (currentHash !== null) {
      await pinned(this.reproveCaller(user.id, tenantId, currentHash, currentPassword ?? ''))
      return
    }
    await pinned(
      this.reauthentication.assertReauthenticated(
        'dashboard',
        user.id,
        null,
        undefined,
        tenantId,
        sid
      )
    )
  }

  /**
   * Re-proves the caller's password, counting a failure against the account.
   *
   * @throws {@link AuthException} `ACCOUNT_LOCKED` while the account's re-proof budget is spent,
   *   and `INVALID_CREDENTIALS` for a wrong password.
   */
  private async reproveCaller(
    userId: string,
    tenantId: string,
    passwordHash: string,
    currentPassword: string
  ): Promise<void> {
    // Counted like a login: a caller with a stolen access token must not guess the password here
    // without limit, and the per-route IP limit is no substitute (it is not keyed to the account).
    // Namespaced by flow so it cannot lock the owner out of `login`, and by tenant-scoped subject
    // so two tenants' user `1` keep two budgets.
    const bfIdentifier = reproofCounterId('email-change', userId, tenantId, this.options.hmacKey)
    const verdict = await pinned(
      settleReproof(this.bruteForce, bfIdentifier, () =>
        this.passwordService.compare(currentPassword, passwordHash)
      )
    )
    if (verdict === 'locked') {
      logEvent(this.logger, 'AUTH_ACCOUNT_LOCKED', { flow: 'email_change' })
      throw new AuthException(AUTH_ERROR_CODES.ACCOUNT_LOCKED)
    }
    if (verdict === 'wrong') {
      logEvent(this.logger, 'AUTH_PASSWORD_REJECTED', { flow: 'email_change' })
      throw new AuthException(AUTH_ERROR_CODES.INVALID_CREDENTIALS)
    }
  }

  /**
   * Takes a confirmation token: reads its record and deletes it, atomically, so a link works once.
   *
   * @throws {@link AuthException} `EMAIL_CHANGE_TOKEN_INVALID` when the token is unknown, malformed
   *   or already taken.
   * @throws The tenant gate's refusal when the record's tenant is unusable in `enforce`.
   */
  private async consumeToken(tokenHash: string): Promise<EmailChangeContext> {
    const raw = await pinned(this.redis.get(emailChangeRecordKey(tokenHash)))
    if (raw === null) {
      throw new AuthException(AUTH_ERROR_CODES.EMAIL_CHANGE_TOKEN_INVALID)
    }

    const context = parseEmailChangeContext(raw)
    if (context === null) {
      // A record nobody wrote to spec is consumed like any other: a link works exactly once.
      await pinned(this.redis.del(emailChangeRecordKey(tokenHash)))
      throw new AuthException(AUTH_ERROR_CODES.EMAIL_CHANGE_TOKEN_INVALID)
    }

    // A refused tenant answers here, with the record still in place, so the link works once the
    // tenant resumes.
    await pinned(assertTenantUsable(this.options, this.tenantGate, context.tenantId))

    // Atomic compare-and-delete: a link works exactly once, whatever happens after, and of two
    // confirmations of one token exactly one takes it. The index goes with it, but only while it
    // still names this token, so a replacement that landed since the read keeps its own.
    const indexKey = emailChangeIndexKey(context.userId, context.tenantId, this.options.hmacKey)
    if (!(await pinned(consumeEmailChange(this.redis, { tokenHash, record: raw, indexKey })))) {
      throw new AuthException(AUTH_ERROR_CODES.EMAIL_CHANGE_TOKEN_INVALID)
    }
    return checked(context)
  }

  // ---------------------------------------------------------------------------
  // getPending()
  // ---------------------------------------------------------------------------

  /**
   * The address change the account has pending, if it can still be confirmed.
   *
   * @param userId - The authenticated caller, from their own claims.
   * @param tenantId - The tenant that caller belongs to, from the same claims.
   * @returns The change, or `null` when none is pending, it expired, or it can no longer be
   *   confirmed (the password changed since it was requested; the stale pair is removed).
   */
  async getPending(userId: string, tenantId: string): Promise<PendingEmailChange | null> {
    const change = await pinned(readPendingChange(this.pendingRead(userId, tenantId)))
    return checked(change)
  }

  // ---------------------------------------------------------------------------
  // cancel()
  // ---------------------------------------------------------------------------

  /**
   * Withdraws the address change the account has pending.
   *
   * Answers the same whether or not one was pending, so the route is no oracle for it. When one was
   * withdrawn, the account's current address is told, because a change nobody at that address
   * started is exactly what that mail exists to show.
   *
   * @param userId - The authenticated caller, from their own claims.
   * @param tenantId - The tenant that caller belongs to, from the same claims.
   * @param context - Request metadata for `onEmailChangeLifecycle`.
   * @throws {@link AuthException} `TOO_MANY_REQUESTS` when the pending change was replaced under
   *   the caller on every attempt.
   */
  async cancel(userId: string, tenantId: string, context?: HookContext): Promise<void> {
    const indexKey = emailChangeIndexKey(userId, tenantId, this.options.hmacKey)
    for (let attempt = 0; attempt < STORE_ATTEMPTS; attempt += 1) {
      const loaded = await pinned(loadPendingChange(this.pendingRead(userId, tenantId)))
      if (loaded === null) return
      if (await pinned(this.dropLoaded(loaded, indexKey))) {
        logEvent(this.logger, 'AUTH_EMAIL_CHANGE_CANCELLED', { userId })
        this.announce(context, this.cancelledEvent(loaded, 'user'))
        await pinned(this.notifyCancelled(loaded))
        return
      }
    }
    throw new AuthException(AUTH_ERROR_CODES.TOO_MANY_REQUESTS)
  }

  // ---------------------------------------------------------------------------
  // resend()
  // ---------------------------------------------------------------------------

  /**
   * Sends the verification for the pending change again, to the same address, with a new token.
   *
   * The new token replaces the old one, which stops working, and the lifetime of the change does
   * not move: a resend never extends the time an attacker's planted request can wait. The mail goes
   * first and the swap after it, as a compare-and-swap against the index as it was read, so a
   * failed send writes nothing and the old link keeps working. Two resends racing each other can
   * both mail, and one of the two links is then dead; the loser answers `429`, because the other
   * just sent.
   *
   * @param userId - The authenticated caller, from their own claims.
   * @param tenantId - The tenant that caller belongs to, from the same claims.
   * @param context - Request metadata for `onEmailChangeLifecycle`.
   * @returns The pending change as it now stands.
   * @throws {@link AuthException} `EMAIL_CHANGE_NOT_PENDING` when nothing can be resent.
   * @throws {@link AuthException} `TOO_MANY_REQUESTS` with `retryAfterSeconds` inside the resend
   *   interval or after the last permitted mail.
   * @throws {@link AuthException} `EMAIL_ALREADY_EXISTS` when the address was taken meanwhile; the
   *   change is dropped, since it could never be confirmed.
   */
  async resend(
    userId: string,
    tenantId: string,
    context?: HookContext
  ): Promise<PendingEmailChange> {
    const loaded = await pinned(loadPendingChange(this.pendingRead(userId, tenantId)))
    if (loaded === null) throw new AuthException(AUTH_ERROR_CODES.EMAIL_CHANGE_NOT_PENDING)
    this.assertResendAccepted(loaded)
    await pinned(this.assertStillFree(loaded, userId, tenantId, context))

    const rawToken = generateSecureToken(EMAIL_CHANGE_TOKEN_BYTES)
    await pinned(
      this.deliverVerification(userId, loaded.user.tenantId, loaded.context.newEmail, rawToken)
    )
    const now = Date.now()
    const index = {
      newEmail: loaded.context.newEmail,
      requestedAt: loaded.index.requestedAt,
      expiresAt: loaded.index.expiresAt,
      sentCount: loaded.index.sentCount + 1,
      lastSentAt: new Date(now).toISOString()
    }
    const ttl = Math.ceil((Date.parse(index.expiresAt) - now) / 1_000)
    const swapped = ttl > 0 && (await pinned(this.swapToken(loaded, sha256(rawToken), index, ttl)))
    if (!swapped) throw await pinned(this.lostResend(userId, tenantId))

    logEvent(this.logger, 'AUTH_EMAIL_CHANGE_RESENT', { userId })
    this.announce(context, {
      type: 'resent',
      userId,
      tenantId: loaded.user.tenantId,
      newEmail: index.newEmail,
      expiresAt: index.expiresAt
    })
    return checked(toPendingChange(index, now))
  }

  // ---------------------------------------------------------------------------
  // Private helpers
  // ---------------------------------------------------------------------------

  /** What a read of the account's pending change needs. */
  private pendingRead(userId: string, tenantId: string): PendingChangeRead {
    return {
      redis: this.redis,
      userRepo: this.userRepo,
      indexKey: emailChangeIndexKey(userId, tenantId, this.options.hmacKey),
      userId,
      tenantId
    }
  }

  /** Removes a loaded pair, but only while the index still holds what was read. */
  private dropLoaded(loaded: LoadedPendingChange, indexKey: string): Promise<boolean> {
    return dropEmailChange(this.redis, {
      tokenHash: loaded.index.tokenHash,
      indexKey,
      rawIndex: loaded.rawIndex
    })
  }

  /** The `cancelled` event of a loaded change. */
  private cancelledEvent(
    loaded: LoadedPendingChange,
    reason: 'user' | 'address_taken'
  ): EmailChangeLifecycleEvent {
    return {
      type: 'cancelled',
      userId: loaded.user.id,
      tenantId: loaded.user.tenantId,
      newEmail: loaded.context.newEmail,
      previousEmail: null,
      expiresAt: null,
      reason
    }
  }

  /**
   * Reports an event to the host's `onEmailChangeLifecycle`, after the work it describes is done.
   *
   * Detached like the other after-commit hooks: a host's failure never changes an answer the
   * caller already earned, and what a failing hook wrote is not published.
   */
  private announce(
    context: HookContext | undefined,
    event: Omit<EmailChangeLifecycleEvent, 'previousEmail'> & { previousEmail?: string | null }
  ): void {
    const hook = this.hooks?.onEmailChangeLifecycle?.bind(this.hooks)
    if (!hook) return
    const full: EmailChangeLifecycleEvent = { previousEmail: null, ...event }
    runDetached(
      this.logger,
      () => hook(full, context ?? createEmptyHookContext()),
      'onEmailChangeLifecycle'
    )
  }

  /**
   * Tells the account's current address that a pending change was withdrawn, fire-and-forget.
   *
   * Optional on the provider. A failure is logged opaquely and never fails the cancellation.
   */
  private async notifyCancelled(loaded: LoadedPendingChange): Promise<void> {
    const { user, context } = loaded
    if (!this.emailProvider.sendEmailChangeCancelledNotification) return
    try {
      await pinned(
        sendWithLocale(this.userRepo, { id: user.id, tenantId: user.tenantId }, (...locale) =>
          this.emailProvider.sendEmailChangeCancelledNotification?.(
            user.tenantId,
            user.email,
            context.newEmail,
            ...locale
          )
        )
      )
    } catch (err: unknown) {
      logDelivery(this.logger, 'email_change_cancelled_notice', err)
    }
  }

  /** Refuses a resend the interval or the ceiling holds back, with the seconds to wait. */
  private assertResendAccepted(loaded: LoadedPendingChange): void {
    const retryAfterSeconds = resendRetryAfterSeconds(loaded.index, Date.now())
    if (retryAfterSeconds !== null) {
      throw new AuthException(AUTH_ERROR_CODES.TOO_MANY_REQUESTS, { retryAfterSeconds })
    }
  }

  /**
   * Refuses a resend whose address has been taken since the request, dropping the change.
   *
   * The `409` reveals nothing the request did not already reveal: it runs the same
   * {@link assertAddressIsFree} a request does. And the change could never be confirmed, since
   * confirmation runs that check again, so keeping it would only leave a link that fails.
   */
  private async assertStillFree(
    loaded: LoadedPendingChange,
    userId: string,
    tenantId: string,
    context: HookContext | undefined
  ): Promise<void> {
    // Only a taken address drops the change. A repository that fails to answer is not an answer, so
    // its error passes through with the change left in place.
    if (!(await pinned(this.addressIsTaken(loaded.user, loaded.context.newEmail)))) return
    const indexKey = emailChangeIndexKey(userId, tenantId, this.options.hmacKey)
    if (await pinned(this.dropLoaded(loaded, indexKey))) {
      logEvent(this.logger, 'AUTH_EMAIL_CHANGE_CANCELLED', { userId })
      this.announce(context, this.cancelledEvent(loaded, 'address_taken'))
    }
    throw new AuthException(AUTH_ERROR_CODES.EMAIL_ALREADY_EXISTS)
  }

  /** Swaps the pending token for a new one, only while the index still holds what was read. */
  private swapToken(
    loaded: LoadedPendingChange,
    tokenHash: string,
    index: EmailChangeIndexFields,
    ttl: number
  ): Promise<boolean> {
    return storeEmailChange(this.redis, {
      indexKey: emailChangeIndexKey(loaded.user.id, loaded.user.tenantId, this.options.hmacKey),
      tokenHash,
      record: stringifyJson(loaded.context),
      index: indexValue(tokenHash, index),
      ttl,
      superseded: { raw: loaded.rawIndex, tokenHash: loaded.index.tokenHash }
    })
  }

  /**
   * The answer to a resend whose swap did not happen: the change is still pending, so another
   * request changed it meanwhile and has just mailed, or it is gone.
   */
  private async lostResend(userId: string, tenantId: string): Promise<AuthException> {
    const now = Date.now()
    const current = await pinned(loadPendingChange(this.pendingRead(userId, tenantId)))
    if (current === null)
      return checked(new AuthException(AUTH_ERROR_CODES.EMAIL_CHANGE_NOT_PENDING))
    const retryAfterSeconds =
      resendRetryAfterSeconds(current.index, now) ?? EMAIL_CHANGE_RESEND_INTERVAL_MS / 1_000
    return checked(new AuthException(AUTH_ERROR_CODES.TOO_MANY_REQUESTS, { retryAfterSeconds }))
  }

  /**
   * Stores the token over whatever change the account had pending, atomically, and reports whether
   * there was one.
   *
   * The write is a compare-and-swap against the index as it was read: two requests at the same
   * instant cannot each delete the other's record and leave two tokens alive, because the loser
   * reads again and replaces the winner's.
   *
   * @returns Whether an earlier pending change was replaced, and when this one expires.
   */
  private async storeOverPending(
    userId: string,
    tenantId: string,
    tokenHash: string,
    context: EmailChangeContext
  ): Promise<{ replaced: boolean; expiresAt: string }> {
    const { tokenTtlSeconds } = this.options.emailChange
    const indexKey = emailChangeIndexKey(userId, tenantId, this.options.hmacKey)
    for (let attempt = 0; attempt < STORE_ATTEMPTS; attempt += 1) {
      const raw = await pinned(this.redis.get(indexKey))
      const held = raw === null ? null : readIndexValue(raw)
      const now = Date.now()
      const at = new Date(now).toISOString()
      const expiresAt = new Date(now + tokenTtlSeconds * 1_000).toISOString()
      const stored = await pinned(
        storeEmailChange(this.redis, {
          indexKey,
          tokenHash,
          record: stringifyJson(context),
          index: indexValue(tokenHash, {
            newEmail: context.newEmail,
            requestedAt: at,
            expiresAt,
            sentCount: 1,
            lastSentAt: at
          }),
          ttl: tokenTtlSeconds,
          superseded: raw === null ? null : { raw, tokenHash: held?.tokenHash ?? '' }
        })
      )
      if (stored) return checked({ replaced: held !== null, expiresAt })
    }
    throw new AuthException(AUTH_ERROR_CODES.TOO_MANY_REQUESTS)
  }

  /**
   * Refuses an address the account already has, or that another account in the tenant holds.
   *
   * Answering `EMAIL_ALREADY_EXISTS` discloses that an address is registered in the caller's
   * tenant. Where `register` is mounted it discloses the same; where accounts are created by
   * invitation only, this route is itself a way for a signed-in user to learn it, behind that
   * user's password and the route's throttle. Withholding it would leave a user who typos into
   * a colleague's address waiting on a message that never comes, with no way to tell why.
   *
   * The account's own current address is refused through the same code: it is a change that
   * changes nothing, and letting it through would send a verification for a move that is not
   * happening.
   *
   * @param user - The account requesting the change.
   * @param newEmail - The normalized target address.
   */
  private async assertAddressIsFree(user: AuthUser, newEmail: string): Promise<void> {
    if (await pinned(this.addressIsTaken(user, newEmail))) {
      throw new AuthException(AUTH_ERROR_CODES.EMAIL_ALREADY_EXISTS)
    }
  }

  /** Whether the address is the account's own or already registered in its tenant. */
  private async addressIsTaken(user: AuthUser, newEmail: string): Promise<boolean> {
    if (normalizeEmail(user.email) === newEmail) return true
    const existing = await pinned(
      this.userRepo.findByEmail({ email: newEmail, tenantId: user.tenantId })
    )
    return Boolean(existing)
  }

  /**
   * Refuses a token whose binding no longer matches the account's password.
   *
   * {@link requestChange} writes the empty string for an account that had no password. It is
   * accepted while the account still has none and refused once it has one, as a token whose
   * password changed. A record with no fingerprint, or a non-string
   * one, cannot reach here: it fails {@link parseEmailChangeContext} and the token is refused before
   * this runs.
   *
   * @param context - The stored record.
   * @param user - The account it names.
   */
  private assertStillBound(context: EmailChangeContext, user: AuthUser): void {
    if (!isBoundToPassword(context, user)) {
      logEvent(this.logger, 'AUTH_EMAIL_CHANGE_TOKEN_STALE')
      throw new AuthException(AUTH_ERROR_CODES.EMAIL_CHANGE_TOKEN_INVALID)
    }
  }

  /**
   * Sends the confirmation link to the new address and waits for the provider's answer.
   *
   * Non-null by construction: `onModuleInit` refuses to boot without the sender. The rejection is
   * re-thrown REDACTED rather than propagated as-is. This send is awaited so a failure surfaces
   * instead of reporting "sent", which means the provider's error travels up to the controller and
   * is logged by `AuthExceptionFilter`'s unknown-exception path. A relay that rejects by quoting
   * the body puts `rawToken` into that error, so propagating the original publishes the
   * credential through this library's own filter — the caller never gets a chance to contain it,
   * because the caller is this library.
   */
  private async deliverVerification(
    userId: string,
    tenantId: string,
    newEmail: string,
    rawToken: string
  ): Promise<void> {
    try {
      await pinned(
        sendWithLocale(this.userRepo, { id: userId, tenantId }, (...locale) =>
          this.emailProvider.sendEmailChangeVerification?.(tenantId, newEmail, rawToken, ...locale)
        )
      )
    } catch (err: unknown) {
      throw redactedChannelError(err)
    }
  }

  /**
   * Notifies the old address, then stores `email_changed`: a store that hangs or refuses never
   * delays the notice, and a failure of the notice outranks the append's refusal.
   */
  private async notifyAndRecord(
    user: AuthUser,
    oldEmail: string,
    newEmail: string,
    request: HookContext | undefined
  ): Promise<void> {
    await pinned(
      recordAfter(
        () => this.notifyOldAddress(user.id, user.tenantId, oldEmail, newEmail),
        () =>
          recordAccountEvent(
            this.events,
            'email_changed',
            { userId: user.id, plane: 'dashboard', tenantId: user.tenantId, email: newEmail },
            { ip: request?.ip ?? '', userAgent: request?.userAgent ?? '' }
          )
      )
    )
  }

  /**
   * Tells the old address that the account moved, fire-and-forget.
   *
   * A delivery failure does not roll back a change the user asked for and has proven — but it
   * is logged, because this message is the owner's last chance to see a takeover at an address
   * they still control, and an operator needs to know when it did not go out.
   *
   * @param userId - The account, read for its language.
   * @param tenantId - The account's tenant.
   * @param oldEmail - The address the account is leaving.
   * @param newEmail - The address it moved to.
   */
  private async notifyOldAddress(
    userId: string,
    tenantId: string,
    oldEmail: string,
    newEmail: string
  ): Promise<void> {
    if (!this.emailProvider.sendEmailChangedNotification) return
    try {
      await pinned(
        sendWithLocale(this.userRepo, { id: userId, tenantId }, (...locale) =>
          this.emailProvider.sendEmailChangedNotification?.(tenantId, oldEmail, newEmail, ...locale)
        )
      )
    } catch (err: unknown) {
      // The opaque description, matching what the provider does for this same message. The
      // notification RENDERS the new address, so a relay that rejects by quoting the body puts it
      // into this error — and quoting it RE-ENCODED puts it past any redaction, which is why the
      // rule is to publish none of the channel's text rather than to strip parts of it. This is
      // the second line the same failure reaches under `onDeliveryError: 'rethrow'`, and
      // containing a value in one place and not the other contains it nowhere.
      logDelivery(this.logger, 'email_change_notice', err)
    }
  }
}
