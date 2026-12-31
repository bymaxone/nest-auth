import { Inject, Injectable, Logger, Optional } from '@nestjs/common'

import { BYMAX_AUTH_OPTIONS, GUARDED_PLATFORM_USER_REPOSITORY } from '../bymax-auth.constants'
import type { ResolvedOptions } from '../config/resolved-options'
import { logoutPendingKey, logoutPendingTtlSeconds } from '../constants/logout-pending'
import { sessionId } from '../constants/session-id'
import { sessionIndexKey } from '../constants/user-keys'
import { hmacSha256, sha256 } from '../crypto/secure-token'
import type { PlatformLoginDto } from '../dto/platform-login.dto'
import { AUTH_ERROR_CODES } from '../errors/auth-error-codes'
import { AuthException } from '../errors/auth-exception'
import type {
  HookContext,
  IAuthHooks,
  SessionRevocationReason,
  SessionsRevokedEvent
} from '../interfaces/auth-hooks.interface'
import type {
  MfaChallengeResult,
  PlatformAuthResult,
  PlatformMeResult,
  RotatedTokenResult
} from '../interfaces/auth-result.interface'
import type {
  AuthPlatformUser,
  IPlatformUserRepository,
  SafeAuthPlatformUser
} from '../interfaces/platform-user-repository.interface'
import { logEvent } from '../observability/log-event'
import { AuthRedisService } from '../redis/auth-redis.service'
import { closeLogout, logoutNotice, type LogoutNotice } from '../utils/announce-logout'
import { assertNotBlocked } from '../utils/assert-not-blocked'
import { AuthHooksRef } from '../utils/auth-hooks-ref'
import { readLogoutOwner } from '../utils/logout-owner'
import { platformUserAsSafeUser } from '../utils/mfa-safe-user'
import { normalizeEmail } from '../utils/normalize-email'
import { settleLogoutWrites, settlePendingLogout, type LogoutWrites } from '../utils/pending-logout'
import { isMfaEnrollmentRequired } from '../utils/platform-mfa-policy'
import type { AccountEventClient } from '../utils/record-account-event'
import { runDetached } from '../utils/run-detached'
import { createEmptyHookContext } from '../utils/sanitize-headers'
import { logoutAccessWrites, type EndedSessionAccess } from '../utils/session-access'
import {
  announceSessionsRevoked,
  raiseRefusal,
  recordSessionsRevoked,
  revokeEverySession,
  revokeSparingOne
} from '../utils/session-revocation'
import { checked, pinned, PinnedAll } from '../utils/settle'
import { settleAfter, settleTogether, settleWrites } from '../utils/settle-writes'
import { AuthEventsRecorder } from './auth-events.recorder'
import { BruteForceService } from './brute-force.service'
import { PasswordService } from './password.service'
import { TokenManagerService } from './token-manager.service'

/** What the two login events of the platform plane have in common. */
const PASSWORD_LOGIN = { plane: 'platform', via: 'password' } as const

/** How many times the spared session is looked up again after it rotated away mid-sweep. */
const KEPT_SESSION_ATTEMPTS = 3

/**
 * Core authentication service for platform administrators.
 *
 * Orchestrates login, logout, token refresh, and session revocation for the
 * operator/super-admin layer. Platform admins are not tenant-scoped — they
 * authenticate against the global `IPlatformUserRepository`.
 *
 * All brute-force tracking uses an HMAC-SHA-256 identifier derived from the email
 * so that no PII appears in Redis keys and the identifier cannot be reversed via
 * dictionary lookup.
 *
 * @remarks
 * Platform refresh tokens are stored under `prt:{sha256(token)}` in Redis.
 * The `sess:{userId}` SET tracks all active session keys for a given admin,
 * enabling full-session revocation via {@link revokeAllPlatformSessions}.
 *
 * @layer Service
 */
@PinnedAll()
@Injectable()
export class PlatformAuthService {
  private readonly logger = new Logger(PlatformAuthService.name)

