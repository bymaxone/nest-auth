import { Inject, Injectable, Logger } from '@nestjs/common'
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
import type { IEmailProvider } from '../interfaces/email-provider.interface'
import type { AuthUser, IUserRepository } from '../interfaces/user-repository.interface'
import { logEvent, logDelivery } from '../observability/log-event'
import { AuthRedisService } from '../redis/auth-redis.service'
import {
  consumeEmailChange,
  indexValue,
  readIndexValue,
  storeEmailChange
} from '../redis/email-change.script'
import { assertNotBlocked } from '../utils/assert-not-blocked'
import { stringifyJson } from '../utils/captured-builtins'
import { redactedChannelError } from '../utils/describe-error'
import { sendWithLocale } from '../utils/email-locale'
import { normalizeEmail } from '../utils/normalize-email'
import { checked, pinned, PinnedAll } from '../utils/settle'
import { BruteForceService } from './brute-force.service'
import { readPendingChange } from './email-change-pending'
import {
  isBoundToPassword,
  parseEmailChangeContext,
  type EmailChangeContext
} from './email-change-record'
import { PasswordService } from './password.service'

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
    @Inject(BruteForceService) private readonly bruteForce: BruteForceService
  ) {}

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
   * @param dto - The new address and the current password.
   * @throws {@link AuthException} `INVALID_CREDENTIALS` when the account has no local password
   *   or the submitted one is wrong — the same code a failed login returns, so a thief holding
   *   an access token learns nothing they did not already know.
   * @throws {@link AuthException} `EMAIL_ALREADY_EXISTS` when the address is the account's own
   *   or belongs to another account in the tenant.
   */
  async requestChange(userId: string, tenantId: string, dto: ChangeEmailDto): Promise<void> {
    const newEmail = normalizeEmail(dto.newEmail)

    const user = await pinned(this.userRepo.findById({ id: userId, tenantId }))
    // A verified token whose subject no longer exists, and an account with no local password,
    // answer identically: the caller cannot prove a credential this account does not have.
    if (!user?.passwordHash) {
      throw new AuthException(AUTH_ERROR_CODES.INVALID_CREDENTIALS)
    }

    // Counted like a login: a caller with a stolen access token must not guess the password here
    // without limit, and the per-route IP limit is no substitute (it is not keyed to the account).
    // Namespaced by flow so it cannot lock the owner out of `login`, and by tenant-scoped subject
    // so two tenants' user `1` keep two budgets.
    const bfIdentifier = reproofCounterId('email-change', userId, tenantId, this.options.hmacKey)
    if (await pinned(this.bruteForce.isLockedOut(bfIdentifier))) {
      logEvent(this.logger, 'AUTH_ACCOUNT_LOCKED', { flow: 'email_change' })
      throw new AuthException(AUTH_ERROR_CODES.ACCOUNT_LOCKED)
    }

    const ok = await pinned(this.passwordService.compare(dto.currentPassword, user.passwordHash))
    if (!ok) {
      await pinned(this.bruteForce.recordFailure(bfIdentifier))
      logEvent(this.logger, 'AUTH_PASSWORD_REJECTED', { flow: 'email_change' })
      throw new AuthException(AUTH_ERROR_CODES.INVALID_CREDENTIALS)
    }

    await pinned(this.bruteForce.resetFailures(bfIdentifier))

    await pinned(this.assertAddressIsFree(user, newEmail))

    const rawToken = generateSecureToken(EMAIL_CHANGE_TOKEN_BYTES)
    const context: EmailChangeContext = {
      userId,
      newEmail,
      tenantId: user.tenantId,
      // Binds the token to the password in force right now, exactly as a reset token is bound.
      // An attacker who plants a change request and waits loses it the moment the victim
      // changes their password — which is the first thing a victim does.
      passwordFingerprint: sha256(user.passwordHash)
    }
    const replaced = await pinned(
      this.storeOverPending(userId, user.tenantId, sha256(rawToken), context)
    )

    await pinned(this.deliverVerification(userId, user.tenantId, newEmail, rawToken))
    if (replaced) logEvent(this.logger, 'AUTH_EMAIL_CHANGE_REPLACED', { userId })
    else logEvent(this.logger, 'AUTH_EMAIL_CHANGE_REQUESTED', { userId })
  }

  // ---------------------------------------------------------------------------
  // confirmChange()
  // ---------------------------------------------------------------------------

  /**
   * Completes an address change against a token that came back from the new address.
   *
   * @param dto - The single-use token.
   * @throws {@link AuthException} `EMAIL_CHANGE_TOKEN_INVALID` when the token is unknown,
   *   expired, already used, malformed, or no longer bound to the account's password.
   * @throws {@link AuthException} `EMAIL_ALREADY_EXISTS` when the address was taken between
   *   the request and the confirmation.
   */
  async confirmChange(dto: ConfirmEmailChangeDto): Promise<void> {
    const tokenHash = sha256(dto.token)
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

    // Atomic compare-and-delete: a link works exactly once, whatever happens after, and of two
    // confirmations of one token exactly one takes it. The index goes with it, but only while it
    // still names this token, so a replacement that landed since the read keeps its own.
    const indexKey = emailChangeIndexKey(context.userId, context.tenantId, this.options.hmacKey)
    if (!(await pinned(consumeEmailChange(this.redis, { tokenHash, record: raw, indexKey })))) {
      throw new AuthException(AUTH_ERROR_CODES.EMAIL_CHANGE_TOKEN_INVALID)
    }

    const user = await pinned(
      this.userRepo.findById({ id: context.userId, tenantId: context.tenantId })
    )
    if (!user) {
      throw new AuthException(AUTH_ERROR_CODES.EMAIL_CHANGE_TOKEN_INVALID)
    }

    this.assertStillBound(context, user)
    // Standing is re-read too: a token minted before a suspension must not move the recovery
    // address (where a password reset goes) of an account that has since been blocked.
    assertNotBlocked(user.status, this.options.blockedStatuses)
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

    await pinned(this.notifyOldAddress(user.id, user.tenantId, oldEmail, context.newEmail))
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
    const change = await pinned(
      readPendingChange({
        redis: this.redis,
        userRepo: this.userRepo,
        indexKey: emailChangeIndexKey(userId, tenantId, this.options.hmacKey),
        userId,
        tenantId
      })
    )
    return checked(change)
  }

  // ---------------------------------------------------------------------------
  // Private helpers
  // ---------------------------------------------------------------------------

  /**
   * Stores the token over whatever change the account had pending, atomically, and reports whether
   * there was one.
   *
   * The write is a compare-and-swap against the index as it was read: two requests at the same
   * instant cannot each delete the other's record and leave two tokens alive, because the loser
   * reads again and replaces the winner's.
   *
   * @returns `true` when an earlier pending change was replaced.
   */
  private async storeOverPending(
    userId: string,
    tenantId: string,
    tokenHash: string,
    context: EmailChangeContext
  ): Promise<boolean> {
    const { tokenTtlSeconds } = this.options.emailChange
    const indexKey = emailChangeIndexKey(userId, tenantId, this.options.hmacKey)
    for (let attempt = 0; attempt < STORE_ATTEMPTS; attempt += 1) {
      const raw = await pinned(this.redis.get(indexKey))
      const held = raw === null ? null : readIndexValue(raw)
      const now = Date.now()
      const at = new Date(now).toISOString()
      const stored = await pinned(
        storeEmailChange(this.redis, {
          indexKey,
          tokenHash,
          record: stringifyJson(context),
          index: indexValue(tokenHash, {
            newEmail: context.newEmail,
            requestedAt: at,
            expiresAt: new Date(now + tokenTtlSeconds * 1_000).toISOString(),
            sentCount: 1,
            lastSentAt: at
          }),
          ttl: tokenTtlSeconds,
          superseded: raw === null ? null : { raw, tokenHash: held?.tokenHash ?? '' }
        })
      )
      if (stored) return held !== null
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
    if (normalizeEmail(user.email) === newEmail) {
      throw new AuthException(AUTH_ERROR_CODES.EMAIL_ALREADY_EXISTS)
    }
    const existing = await pinned(
      this.userRepo.findByEmail({ email: newEmail, tenantId: user.tenantId })
    )
    if (existing) {
      throw new AuthException(AUTH_ERROR_CODES.EMAIL_ALREADY_EXISTS)
    }
  }

  /**
   * Refuses a token whose binding no longer matches the account's password.
   *
   * {@link requestChange} refuses an account with no password, so it never writes the empty
   * string; one can still arrive from an older writer or another implementation, and it names an
   * account that had no password. It is accepted while the account still has none and refused once
   * it has one, as a token whose password changed. A record with no fingerprint, or a non-string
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
