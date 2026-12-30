import { Inject, Injectable, Logger, Optional } from '@nestjs/common'
import type { Request } from 'express'

import { AUTH_CODE_RESEND_COOLDOWN_SECONDS } from '../../shared/constants/code-delivery'
import type { CodeDelivery } from '../../shared/types/code-delivery.types'
import {
  BYMAX_AUTH_EMAIL_PROVIDER,
  BYMAX_AUTH_HOOKS,
  BYMAX_AUTH_OPTIONS,
  GUARDED_USER_REPOSITORY
} from '../bymax-auth.constants'
import type { ResolvedOptions } from '../config/resolved-options'
import { reproofCounterId } from '../constants/reproof-counter'
import { otpRecordSubject } from '../constants/tenant-email-subjects'
import { generateSecureToken, hmacSha256, sha256, timingSafeCompare } from '../crypto/secure-token'
import type { ChangePasswordDto } from '../dto/change-password.dto'
import type { ForgotPasswordDto } from '../dto/forgot-password.dto'
import type { ResendOtpDto } from '../dto/resend-otp.dto'
import type { ResetPasswordDto } from '../dto/reset-password.dto'
import type { SetPasswordDto } from '../dto/set-password.dto'
import type { VerifyOtpDto } from '../dto/verify-otp.dto'
import { AUTH_ERROR_CODES } from '../errors/auth-error-codes'
import { AuthException } from '../errors/auth-exception'
import type { IAuthHooks } from '../interfaces/auth-hooks.interface'
import type { IEmailProvider } from '../interfaces/email-provider.interface'
import type { AuthUser, IUserRepository } from '../interfaces/user-repository.interface'
import type { VerifiedOtp } from '../interfaces/verified-otp.interface'
import { logEvent, logDelivery } from '../observability/log-event'
import { AuthRedisService } from '../redis/auth-redis.service'
import { answerResetRequest } from '../utils/answer-reset-request'
import { stringifyJson } from '../utils/captured-builtins'
import { classifyResetProof } from '../utils/classify-reset-proof'
import { describeChannelStatus } from '../utils/describe-error'
import { sendDetached } from '../utils/detached-send'
import { sendWithLocale } from '../utils/email-locale'
import { hasPassword, passwordHashOrNull } from '../utils/has-password'
import { settleReproof } from '../utils/lockout-verdict'
import { toSafeUser } from '../utils/mfa-safe-user'
import { normalizeEmail } from '../utils/normalize-email'
import {
  endAllSessions,
  endOtherSessions,
  sendPasswordChangedNotice
} from '../utils/password-effects'
import type { PasswordEffects } from '../utils/password-effects'
import { recordAccountEvent, recordAfterSweeps, requestClient } from '../utils/record-account-event'
import type { AccountEventClient } from '../utils/record-account-event'
import { resendCooldownKey } from '../utils/resend-cooldown'
import { parseResetContext } from '../utils/reset-context'
import type { ResetContext } from '../utils/reset-context'
import { resolveTenantId } from '../utils/resolve-tenant-id'
import { runDetached } from '../utils/run-detached'
import { createEmptyHookContext } from '../utils/sanitize-headers'
import type { RevocationRow } from '../utils/session-revocation'
import { checked, pinned, PinnedAll } from '../utils/settle'
import { tenantScoped } from '../utils/tenant-scoped'
import { AuthEventsRecorder } from './auth-events.recorder'
import { BruteForceService } from './brute-force.service'
import { codeLifetimeSeconds } from './code-delivery.service'
import { OtpService } from './otp.service'
import { PasswordService } from './password.service'
import { ReauthenticationService } from './reauthentication.service'
import { SessionService } from './session.service'
import { TenantGateService } from './tenant-gate.service'

// ---------------------------------------------------------------------------
// Module-level constants
// ---------------------------------------------------------------------------

/** Minimum response time in milliseconds for anti-enumeration endpoints. */
const ANTI_ENUM_MIN_MS = 300

/**
 * TTL in seconds for the `verifiedToken` issued after OTP verification.
 * 5 minutes is enough to complete the password reset form.
 */
export const VERIFIED_TOKEN_TTL_SECONDS = 300

/**
 * OTP purpose string used as the namespace segment in Redis keys.
 * Matches the format `otp:password_reset:{identifier}` inside OtpService.
 */
const PASSWORD_RESET_PURPOSE = 'password_reset'

// ---------------------------------------------------------------------------
// PasswordResetService
// ---------------------------------------------------------------------------

/**
 * Manages the password-reset lifecycle for dashboard users.
 *
 * Supports two reset flows, configured via `BymaxAuthModuleOptions.passwordReset.method`:
 *
 * - **Token** (`method: 'token'`): A high-entropy random token is emailed to the user.
 *   The client submits it via `POST /password/reset-password` with `{ token }`.
 *
 * - **OTP** (`method: 'otp'`): A short numeric OTP is emailed to the user. The client
 *   can either:
 *   1. Submit OTP directly: `POST /password/reset-password` with `{ otp }`.
 *   2. Pre-verify the OTP: `POST /password/verify-otp` → receive a `verifiedToken`
 *      (5-minute single-use token) → `POST /password/reset-password` with `{ verifiedToken }`.
 *
 * All public endpoints (`initiateReset`, `resendOtp`) apply timing normalization
 * ({@link ANTI_ENUM_MIN_MS}) to prevent email-existence enumeration via response time.
 *
 * @remarks
 * Anti-enumeration design: `initiateReset` and `resendOtp` always respond with the
 * same result regardless of whether the email exists or the user is eligible.
 * Error codes and error shapes are intentionally identical for "not found" and
 * "wrong input" to avoid leaking the existence of an account.
 *
 * @layer Service
 */