  constructor(
    @Inject(GUARDED_PLATFORM_USER_REPOSITORY)
    private readonly platformUserRepo: IPlatformUserRepository,
    @Inject(PasswordService) private readonly passwordService: PasswordService,
    @Inject(TokenManagerService) private readonly tokenManager: TokenManagerService,
    @Inject(BruteForceService) private readonly bruteForce: BruteForceService,
    @Inject(AuthRedisService) private readonly redis: AuthRedisService,
    @Inject(BYMAX_AUTH_OPTIONS) private readonly options: ResolvedOptions,
    // Defaulted, not merely `@Optional()`. This service is exported from the package entry for
    // consumers driving their own platform routes, so the emitted constructor signature is public
    // API: a parameter without a default is REQUIRED in the generated `.d.ts`, and every existing
    // six-argument construction would stop compiling. The default keeps those callers source-
    // compatible while Nest still injects the provider when one is registered.
    @Inject(AuthHooksRef) private readonly hooksRef: AuthHooksRef,
    @Inject(AuthEventsRecorder)
    @Optional()
    private readonly events: AuthEventsRecorder | null = null
  ) {}

  /** The host's hooks, read from the module's binding when a hook is needed. */
  private get hooks(): IAuthHooks | null {
    return this.hooksRef.get()
  }

  // ---------------------------------------------------------------------------
  // Login
  // ---------------------------------------------------------------------------

  /**
   * Authenticates a platform administrator with email and password.
   *
   * Returns either a full {@link PlatformAuthResult} or a {@link MfaChallengeResult}
   * when the admin has MFA enabled.
   *
   * @param dto - Login credentials (email + password).
   * @param ip - Client IP address (for session audit and brute-force tracking).
   * @param userAgent - User-Agent header value (for session description).
   * @returns Auth result or MFA challenge prompt.
   * @throws {@link AuthException} with `ACCOUNT_LOCKED` (429) when brute-force limit reached.
   * @throws {@link AuthException} with `INVALID_CREDENTIALS` on bad email/password.
   * @throws {@link AuthException} with the matching status code (403) when the admin's
   *   account status is configured as blocked.
   */
  async login(
    dto: PlatformLoginDto,
    ip: string,
    userAgent: string
  ): Promise<PlatformAuthResult | MfaChallengeResult> {
    // Canonicalize the email before deriving ANY email-keyed value below. The controllers
    // run `ValidationPipe` without `transform: true`, so a DTO `@Transform` would be
    // discarded and the lockout identifier would be derived from caller-controlled casing
    // — the case-rotation bypass, where each casing is a distinct lockout bucket yet
    // resolves the same admin. Merged immutably to avoid mutating the validated DTO.
    dto = { ...dto, email: normalizeEmail(dto.email) }

    const bfId = this.lockoutIdentifier(dto.email)

    if (await pinned(this.bruteForce.isLockedOut(bfId))) {
      await pinned(this.refuseLocked(bfId, dto.email, ip, userAgent))
    }

    let admin = await pinned(this.platformUserRepo.findByEmail(dto.email))

    // Admin-not-found path: run a dummy scrypt derivation before failing so an unknown
    // address costs the same wall-clock time as a known address with a wrong password.
    // Skipping it leaks a timing oracle (single-digit vs. tens of milliseconds) that
    // enumerates which administrator accounts exist despite the identical error body —
    // the same oracle the dashboard login already closes.
    if (!admin) {
      await pinned(this.passwordService.compareDummy(dto.password))
      await pinned(this.refuseCredentials(bfId, dto.email, ip, userAgent))
      throw new AuthException(AUTH_ERROR_CODES.INVALID_CREDENTIALS)
    }

    // The password is proved FIRST. The status gate below used to run ahead of the KDF to deny
    // an attacker hashing work on an account that could never sign in — but it answered with
    // the administrator's own status, in a millisecond, without touching the failure counter,
    // which enumerated operator accounts and read their moderation state on the
    // highest-privilege plane in the system. The hashing it saved is bounded by the per-IP
    // limiter; the disclosure was bounded by nothing.
    const matched = await pinned(this.passwordService.compare(dto.password, admin.passwordHash))
    if (!matched) {
      await pinned(this.refuseCredentials(bfId, dto.email, ip, userAgent, admin.id))
      throw new AuthException(AUTH_ERROR_CODES.INVALID_CREDENTIALS)
    }
    // A correct password found at the limit is refused as a wrong one over the limit is.
    const { locked } = await pinned(this.bruteForce.settleSuccess(bfId, { reset: false }))
    if (locked) await pinned(this.refuseLocked(bfId, dto.email, ip, userAgent))

    // The epoch, then the record: a removal that finished while the password was compared is in
    // the record the checks below run on, and one that finishes later is seen by the session write.
    const expectedEpoch = await pinned(this.tokenManager.readEpoch(admin.id, undefined, 'platform'))
    admin = await pinned(this.reloadProved(admin, dto.password))

    // Only now, with the password proved, is the account's state described. A suspended,
    // inactive, or banned administrator must never authenticate — without this a revoked
    // operator keeps full platform access as long as the password is known.
    await pinned(this.assertAllowed(admin, dto.email, ip, userAgent))

    await pinned(this.bruteForce.resetFailures(bfId))

    // MFA challenge path: issue a short-lived temp token and stop here.
    if (admin.mfaEnabled) {
      const mfaTempToken = await pinned(
        this.tokenManager.issueMfaTempToken(admin.id, 'platform', expectedEpoch)
      )
      logEvent(this.logger, 'AUTH_LOGIN_MFA_CHALLENGED', { ...PASSWORD_LOGIN, userId: admin.id })
      return checked({ mfaRequired: true, mfaTempToken })
    }

    return checked(await this.completeLogin(admin, dto.email, ip, userAgent, expectedEpoch))
  }