@PinnedAll()
@Injectable()
export class PasswordResetService {
  private readonly logger = new Logger(PasswordResetService.name)

  constructor(
    @Inject(BYMAX_AUTH_OPTIONS) private readonly options: ResolvedOptions,
    @Inject(GUARDED_USER_REPOSITORY) private readonly userRepo: IUserRepository,
    @Inject(BYMAX_AUTH_EMAIL_PROVIDER)
    @Optional()
    private readonly emailProvider: IEmailProvider | null,
    @Inject(BYMAX_AUTH_HOOKS) @Optional() private readonly hooks: IAuthHooks | null,
    @Inject(OtpService) private readonly otpService: OtpService,
    @Inject(PasswordService) private readonly passwordService: PasswordService,
    @Inject(AuthRedisService) private readonly redis: AuthRedisService,
    @Inject(SessionService) private readonly sessionService: SessionService,
    @Inject(BruteForceService) private readonly bruteForce: BruteForceService,
    @Inject(ReauthenticationService) private readonly reauthentication: ReauthenticationService,
    @Inject(TenantGateService)
    @Optional()
    private readonly tenantGate: TenantGateService | null = null,
    @Inject(AuthEventsRecorder)
    @Optional()
    private readonly events: AuthEventsRecorder | null = null
  ) {}

  // ---------------------------------------------------------------------------
  // Public API
  // ---------------------------------------------------------------------------

  /**
   * Initiates a password reset for the given email address.
   *
   * Looks up the user by `email + tenantId`. If found and eligible (not banned,
   * inactive, or suspended), issues a reset token or OTP (depending on
   * `options.passwordReset.method`) and sends it via the email provider.
   *
   * **Resolves the same way** whether or not the account exists:
   * - The email does not exist in the tenant.
   * - The account is blocked.
   * - Issuing or storing the code, or the email provider, fails for an account that exists.
   *
   * What a failure answers, and when the cooldown this call took is released, is decided in one
   * place, {@link answerResetRequest}. The response cannot be used to probe whether an email
   * address is registered.
   *
   * Timing normalization: the method always takes at least {@link ANTI_ENUM_MIN_MS}
   * milliseconds to respond, regardless of whether the user was found.
   *
   * @param dto - Validated DTO containing `email` and `tenantId`.
   */
  async initiateReset(dto: ForgotPasswordDto, req: Request): Promise<CodeDelivery> {
    // The configured resolver is authoritative, exactly as it is for login and register: a
    // deployment that derives the tenant from the request has stated that the body's value is
    // not to be trusted. Without this a caller on one tenant could drive reset mail at accounts
    // in another, and a reset started under the resolved tenant could never be completed —
    // the stored context and this step would disagree about which tenant it belonged to.
    const tenantId = await pinned(this.tenantOf(dto.tenantId, req))
    // The address is canonicalized here for the same reason the tenant is resolved here: every
    // control on this path is keyed on it. The OTP record, its five-attempt ceiling and the
    // resend cooldown all hang off `hmac(len(tenantId):tenantId:email)`, so left raw, `USER@x.com` and
    // `user@x.com` key different records — varying the case alone bought a fresh attempt budget
    // and a fresh send, and the account lookup was left depending on whether the host's
    // repository happens to compare case-insensitively.
    dto = { ...dto, tenantId, email: normalizeEmail(dto.email) }
    const start = Date.now()

    const { method } = this.options.passwordReset
    return checked(
      await pinned(
        this.answerResetRequest(dto.email, tenantId, start, (userId) =>
          method === 'otp'
            ? this.sendOtp(dto.email, tenantId, userId)
            : this.sendToken(dto.email, tenantId, userId)
        )
      )
    )
  }

  /**
   * Resets the user's password using a verified proof (token, OTP, or verifiedToken).
   *
   * Exactly one of `dto.token`, `dto.otp`, or `dto.verifiedToken` must be present:
   *
   * - `token` — consumed atomically from Redis (`pw_reset:{sha256(token)}`).
   * - `otp` — verified by {@link OtpService} and consumed on success.
   * - `verifiedToken` — consumed atomically from Redis (`pw_vtok:{sha256(verifiedToken)}`).
   *
   * The proof is classified before anything else is judged, so a request with none, with more than
   * one, or with one the configured method does not accept is an invalid token whatever password it
   * carries and never reaches the password policy. Then the password is judged, then the proof is
   * spent.
   *
   * On success the user's password is updated and all sessions are invalidated.
   * The method throws an {@link AuthException} on any failure — no timing
   * normalization is applied here since the error reveals only that the proof
   * was invalid, not whether the account exists.
   *
   * @param dto - Validated DTO with `email`, `newPassword`, `tenantId`, and one proof field.
   * @throws {@link AuthException} `PASSWORD_RESET_TOKEN_INVALID` when the proof is absent,
   *   consumed, expired, or method-mismatch detected.
   * @throws {@link AuthException} `OTP_INVALID` — one answer for every OTP failure — for
   *   OTP-path failures.
   */
  async resetPassword(dto: ResetPasswordDto, req: Request): Promise<void> {
    // The configured resolver is authoritative, exactly as it is for login and register: a
    // deployment that derives the tenant from the request has stated that the body's value is
    // not to be trusted. Without this a caller on one tenant could drive reset mail at accounts
    // in another, and a reset started under the resolved tenant could never be completed —
    // the stored context and this step would disagree about which tenant it belonged to.
    const tenantId = await pinned(this.tenantOf(dto.tenantId, req))
    dto = { ...dto, tenantId, email: normalizeEmail(dto.email) }
    // The proof is classified first, without being looked up or spent: more than one, none, or one
    // the configured method does not accept is refused as an invalid token whatever password the
    // request carries, so a caller holding no usable proof never reaches the password policy. Its
    // breach screen may be an outbound query (the bundled HIBP provider), and such a caller must
    // not be able to drive it.
    const proof = classifyResetProof(this.options.passwordReset.method, dto)

    // The new password is judged BEFORE the proof is spent.
    //
    // Every proof on this path is single-use and consumed atomically (`GETDEL` for the two token
    // shapes, the Lua script for the OTP), so a rejection that arrived after the consumption
    // would burn the caller's only credential for a mistake in the request itself, and the whole
    // mail round trip would have to be repeated. Only a caller who presented a well-formed proof
    // of the right kind reaches this check, at the route's three requests per five minutes.
    await pinned(this.passwordService.assertAcceptable(dto.newPassword, 'newPassword'))

    const client = requestClient(req)
    const { email, newPassword } = dto
    if (proof.kind === 'token') {
      await pinned(this.resetWithToken(email, tenantId, proof.value, newPassword, client))
    } else if (proof.kind === 'verifiedToken') {
      await pinned(this.resetWithVerifiedToken(email, tenantId, proof.value, newPassword, client))
    } else {
      await pinned(this.resetWithOtp(email, tenantId, proof.value, newPassword, client))
    }
  }

  /**
   * Verifies a password-reset OTP and exchanges it for a short-lived `verifiedToken`.
   *
   * The `verifiedToken` is a 64-character hex string stored in Redis under
   * `pw_vtok:{sha256(token)}` with a {@link VERIFIED_TOKEN_TTL_SECONDS} TTL.
   * It can be submitted via `dto.verifiedToken` in `resetPassword` within 5 minutes.
   *
   * The OTP is consumed on success (single-use). Timing normalization is applied by
   * {@link OtpService.verify} — all failure paths take at least 100 ms.
   * @param dto - Validated DTO with `email`, `tenantId`, and `otp`.
   * @returns The raw `verifiedToken` (64-char hex) to forward to the client, and its lifetime in seconds.
   * @throws {@link AuthException} `OTP_INVALID` for every OTP failure — a wrong code, a
   *   record that is not in Redis, and an exhausted attempt ceiling are indistinguishable.
   * @throws {@link AuthException} `PASSWORD_RESET_TOKEN_INVALID` when the user is not
   *   found after OTP verification (prevents issuing tokens for non-existent accounts).
   */
  async verifyOtp(dto: VerifyOtpDto, req: Request): Promise<VerifiedOtp> {
    // The configured resolver is authoritative, exactly as it is for login and register: a
    // deployment that derives the tenant from the request has stated that the body's value is
    // not to be trusted. Without this a caller on one tenant could drive reset mail at accounts
    // in another, and a reset started under the resolved tenant could never be completed —
    // the stored context and this step would disagree about which tenant it belonged to.
    const tenantId = await pinned(this.tenantOf(dto.tenantId, req))
    dto = { ...dto, tenantId, email: normalizeEmail(dto.email) }
    const identifier = this.otpIdentifier(tenantId, dto.email)
    await pinned(this.otpService.verify(PASSWORD_RESET_PURPOSE, identifier, dto.otp))

    // After successful OTP verification, ensure the account still exists before
    // issuing the verifiedToken. Use PASSWORD_RESET_TOKEN_INVALID to prevent
    // distinguishing "OTP consumed for a deleted account" from other failures.
    const user = tenantScoped(
      await pinned(this.userRepo.findByEmail({ email: dto.email, tenantId })),
      tenantId
    )
    if (!user) {
      throw new AuthException(AUTH_ERROR_CODES.PASSWORD_RESET_TOKEN_INVALID)
    }

    const verifiedToken = generateSecureToken()
    const context: ResetContext = {
      userId: user.id,
      email: dto.email,
      tenantId: tenantId,
      passwordFingerprint: await pinned(this.passwordFingerprintOf(user.id, user.tenantId))
    }
    await pinned(
      this.redis.set(
        `pw_vtok:${sha256(verifiedToken)}`,
        stringifyJson(context),
        VERIFIED_TOKEN_TTL_SECONDS
      )
    )

    return checked({ verifiedToken, expiresInSeconds: VERIFIED_TOKEN_TTL_SECONDS })
  }