  /**
   * Counts a refused credential, records it, and records the lockout when this attempt closed the
   * window. An unknown address and a wrong password take this one path, so the store sees the same
   * writes for both.
   */
  private async refuseCredentials(
    bfId: string,
    email: string,
    ip: string,
    userAgent: string,
    userId?: string
  ): Promise<void> {
    const { crossed, locked } = await pinned(this.bruteForce.settleFailure(bfId))
    // An attempt over the limit is answered as locked and logs no refusal.
    if (locked) await pinned(this.refuseLocked(bfId, email, ip, userAgent))
    logEvent(this.logger, 'AUTH_LOGIN_INVALID_CREDENTIALS', { plane: 'platform' })
    // The failure record and the lockout event are both attempted whatever the store answers, and
    // the first refusal is raised after both; started together, two hung appends cost one deadline.
    await pinned(
      settleTogether([
        this.recordFailed(email, 'invalid_credentials', ip, userAgent, userId),
        this.recordLockout(crossed, email, ip, userAgent, userId)
      ])
    )
  }

  /**
   * Answers an attempt on a locked account with `ACCOUNT_LOCKED` and the seconds left. The
   * pre-check, an attempt over the limit and a correct password found at the limit all end here.
   */
  private async refuseLocked(
    bfId: string,
    email: string,
    ip: string,
    userAgent: string
  ): Promise<never> {
    logEvent(this.logger, 'AUTH_LOGIN_LOCKED', { plane: 'platform' })
    const retryAfterSeconds = await pinned(this.bruteForce.getRemainingLockoutSeconds(bfId))
    // `locked_out` names no account, as on the dashboard and for the pre-check.
    await pinned(this.recordFailed(email, 'locked_out', ip, userAgent))
    throw new AuthException(AUTH_ERROR_CODES.ACCOUNT_LOCKED, { retryAfterSeconds })
  }

  /** Records the lockout once, for the failure that reached the threshold. */
  private async recordLockout(
    crossed: boolean,
    email: string,
    ip: string,
    userAgent: string,
    userId?: string
  ): Promise<void> {
    if (!crossed || !this.events?.wants('lockout')) return
    await pinned(
      this.events.settle({
        type: 'lockout',
        plane: 'platform',
        tenantId: '',
        userId: userId ?? null,
        email,
        ip,
        userAgent
      })
    )
  }

  /** Refuses a blocked administrator and records the refusal. */
  private async assertAllowed(
    admin: AuthPlatformUser,
    email: string,
    ip: string,
    ua: string
  ): Promise<void> {
    try {
      assertNotBlocked(admin.status, this.options.blockedStatuses)
    } catch (err: unknown) {
      await pinned(this.recordFailed(email, 'account_blocked', ip, ua, admin.id))
      throw err
    }
  }

  /** Records a refused platform login: detached in best-effort, awaited in required. */
  private async recordFailed(
    email: string,
    reason: string,
    ip: string,
    userAgent: string,
    userId?: string
  ): Promise<void> {
    if (!this.events) return
    await pinned(
      this.events.settle({
        type: 'login_failed',
        plane: 'platform',
        tenantId: '',
        userId: userId ?? null,
        email,
        reason,
        ip,
        userAgent
      })
    )
  }

  /**
   * Issues the session of an administrator whose password was proved and who needs no second
   * factor, and records the sign-in.
   *
   * @param email - The address as `login` normalizes it, which is what the event stores.
   * @param expectedEpoch - The epoch read before the administrator was loaded.
   */
  private async completeLogin(
    admin: AuthPlatformUser,
    email: string,
    ip: string,
    userAgent: string,
    expectedEpoch: number
  ): Promise<PlatformAuthResult> {
    // Destructure credential fields before issuing tokens.
    const {
      passwordHash: _passwordHash,
      mfaSecret: _mfaSecret,
      mfaRecoveryCodes: _mfaRecoveryCodes,
      ...safeAdmin
    } = admin

    await pinned(this.recordSignIn(admin, email, ip, userAgent))
    const result = await pinned(
      this.tokenManager.issuePlatformTokens(safeAdmin, ip, userAgent, expectedEpoch, {
        refusedWith: AUTH_ERROR_CODES.INVALID_CREDENTIALS
      })
    )
    logEvent(this.logger, 'AUTH_LOGIN_SUCCEEDED', { ...PASSWORD_LOGIN, userId: admin.id })

    // Fire-and-forget: neither a slow repository nor a slow hook may block the auth response.
    this.recordLogin(admin, ip, userAgent)

    return checked(result)
  }

  /**
   * Loads the administrator again after the password was proved, and returns that record.
   *
   * A different hash is not a refusal by itself: a rehash replaces the hash and leaves the
   * password as it was, so the password is compared against the new one.
   *
   * @throws {AuthException} `INVALID_CREDENTIALS` when the record is gone, or no longer holds the password.
   */
  private async reloadProved(
    proved: AuthPlatformUser,
    password: string
  ): Promise<AuthPlatformUser> {
    const fresh = await pinned(this.platformUserRepo.findById(proved.id))
    if (!fresh?.passwordHash) throw new AuthException(AUTH_ERROR_CODES.INVALID_CREDENTIALS)
    if (
      fresh.passwordHash !== proved.passwordHash &&
      !(await pinned(this.passwordService.compare(password, fresh.passwordHash)))
    ) {
      throw new AuthException(AUTH_ERROR_CODES.INVALID_CREDENTIALS)
    }
    return checked(fresh)
  }

  /** Records the login for the event store before its session exists, so a refusal leaves none. */
  private async recordSignIn(
    admin: AuthPlatformUser,
    email: string,
    ip: string,
    userAgent: string
  ): Promise<void> {
    if (!this.events) return
    await pinned(
      this.events.settle({
        type: 'login',
        plane: 'platform',
        tenantId: '',
        userId: admin.id,
        email,
        ip,
        userAgent,
        via: 'password'
      })
    )
  }

  /**
   * Records a sign-in that needed no second factor: the time of the login, and the host's
   * `afterLogin`. The login waits for neither; a failure is logged, never raised.
   */
  private recordLogin(admin: AuthPlatformUser, ip: string, userAgent: string): void {
    const { id } = admin
    runDetached(this.logger, () => this.platformUserRepo.updateLastLogin(id), 'updateLastLogin')
    if (!this.hooks?.afterLogin) return
    const afterLogin = this.hooks.afterLogin.bind(this.hooks)
    const context = { plane: 'platform' as const, userId: id, ip, userAgent, sanitizedHeaders: {} }
    runDetached(this.logger, () => afterLogin(platformUserAsSafeUser(admin), context), 'afterLogin')
  }

  // ---------------------------------------------------------------------------
  // Logout
  // ---------------------------------------------------------------------------