  /**
   * Requests a new password-reset OTP for the given email address.
   *
   * Subject to an atomic 60-second cooldown enforced via a Redis NX key to
   * prevent OTP flooding. Resolves the same way whether or not the user exists —
   * anti-enumeration principle; what a failure answers is decided in one place,
   * {@link answerResetRequest}.
   *
   * Timing normalization: always takes at least {@link ANTI_ENUM_MIN_MS} ms.
   *
   * @param dto - Validated DTO with `email` and `tenantId`.
   */
  async resendOtp(dto: ResendOtpDto, req: Request): Promise<CodeDelivery> {
    // The configured resolver is authoritative, exactly as it is for login and register: a
    // deployment that derives the tenant from the request has stated that the body's value is
    // not to be trusted. Without this a caller on one tenant could drive reset mail at accounts
    // in another, and a reset started under the resolved tenant could never be completed —
    // the stored context and this step would disagree about which tenant it belonged to.
    const tenantId = await pinned(this.tenantOf(dto.tenantId, req))
    dto = { ...dto, tenantId, email: normalizeEmail(dto.email) }
    const start = Date.now()

    // `sendOtp` stores the OTP in Redis synchronously, then fires the email provider call as
    // fire-and-forget (void). The timing floor in `answerResetRequest` is correct only because
    // the email send is NOT awaited here. If this is changed to `await`, the email RTT is added
    // to the synchronous path, creating a timing difference between "user found" and "user not found" responses.
    // This route mails an OTP whichever method is configured, so it reports that lifetime.
    const send = (userId: string): Promise<void> => this.sendOtp(dto.email, tenantId, userId)
    const ttl = this.options.passwordReset.otpTtlSeconds
    return checked(await pinned(this.answerResetRequest(dto.email, tenantId, start, send, ttl)))
  }

  // ---------------------------------------------------------------------------
  // Private helpers — reset requests
  // ---------------------------------------------------------------------------

  /** Runs one `forgot-password` or `resend-otp` request through the shared failure rule. */
  private answerResetRequest(
    email: string,
    tenantId: string,
    start: number,
    issue: (userId: string) => Promise<void>,
    expiresInSeconds = codeLifetimeSeconds(PASSWORD_RESET_PURPOSE, this.options)
  ): Promise<CodeDelivery> {
    return answerResetRequest(
      { redis: this.redis, logger: this.logger },
      {
        cooldownKey: resendCooldownKey(PASSWORD_RESET_PURPOSE, this.otpIdentifier(tenantId, email)),
        cooldownSeconds: AUTH_CODE_RESEND_COOLDOWN_SECONDS,
        expiresInSeconds,
        floorMs: ANTI_ENUM_MIN_MS,
        start,
        findAccount: async () =>
          checked(
            tenantScoped(await pinned(this.userRepo.findByEmail({ email, tenantId })), tenantId)
          ),
        isBlocked: (status) => this.isBlocked(status),
        issue
      }
    )
  }

  // ---------------------------------------------------------------------------
  // Private helpers — reset paths
  // ---------------------------------------------------------------------------

  /**
   * Token-based reset path: atomically consumes the token from Redis and updates
   * the password.
   *
   * Uses {@link AuthRedisService.getdel} to atomically read and delete the token
   * in a single round-trip, preventing TOCTOU races where two concurrent requests
   * with the same token both succeed.
   */
  private async resetWithToken(
    email: string,
    tenantId: string,
    rawToken: string,
    newPassword: string,
    client: AccountEventClient
  ): Promise<void> {
    const contextJson = await pinned(this.redis.getdel(`pw_reset:${sha256(rawToken)}`))

    if (contextJson === null) {
      throw new AuthException(AUTH_ERROR_CODES.PASSWORD_RESET_TOKEN_INVALID)
    }

    const context = parseResetContext(contextJson, this.logger)

    // Defence-in-depth: verify email and tenantId match the stored context.
    // Compare SHA-256 digests rather than the raw variable-length strings — the
    // underlying `timingSafeCompare` returns `false` on length mismatch, which
    // would leak whether the submitted email is the same length as the stored
    // one. Hashing to a fixed 64-char digest removes that length oracle.
    if (
      !timingSafeCompare(sha256(context.email), sha256(email)) ||
      !timingSafeCompare(sha256(context.tenantId), sha256(tenantId))
    ) {
      throw new AuthException(AUTH_ERROR_CODES.PASSWORD_RESET_TOKEN_INVALID)
    }

    await pinned(this.assertResetTokenStillBound(context))
    await pinned(this.applyPasswordReset(context, newPassword, client))
  }

  /**
   * Direct OTP reset path: verifies and consumes the OTP, then updates the password.
   */
  private async resetWithOtp(
    email: string,
    tenantId: string,
    otp: string,
    newPassword: string,
    client: AccountEventClient
  ): Promise<void> {
    const identifier = this.otpIdentifier(tenantId, email)
    await pinned(this.otpService.verify(PASSWORD_RESET_PURPOSE, identifier, otp))

    const user = tenantScoped(
      await pinned(this.userRepo.findByEmail({ email, tenantId })),
      tenantId
    )
    if (!user) {
      // OTP was consumed but user disappeared — treat as token invalid.
      throw new AuthException(AUTH_ERROR_CODES.PASSWORD_RESET_TOKEN_INVALID)
    }

    const who = { userId: user.id, tenantId: user.tenantId, email: user.email }
    await pinned(this.applyPasswordReset(who, newPassword, client))
  }

  /**
   * VerifiedToken reset path: atomically consumes the verifiedToken from Redis
   * and updates the password.
   */
  private async resetWithVerifiedToken(
    email: string,
    tenantId: string,
    rawVerifiedToken: string,
    newPassword: string,
    client: AccountEventClient
  ): Promise<void> {
    const contextJson = await pinned(this.redis.getdel(`pw_vtok:${sha256(rawVerifiedToken)}`))

    if (contextJson === null) {
      throw new AuthException(AUTH_ERROR_CODES.PASSWORD_RESET_TOKEN_INVALID)
    }

    const context = parseResetContext(contextJson, this.logger)

    // Compare SHA-256 digests to eliminate the variable-length oracle in
    // `timingSafeCompare`. See `resetWithToken` for the full rationale.
    if (
      !timingSafeCompare(sha256(context.email), sha256(email)) ||
      !timingSafeCompare(sha256(context.tenantId), sha256(tenantId))
    ) {
      throw new AuthException(AUTH_ERROR_CODES.PASSWORD_RESET_TOKEN_INVALID)
    }

    await pinned(this.assertResetTokenStillBound(context))
    await pinned(this.applyPasswordReset(context, newPassword, client))
  }

  /**
   * Hashes the new password and updates it in the user repository.
   * Then invalidates all active sessions via the Redis SET so the user
   * must re-authenticate with the new credentials.
   *
   * @remarks
   * **Operation order is intentional.** Password is updated BEFORE sessions are
   * invalidated. If the process crashes between the two operations:
   *
   * - Stale refresh tokens may survive until their TTL expires, but the old
   *   password is no longer valid for new logins — an attacker with a stolen
   *   password cannot issue new sessions.
   *
   * The reverse order (invalidate sessions first) is more dangerous: if
   * `updatePassword` fails after `revokeSessionsAndBumpEpoch`, the old password
   * remains valid and the attacker can still authenticate with it.
   *
   * Cross-store atomicity between the DB and Redis is inherently unavailable.
   * The current ordering minimises the security impact of a partial failure.
   */
  /**
   * Changes the password of an already-authenticated account, proving identity with the
   * current password rather than an emailed token.
   *
   * This is the flow ASVS v5 §6.2.2 and §6.2.3 require at Level 1 — "users can change their
   * password", and "password change functionality requires the user's current and new
   * password" — and it was the one credential operation this library did not own. Without it a
   * consumer either sends their users through the *unauthenticated* recovery flow to rotate a
   * password they already know, or rebuilds the operation themselves against a hash format the
   * README forbids them to touch.
   *
   * The current password is what makes it safe. A session alone is not proof of identity: a
   * token lifted by XSS or from a shared machine would otherwise be enough to rotate the
   * credential, lock the real owner out of an account they still know the password to, and
   * keep the attacker in.
   *
   * Every other session is ended on success (ASVS v5 §7.4.3), and the token epoch is bumped so
   * already-issued access tokens die with them. The caller's own refresh session survives when
   * it can be identified, so the device that just changed the password stays signed in —
   * silently re-minting its access token on the next rotation. When it cannot be identified,
   * every session goes, including this one: a change that leaves an unknown session alive is
   * the failure this control exists to prevent.
   *
   * @param userId - The authenticated account, taken from the verified token — never the body.
   * @param dto - Validated current and new password.
   * @param currentRefreshToken - The caller's raw refresh token, when the request carried one.
   * @param client - The caller's address and agent. A direct call that omits it stores the placeholder.
   * @throws {@link AuthException} `INVALID_CREDENTIALS` when the current password does not
   *   match, or the account has no local password (an OAuth-only account has nothing to
   *   change; its credential belongs to the provider).
   * @throws {@link AuthException} `PASSWORD_COMPROMISED` when the new password is refused by
   *   the configured breach checker.
   */
  async changePassword(
    userId: string,
    tenantId: string,
    dto: ChangePasswordDto,
    currentRefreshToken?: string,
    client?: AccountEventClient
  ): Promise<void> {
    // Scoped, like every other read of an account. The unscoped form is why the write below had
    // no tenant to pass: a lookup by bare id cannot tell the caller which tenant it answered for.
    const user = await pinned(this.userRepo.findById({ id: userId, tenantId }))
    // A verified token whose subject no longer exists, and an account with no local password,
    // answer identically: the caller cannot prove a credential this account does not have.
    if (!user?.passwordHash) {
      throw new AuthException(AUTH_ERROR_CODES.INVALID_CREDENTIALS)
    }

    await pinned(
      this.assertCurrentPassword(userId, tenantId, user.passwordHash, dto.currentPassword)
    )

    // The session to keep has to be a live one, and that is settled before the password changes:
    // a stale token would otherwise write the new credential and then fail to keep anything.
    const keptHash = await pinned(
      this.resolveCurrentSession(userId, user.tenantId, currentRefreshToken)
    )

    await pinned(this.passwordService.assertAcceptable(dto.newPassword, 'newPassword'))
    const passwordHash = await pinned(this.passwordService.hash(dto.newPassword))
    await pinned(this.userRepo.updatePassword({ id: userId, tenantId, passwordHash }))

    await pinned(this.afterPasswordWritten(user, keptHash, client))
  }