  /**
   * Logs out a platform administrator by revoking the access token JTI and
   * deleting the associated platform refresh session from Redis.
   *
   * A token that was already exchanged still ends the sign-in it belonged to; see
   * {@link readLogoutOwner}. It is not reported as reuse.
   *
   * @param accessToken - Raw access token; absent, malformed or expired adds no blacklist entry.
   * @param rawRefreshToken - The raw opaque platform refresh token.
   * @returns The id of the administrator, or `''` when nothing kept for the token names one.
   */
  async logout(accessToken: string, rawRefreshToken: string): Promise<string> {
    // The stored session names its owner: presenting the refresh token proves possession and the
    // record proves whose it is, so an operator whose access token has long expired can still sign
    // out. Claims read from an access token would not name the owner once it has expired.
    const tokenHash = sha256(rawRefreshToken)
    const markerKey = logoutPendingKey('platform', tokenHash)
    const record = await pinned(readLogoutOwner(this.redis, 'platform', tokenHash))
    const { userId, familyId, fromSession, unread } = record
    logEvent(this.logger, 'AUTH_LOGOUT', { plane: 'platform', ...(userId ? { userId } : {}) })

    const owner = { userId, tenantId: undefined, familyId }
    const ended = { ...owner, sessionHash: tokenHash }
    const notice = logoutNotice(this.hooks, this.logger, ended, 'platform', this.events)
    const writes = {
      access: this.blacklistWrites(accessToken, { familyId, ended: notice.signInEnded, unread }),
      ...this.recordWrites(userId, tokenHash, notice)
    }

    // A refused write is not a completed logout: what its retry reads is kept.
    const markerTtl = logoutPendingTtlSeconds(this.options.jwt.accessExpiresIn)
    const marker = { key: markerKey, owner, ttlSeconds: markerTtl }
    const keep = fromSession ? { ...marker, redis: this.redis, logger: this.logger } : undefined
    const failures = await pinned(settleLogoutWrites(writes, keep))

    const announced = await pinned(
      closeLogout(notice, [...failures, ...unread], userId !== '', () =>
        settlePendingLogout(this.redis, markerKey, fromSession, owner, markerTtl, this.logger)
      )
    )
    if (announced) {
      const noted = notice.completed()
      this.emitPlatformLogout(userId)
      await pinned(noted)
    } else {
      await pinned(notice.settled())
    }

    return userId
  }

  /**
   * The writes of this logout that delete its records. An index member or detail is pruned only once
   * its credential is gone: the revoke-all sweep ends only what the index names.
   */
  private recordWrites(
    userId: string,
    tokenHash: string,
    notice: LogoutNotice
  ): Omit<LogoutWrites, 'access'> {
    const index = userId ? sessionIndexKey('platform', userId, this.options.hmacKey, undefined) : ''
    const prune = (member: string): Array<() => Promise<unknown>> =>
      index === '' ? [] : [(): Promise<unknown> => this.redis.srem(index, member)]
    return {
      session: [
        settleAfter(
          (): Promise<unknown> => notice.after(this.redis.del('prt:' + tokenHash)),
          [...prune('prt:' + tokenHash), (): Promise<unknown> => this.redis.del('psd:' + tokenHash)]
        )
      ],
      rest: [
        settleAfter(
          (): Promise<unknown> => this.redis.del('prp:' + tokenHash),
          prune('prp:' + tokenHash)
        )
      ]
    }
  }

  /**
   * The writes of this logout that end access tokens, from {@link logoutAccessWrites}.
   *
   * @param accessToken - Raw platform access token; absent, malformed or expired adds no
   *   blacklist entry.
   * @param ended - The family id the session record names, and who is told what ended.
   * @returns The writes to hand to `settleWrites`.
   */
  private blacklistWrites(
    accessToken: string,
    ended: Pick<EndedSessionAccess, 'familyId' | 'ended' | 'unread'>
  ): (together: boolean) => Array<() => Promise<unknown>> {
    const session = { ...ended, accessExpiresIn: this.options.jwt.accessExpiresIn }
    return logoutAccessWrites.bind(null, this.redis, { plane: 'platform', ...session }, () =>
      this.tokenManager.verifyPlatformIgnoringExpiry(accessToken)
    )
  }