  /**
   * Stores the FIRST password of an account that has none, so it can sign in with an address and a
   * password as well as through its provider.
   *
   * The order is part of the contract. The port method is checked before the account is read, so a
   * host without it answers the same 501 whatever the account. An account that already has a password
   * is refused before any proof is asked for: the answer reveals nothing the caller's own account
   * view does not, and a caller who cannot set a password has no use for the re-proof. The proof is
   * the recent real sign-in of the caller's own session, because there is no password to re-prove
   * and a session alone is what a stolen token carries. The write is a compare-and-set, so a
   * password stored by another writer after the read is never overwritten.
   *
   * @param userId - The authenticated account, taken from the verified token.
   * @param tenantId - The tenant of that token.
   * @param sid - The caller's session id, from its token; the recent-sign-in mark is bound to it.
   * @param dto - The validated new password.
   * @param currentRefreshToken - The caller's raw refresh token, when the request carried one.
   * @param client - The caller's address and agent.
   * @throws {@link AuthException} `FEATURE_NOT_CONFIGURED` when the host's repository has no
   *   `setPasswordIfAbsent`; `PASSWORD_ALREADY_SET` when the account has a password or another
   *   writer stored one first; `REAUTHENTICATION_REQUIRED` without a recent real sign-in;
   *   `PASSWORD_COMPROMISED` when the breach checker refuses the password.
   */
  async setPassword(
    userId: string,
    tenantId: string,
    sid: string | undefined,
    dto: SetPasswordDto,
    currentRefreshToken?: string,
    client?: AccountEventClient
  ): Promise<void> {
    const setIfAbsent = this.userRepo.setPasswordIfAbsent?.bind(this.userRepo)
    if (setIfAbsent === undefined) {
      throw new AuthException(AUTH_ERROR_CODES.FEATURE_NOT_CONFIGURED)
    }
    const user = await pinned(this.userRepo.findById({ id: userId, tenantId }))
    if (!user) throw new AuthException(AUTH_ERROR_CODES.TOKEN_INVALID)
    if (hasPassword(user)) throw new AuthException(AUTH_ERROR_CODES.PASSWORD_ALREADY_SET)

    await pinned(
      this.reauthentication.assertReauthenticated(
        'dashboard',
        userId,
        passwordHashOrNull(user),
        undefined,
        tenantId,
        sid
      )
    )
    const keptHash = await pinned(
      this.resolveCurrentSession(userId, user.tenantId, currentRefreshToken)
    )

    await pinned(this.passwordService.assertAcceptable(dto.newPassword, 'newPassword'))
    const passwordHash = await pinned(this.passwordService.hash(dto.newPassword))
    const stored = await pinned(setIfAbsent({ id: userId, tenantId, passwordHash }))
    // Another writer stored a password after the read: nothing changed, so nothing is swept, said or recorded.
    if (!stored) throw new AuthException(AUTH_ERROR_CODES.PASSWORD_ALREADY_SET)

    await pinned(this.afterPasswordWritten(user, keptHash, client))
  }

  /**
   * What follows a stored password, for the change and the first set alike: every other session
   * ends, the owner is told, and the event is stored.
   *
   * The notice and the event follow whatever the sweep does, and the sweep's own error is raised
   * after them: the password did change, so the owner must hear it and the log must say so even when
   * a session could not be ended. The rows follow the sweep and the notice, so a store that hangs or
   * refuses never delays them.
   */
  private async afterPasswordWritten(
    user: AuthUser,
    keptHash: string | undefined,
    client: AccountEventClient | undefined
  ): Promise<void> {
    await pinned(
      recordAfterSweeps(
        () =>
          recordAccountEvent(
            this.events,
            'password_changed',
            { userId: user.id, plane: 'dashboard', tenantId: user.tenantId, email: user.email },
            client
          ),
        async (rows) => {
          // The sweep bumps the epoch itself, which is what reaches the stateless access tokens that
          // a session sweep alone leaves valid until they expire.
          let refused: { error: unknown } | undefined
          try {
            rows.push(await pinned(this.endOtherSessions(user.id, user.tenantId, keptHash, client)))
          } catch (error: unknown) {
            refused = { error }
          }
          await pinned(this.notifyPasswordChanged(user))
          if (refused) throw refused.error
        }
      )
    )
  }

  /** Settles the current-password proof against its counter; refuses a wrong or a locked one. */
  private async assertCurrentPassword(
    userId: string,
    tenantId: string,
    passwordHash: string,
    currentPassword: string
  ): Promise<void> {
    // Counted like a login, and for the same reason: this door asks for the account password, and a
    // caller holding a stolen access token but not the password could otherwise guess it without limit,
    // and winning replaces the credential and locks the owner out. The per-route IP limit is not that
    // control: a distributed caller sidesteps it, and it is not keyed to the account being attacked. The
    // counter is namespaced by flow so it cannot lock the owner out of `login` instead.
    // Counted under the tenant-scoped subject, not the bare id: a repository id is unique only
    // within a tenant, so two tenants' user `1` need two budgets, or failures against one lock the
    // other out with no credential. `userSubject` is injective over (tenant, user).
    const bfIdentifier = reproofCounterId('change-password', userId, tenantId, this.options.hmacKey)
    const verdict = await pinned(
      settleReproof(this.bruteForce, bfIdentifier, () =>
        this.passwordService.compare(currentPassword, passwordHash)
      )
    )
    if (verdict === 'locked') {
      logEvent(this.logger, 'AUTH_ACCOUNT_LOCKED', { flow: 'change_password' })
      throw new AuthException(AUTH_ERROR_CODES.ACCOUNT_LOCKED)
    }
    if (verdict === 'wrong') {
      logEvent(this.logger, 'AUTH_PASSWORD_REJECTED', { flow: 'change_password' })
      throw new AuthException(AUTH_ERROR_CODES.INVALID_CREDENTIALS)
    }
  }

  /**
   * The hash of the live session a presented refresh token stands for, or `undefined` when the
   * request carried none. Refuses a token that names no live session of the account; a token that
   * rotated away while the password was being verified stands for the session that replaced it.
   */
  private async resolveCurrentSession(
    userId: string,
    tenantId: string,
    currentRefreshToken: string | undefined
  ): Promise<string | undefined> {
    if (currentRefreshToken === undefined || currentRefreshToken.length === 0) return undefined
    return await pinned(
      this.sessionService.resolveLiveSession({
        userId,
        tenantId,
        sessionHash: sha256(currentRefreshToken)
      })
    )
  }

  /** Ends every session but the one to keep; see {@link endOtherSessions}. */
  private endOtherSessions(
    userId: string,
    tenantId: string,
    keptHash: string | undefined,
    client?: AccountEventClient
  ): Promise<RevocationRow> {
    return endOtherSessions(this.passwordEffects(), userId, tenantId, keptHash, client)
  }

  /** Sends the "your password changed" notice; see {@link sendPasswordChangedNotice}. */
  private async notifyPasswordChanged(user: AuthUser): Promise<void> {
    await pinned(sendPasswordChangedNotice(this.passwordEffects(), user))
  }

  /** What the password-change side effects read from this service. */
  private passwordEffects(): PasswordEffects {
    return {
      redis: this.redis,
      hooks: this.hooks,
      logger: this.logger,
      events: this.events,
      sessions: this.sessionService,
      emailProvider: this.emailProvider,
      userRepo: this.userRepo
    }
  }

  /**
   * A digest of the account's current password hash, used to bind a reset token to it.
   *
   * The hash itself never leaves the repository — only this digest goes into Redis, so a leaked
   * snapshot of the reset keyspace reveals nothing about the credential. An account with no
   * local password yields the empty string, which is a value like any other: a token minted
   * then is invalidated as soon as one is set, because the digest of that password differs from it.
   */
  private async passwordFingerprintOf(userId: string, tenantId: string): Promise<string> {
    const user = await pinned(this.userRepo.findById({ id: userId, tenantId }))
    return user?.passwordHash ? sha256(user.passwordHash) : ''
  }

  /**
   * Refuses a reset token whose binding no longer matches the account's current password.
   *
   * Several `pw_reset:` keys can be alive at once, and completing a reset with one used to
   * leave the others valid — the wrong end state precisely when it matters, since a victim
   * resetting because an attacker read a link from their mailbox had not closed the link the
   * attacker read. The binding makes the first completed reset, or an authenticated change,
   * invalidate all of them.
   *
   * An empty stored fingerprint was minted for an account with no password, and is compared like
   * any other: accepted while the account still has none, refused once it has one. A record with no
   * fingerprint, or a non-string one, never reaches here: {@link parseResetContext} refuses it like
   * an unknown token.
   */
  private async assertResetTokenStillBound(context: ResetContext): Promise<void> {
    if (
      context.passwordFingerprint ===
      (await pinned(this.passwordFingerprintOf(context.userId, context.tenantId)))
    )
      return

    logEvent(this.logger, 'AUTH_PASSWORD_RESET_TOKEN_STALE')
    throw new AuthException(AUTH_ERROR_CODES.PASSWORD_RESET_TOKEN_INVALID)
  }

  private async applyPasswordReset(
    { userId, tenantId, email }: Pick<ResetContext, 'userId' | 'tenantId' | 'email'>,
    newPassword: string,
    client: AccountEventClient
  ): Promise<void> {
    // The breach check ran in `resetPassword`, before the proof was spent — see the note there.
    const passwordHash = await pinned(this.passwordService.hash(newPassword))
    await pinned(this.userRepo.updatePassword({ id: userId, tenantId, passwordHash }))
    await pinned(
      recordAfterSweeps(
        () =>
          recordAccountEvent(
            this.events,
            'password_reset',
            { userId, plane: 'dashboard', tenantId, email },
            client
          ),
        async (rows) => {
          // Revoke every session AND invalidate already-issued access tokens: an atomic Lua
          // invalidation, then the epoch bump, which must land before the reset returns. Deleting
          // the refresh sessions alone would leave a stolen access token valid until it expires.
          const fx = this.passwordEffects()
          rows.push(await pinned(endAllSessions(fx, userId, tenantId, client, 'password_reset')))
          await pinned(this.notifyAfterReset(userId, tenantId))
        }
      )
    )
  }

  /** Tells the owner of an account whose password was just reset, and then the host. */
  private async notifyAfterReset(userId: string, tenantId: string): Promise<void> {
    // The same repository read serves the notification, which a reset needs at least as much as
    // a change does: the classic takeover completes a reset from a compromised mailbox and
    // deletes the mail. The hook after it is fire-and-forget.
    const user = await pinned(this.userRepo.findById({ id: userId, tenantId }))
    if (user) {
      await pinned(this.notifyPasswordChanged(user))
      if (this.hooks?.afterPasswordReset) {
        const afterPasswordReset = this.hooks.afterPasswordReset.bind(this.hooks)
        runDetached(
          this.logger,
          () =>
            afterPasswordReset(toSafeUser(user), {
              ...createEmptyHookContext(),
              plane: 'dashboard'
            }),
          'afterPasswordReset'
        )
      }
    }
  }

  // ---------------------------------------------------------------------------
  // Private helpers — email sending
  // ---------------------------------------------------------------------------