  /**
   * Announces a completed platform logout through `afterPlatformLogout`.
   *
   * Owns three concerns a reader of `logout` does not need: whether a hook is registered, the
   * fire-and-forget discipline, and the rejection log. It mirrors `TokenManagerService`'s
   * `endReusedFamily`, which treats its hook the same way.
   *
   * The event is its own hook rather than a share of `afterLogout`, because a consumer's dashboard
   * handler may resolve a tenant and a platform administrator has none. Fire-and-forget: a hook
   * that throws must not turn a completed logout into a failed one, so the rejection is logged
   * rather than propagated — and logged rather than swallowed, so a broken consumer hook stays
   * visible.
   *
   * @param userId - The administrator who signed out; empty when the record named no owner, in
   *   which case there is nobody to announce and nothing fires.
   */
  private emitPlatformLogout(userId: string): void {
    if (!this.hooks?.afterPlatformLogout || !userId) return
    const context: HookContext = { ...createEmptyHookContext(), plane: 'platform', userId }

    // `runDetached` makes the call inside its own `try`. `afterPlatformLogout` may be declared `void`, so a
    // consumer implementation is free to throw synchronously, and that must be logged, not escape into
    // `logout`, whose Redis writes have already completed: the caller would be told a finished logout
    // failed, and might retry it. Same shape and same remedy as `endReusedFamily`.
    const afterPlatformLogout = this.hooks.afterPlatformLogout.bind(this.hooks)
    runDetached(this.logger, () => afterPlatformLogout(userId, context), 'afterPlatformLogout')
  }

  // ---------------------------------------------------------------------------
  // Refresh
  // ---------------------------------------------------------------------------

  /**
   * Rotates a platform administrator's refresh token.
   *
   * Delegates to {@link TokenManagerService.reissuePlatformTokens}. Callers that
   * need the full admin record in the HTTP response must fetch it from the
   * repository using the returned `session.userId`.
   *
   * @param rawRefreshToken - The raw opaque platform refresh token from the client.
   * @param ip - Client IP address.
   * @param userAgent - User-Agent header value.
   * @returns New tokens and minimal session identity.
   * @throws {@link AuthException} with `REFRESH_TOKEN_INVALID` if the token is invalid or expired.
   */
  async refresh(
    rawRefreshToken: string,
    ip: string,
    userAgent: string
  ): Promise<RotatedTokenResult> {
    const result = await pinned(
      this.tokenManager.reissuePlatformTokens(rawRefreshToken, ip, userAgent)
    )

    // Re-read the administrator and re-apply the status gate — the backstop the dashboard
    // plane has carried since ASVS v5 §7.4.2 was applied to it, and which this plane went
    // without. Rotation works entirely from the stored `prt:` record, so nothing else on this
    // path ever looks at the account again: a SUSPENDED or BANNED operator kept renewing
    // access every fifteen minutes for the refresh token's whole lifetime, on the
    // highest-privilege identity in the system, and the kill switch was advisory exactly
    // where it mattered most.
    const admin = await pinned(this.platformUserRepo.findById(result.session.userId))
    if (!admin) {
      // The account was deleted while the session outlived it. Clear what is left rather than
      // leaving the freshly rotated records to be rotated again.
      await pinned(this.endUnavailable(result.session.userId, { ip, userAgent }))
      throw new AuthException(AUTH_ERROR_CODES.REFRESH_TOKEN_INVALID)
    }

    try {
      assertNotBlocked(admin.status, this.options.blockedStatuses)
    } catch (err: unknown) {
      // Compensated, not merely refused: the rotation above already minted a live pair, and
      // leaving it would hand back exactly the access this gate exists to end.
      await pinned(this.endUnavailable(admin.id, { ip, userAgent }))
      throw err
    }

    // Re-stamp the access token from the administrator that was just re-read — the same fix
    // the dashboard plane carries, on the plane where the authority is worth more. Rotation
    // builds its claims from the `prt:` record written at login, so a demotion from
    // `super_admin` to `support` had no effect on a live console session: it kept minting
    // tokens with the old role for the refresh token's whole lifetime, and every role check
    // reads that claim. `mfaEnabled` is re-stamped for the same reason it is on the dashboard
    // plane — it gates whether a second factor is demanded at all.
    //
    // The account was already read a few lines above for the status gate; the authority was
    // sitting there, unused. Only re-signed when a claim actually differs.
    const rotated = this.tokenManager.verifyPlatformIgnoringExpiry(result.accessToken)
    if (rotated.role !== admin.role || rotated.mfaEnabled !== admin.mfaEnabled) {
      const { role, mfaEnabled } = admin
      const signed = this.tokenManager.reissuePlatformAccessWithAuthority(rotated, role, mfaEnabled)
      const accessToken = await pinned(signed)
      return checked({ ...result, session: { ...result.session, role }, accessToken })
    }

    return checked(result)
  }