  /**
   * Generates and stores a password-reset token, then sends it to the user's email.
   * Errors are caught and logged — they must not propagate to `initiateReset`.
   */
  private async sendToken(email: string, tenantId: string, userId: string): Promise<void> {
    if (!this.emailProvider) {
      logEvent(this.logger, 'AUTH_PROVIDER_MISSING', { flow: 'password_reset_token' })
      return
    }

    const rawToken = generateSecureToken()
    const tokenKey = `pw_reset:${sha256(rawToken)}`
    const context: ResetContext = {
      userId,
      email,
      tenantId,
      passwordFingerprint: await pinned(this.passwordFingerprintOf(userId, tenantId))
    }
    await pinned(
      this.redis.set(tokenKey, stringifyJson(context), this.options.passwordReset.tokenTtlSeconds)
    )

    // Rollback the Redis key if email delivery fails so an undeliverable token
    // does not linger in Redis until natural TTL expiry. A leaked Redis snapshot
    // could otherwise expose unconsumed reset tokens for accounts that never
    // received the email.
    // Captured out of the field: the guard above narrowed `this.emailProvider`, and that narrowing
    // does not survive into a handler the compiler cannot prove runs before the field changes.
    const provider = this.emailProvider

    sendDetached(
      () =>
        sendWithLocale(this.userRepo, { id: userId, tenantId }, (...locale) =>
          provider.sendPasswordResetToken(tenantId, email, rawToken, ...locale)
        ),
      async (err) => {
        // The event carries no user id and no address, and the description is the library's own: a
        // relay that rejects by quoting the body puts `rawToken` into the error, and this token is a
        // working password reset until its TTL expires, so nothing the channel wrote comes through.
        logDelivery(this.logger, 'password_reset_token', err)
        await this.dropUnsentToken(tokenKey)
      }
    )
  }

  /** Deletes the token of a reset whose delivery failed, so nothing keeps a working reset nobody was sent. */
  private async dropUnsentToken(tokenKey: string): Promise<void> {
    try {
      await pinned(this.redis.del(tokenKey))
    } catch (delErr: unknown) {
      // `delErr` comes from `redis.del` on a key that is a SHA-256 of the token, so no
      // quoted-body path can put a credential into it. That argument is still true and it is
      // no longer sufficient: the SAME argument was made for the session-cleanup handlers in
      // `AuthService`, which were also Redis and also stringified the rejection raw. What
      // decides it is not whether a credential can be there but whether the text is this
      // library's to publish — an ioredis rejection is unbounded, carries no guarantee about
      // control characters, and names the key, which embeds the consumer's user id.
      logEvent(this.logger, 'AUTH_PASSWORD_RESET_ROLLBACK_FAILED', {
        detail: describeChannelStatus(delErr)
      })
    }
  }

  /**
   * Generates and stores a password-reset OTP, then sends it to the user's email.
   * Errors are caught and logged — they must not propagate to `initiateReset`.
   */
  private async sendOtp(email: string, tenantId: string, userId: string): Promise<void> {
    if (!this.emailProvider) {
      logEvent(this.logger, 'AUTH_PROVIDER_MISSING', { flow: 'password_reset_otp' })
      return
    }

    const { otpLength, otpTtlSeconds } = this.options.passwordReset
    const identifier = this.otpIdentifier(tenantId, email)
    const otp = this.otpService.generate(otpLength)
    await pinned(this.otpService.store(PASSWORD_RESET_PURPOSE, identifier, otp, otpTtlSeconds))

    // Captured out of the field: the guard above narrowed `this.emailProvider`, and that narrowing
    // does not survive into a handler the compiler cannot prove runs before the field changes.
    const provider = this.emailProvider

    sendDetached(
      () =>
        sendWithLocale(this.userRepo, { id: userId, tenantId }, (...locale) =>
          provider.sendPasswordResetOtp(tenantId, email, otp, ...locale)
        ),
      // Redacted, not raw: the quoted body carries this otp, which resets the password, and an
      // SMTP rejection commonly names the recipient — which the provider removed from its own
      // line and then rethrew here. The event carries no user id and no address, and the
      // description is the library's own, so the reset code a relay quotes back never reaches it.
      (err) => logDelivery(this.logger, 'password_reset_otp', err)
    )
  }

  /** The tenant a request resolves to, which the registry gate is told about. */
  private tenantOf(dtoTenantId: string | null | undefined, req: Request): Promise<string> {
    return resolveTenantId(dtoTenantId, req, this.options.tenantIdResolver, this.tenantGate)
  }

  /**
   * Derives the HMAC-SHA-256 OTP identifier for a `tenantId + email` pair, over `otpRecordSubject`.
   *
   * HMAC is used (not bare SHA-256) because `email` is low-entropy — a bare SHA-256 hash could
   * be reversed by dictionary lookup if the Redis keyspace were ever exposed. The derived
   * `hmacKey` (distinct from `jwt.secret`) keys it, so a JWT-secret compromise does not directly
   * reveal Redis identifiers.
   */
  private otpIdentifier(tenantId: string, email: string): string {
    return hmacSha256(otpRecordSubject(tenantId, email), this.options.hmacKey)
  }

  /**
   * Returns `true` when the user's account status prevents password reset.
   *
   * Uses the `options.blockedStatuses` list (case-insensitive) to check if
   * the status is in the consumer-configured blocked set.
   */
  private isBlocked(status: string): boolean {
    const lower = status.toLowerCase()
    return this.options.blockedStatuses.some((s) => s.toLowerCase() === lower)
  }
}