  // ---------------------------------------------------------------------------
  // GetMe
  // ---------------------------------------------------------------------------

  /**
   * Retrieves the full safe platform admin record for the currently authenticated admin.
   *
   * @param userId - Subject claim from the verified platform JWT.
   * @returns Safe admin object (credential fields excluded).
   * @throws {@link AuthException} with `TOKEN_INVALID` if the admin no longer exists.
   */
  async getMe(userId: string): Promise<SafeAuthPlatformUser> {
    const admin = await pinned(this.platformUserRepo.findById(userId))
    if (!admin) {
      throw new AuthException(AUTH_ERROR_CODES.TOKEN_INVALID)
    }

    const {
      passwordHash: _passwordHash,
      mfaSecret: _mfaSecret,
      mfaRecoveryCodes: _mfaRecoveryCodes,
      ...safeAdmin
    } = admin

    return checked(safeAdmin)
  }

  /**
   * The answer of `GET platform/me`: the safe record plus whether the administrator must enrol in
   * MFA first, read from the current `platform.mfa` and the stored account on every call.
   *
   * @param userId - Subject claim from the verified platform JWT.
   * @returns The safe record with `mfaEnrollmentRequired`.
   * @throws {@link AuthException} with `TOKEN_INVALID` if the admin no longer exists.
   */
  async getMeStatus(userId: string): Promise<PlatformMeResult> {
    const admin = await this.getMe(userId)
    return checked({
      ...admin,
      mfaEnrollmentRequired: isMfaEnrollmentRequired(this.options.platform.mfa, admin.mfaEnabled)
    })
  }

  // ---------------------------------------------------------------------------
  // Session revocation
  // ---------------------------------------------------------------------------

  /**
   * Derives the brute-force identifier for a platform login: `hmac('platform:{email}')`.
   *
   * HMAC rather than a bare digest keeps PII out of the Redis key and blocks dictionary
   * reversal, and the derived `hmacKey` keeps the identifier domain independent of the
   * JWT-signing secret. The `platform:` namespace is what keeps this counter disjoint from
   * the dashboard's: without it, a tenant whose id is literally `platform` produced a
   * byte-identical identifier, so unauthenticated dashboard logins against an operator's
   * address could lock that operator out of the console — and a successful one cleared the
   * lockout mid-attack.
   *
   * Single source on purpose: every platform site that touches the counter derives it here,
   * so no two of them can drift apart. The preimage is pinned by
   * `conformance/wire-contract.json` and shared byte-for-byte with rust-auth.
   *
   * @param email - The canonicalized address.
   * @returns Hex HMAC-SHA-256 identifier.
   */
  private lockoutIdentifier(email: string): string {
    return hmacSha256(`platform:${email}`, this.options.hmacKey)
  }
  /**
   * Revokes all active platform sessions for the given admin.
   *
   * Delegates to {@link AuthRedisService.revokeSessionsAndBumpEpoch} which uses an atomic
   * Lua script to read the platform index SET, delete all session and grace-pointer
   * keys, and remove the SET itself in a single Redis round-trip. This prevents the
   * TOCTOU race that would arise from a non-atomic SMEMBERS + loop + DEL approach.
   *
   * The token epoch is then advanced, so outstanding platform **access** tokens die with
   * the refresh sessions rather than working on to expiry — "log out everywhere" that
   * leaves every access token alive is not what those words promise. The epoch is bumped
   * after the sweep, and also when the sweep fails; the call then still errors.
   *
   * @param userId - The platform admin's internal ID.
   */

  async revokeAllPlatformSessions(userId: string): Promise<void> {
    await pinned(this.endSessions(userId, 'all_sessions_revoked'))
  }

  /**
   * Ends the platform admin's outstanding access tokens and keeps the refresh sessions.
   *
   * Only the token epoch advances, so a token stamped before the call is refused at once. The admin's
   * sessions stay, and the next refresh stamps whatever role the row holds then; a role change calls this
   * so the old role stops working without signing the admin out.
   *
   * @param userId - The platform admin's internal ID.
   */
  async invalidatePlatformAccessTokens(userId: string): Promise<void> {
    // The platform plane carries no tenant, as `endSessions` says.
    await pinned(this.redis.bumpUserTokenEpoch(userId, undefined, 'platform'))
  }

  /**
   * Ends every platform session of the admin but the one whose refresh family is `sid`, and advances
   * the token epoch.
   *
   * The session is found by its family id, which is what the access token's `sid` claim carries:
   * a scan reads the index once, then one record per live session until the one that names this
   * admin and this family is found, and that one is spared; a lookup makes at most three scans. The
   * removal itself is one script that re-reads the
   * index, so a session written between the lookup and the script is ended too. A rotation is atomic
   * (the old record goes and the successor joins the index in one script), so a spared session that
   * rotates during the lookup or before the removal is found again by the next lookup, a bounded
   * number of times. An absent or malformed `sid`, or one no live session of the admin carries after
   * the last lookup, ends every session, the caller's included: sparing nothing is safer than
   * sparing a session this method could not identify.
   *
   * The epoch is per admin, so the caller's current access token ends as well. The caller's refresh
   * session stays, so the next refresh continues; a client that does not refresh sees one 401.
   *
   * If the index or a record cannot be read, every session is still ended before the original error
   * is raised.
   *
   * @param userId - The platform admin's internal ID.
   * @param sid - The family id of the session to keep, from the caller's verified access token.
   */
  async revokeOtherPlatformSessions(userId: string, sid: string | undefined): Promise<void> {
    const reason = 'other_sessions_revoked'
    const family = sessionId(sid)
    for (let attempt = 0; family !== undefined && attempt < KEPT_SESSION_ATTEMPTS; attempt += 1) {
      const kept = await pinned(this.liveSessionOf(userId, family, reason))
      if (kept === undefined) continue
      const done = await pinned(revokeSparingOne(this.redis, userId, undefined, kept, 'platform'))
      if (done !== null) {
        const event: SessionsRevokedEvent = {
          userId,
          plane: 'platform',
          reason,
          sessionIds: done.revoked
        }
        announceSessionsRevoked(this.hooks, this.logger, event)
        raiseRefusal(await pinned(recordSessionsRevoked(this.events, event)))
        return
      }
    }
    await pinned(this.endSessions(userId, reason))
  }

  /**
   * The hash of the admin's live refresh session of family `family`, or `undefined` when none holds it.
   *
   * A read the store refuses ends every session of the admin first, then raises the refusal.
   */
  private async liveSessionOf(
    userId: string,
    family: string,
    reason: SessionRevocationReason
  ): Promise<string | undefined> {
    try {
      const index = sessionIndexKey('platform', userId, this.options.hmacKey, undefined)
      const members = (await pinned(this.redis.smembers(index))).filter((m) => m.startsWith('prt:'))
      for (const member of members) {
        const owner = await pinned(this.redis.readSessionOwner(member))
        if (owner.userId === userId && owner.familyId === family) return member.slice('prt:'.length)
      }
      return undefined
    } catch (refused: unknown) {
      await pinned(settleWrites([(): Promise<unknown> => this.endSessions(userId, reason)]))
      throw refused
    }
  }

  /** Ends the sessions of an account a refresh found unusable, raising the store's refusal of the row. */
  private async endUnavailable(userId: string, client: AccountEventClient): Promise<void> {
    await pinned(this.endSessions(userId, 'account_unavailable', client))
  }

  /**
   * {@link revokeAllPlatformSessions}, with the reason the host is told. The row is stored once the
   * sessions are gone, and the event store's refusal of it is raised.
   */
  private async endSessions(
    userId: string,
    reason: SessionRevocationReason,
    client?: AccountEventClient
  ): Promise<void> {
    // The platform plane carries no tenant: its admins are cross-tenant by definition, which
    // is the same asymmetry `userSubject` encodes for every other user-derived key.
    const row = await pinned(
      revokeEverySession(
        this.redis,
        this.hooks,
        this.logger,
        { userId, plane: 'platform', reason },
        this.events,
        client
      )
    )
    await pinned(row())
  }
}
