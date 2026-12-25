/**
 * @fileoverview Account lifecycle gate shared by the status guard and the token verifier.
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
import { PENDING_DELETION_STATUS_MARKER } from '../constants/pending-deletion'
import { userSubject } from '../constants/user-subject'
import { hmacSha256 } from '../crypto/secure-token'
import { AUTH_ERROR_CODES } from '../errors/auth-error-codes'
import { AuthException } from '../errors/auth-exception'
import type { IPlatformUserRepository } from '../interfaces/platform-user-repository.interface'
import type { IUserRepository } from '../interfaces/user-repository.interface'
import { logStore } from '../observability/log-event'
import { AuthRedisService } from '../redis/auth-redis.service'
import {
  assertAccountUsable,
  assertNotBlocked,
  effectiveAccountState
} from '../utils/assert-not-blocked'
import { checked, pinned, PinnedAll } from '../utils/settle'

/**
 * The two cache keys naming one dashboard account.
 *
 * The single statement of this format, and deliberately **not** exported. Anything that needs one
 * of these entries gone — library code included — goes through
 * {@link AccountStatusService.invalidate} rather than naming the key itself. A second statement of
 * a key format drifts out of agreement silently: the delete stops matching, nothing raises, and
 * the entry simply survives to its TTL.
 *
 * Both keys are the HMAC of the tenant-scoped {@link userSubject}, like every other key that names
 * an account. The tenant is part of the subject because a repository id is unique only WITHIN a
 * tenant, so a key built from a bare id could answer for a colliding id elsewhere; the HMAC is
 * there because the keyspace is shared and readable, and an account identifier written into a key
 * in the clear is disclosed to anyone with access to the store. The cache is dashboard-only: the
 * platform status check is uncached, so there is no platform subject to derive.
 *
 * @param ref - The account to name. The tenant is required and non-empty; an empty one derives a
 *   subject no read ever wrote.
 * @param hmacKey - The library's identifier-HMAC key.
 * @returns The status key and the email-verified key for that account.
 */
function cacheKeysFor(
  ref: { readonly userId: string; readonly tenantId: string },
  hmacKey: string
): {
  readonly statusKey: string
  readonly verifiedKey: string
} {
  const digest = hmacSha256(userSubject('dashboard', ref.userId, ref.tenantId), hmacKey)
  return { statusKey: `us:${digest}`, verifiedKey: `uev:${digest}` }
}

/**
 * Resolves an account's current lifecycle state and refuses the ones a deployment blocks.
 *
 * The answer a token carries is a snapshot taken at issuance: `DashboardJwtPayload.status` says
 * what the account was when it signed in, not what it is now. Anything that outlives a single
 * request — an access token's whole lifetime, a stream held open for hours — therefore has to ask
 * again, which is what this service exists to do.
 *
 * It reads through a Redis cache (`us:` for the status and `uev:` for the verified flag, each keyed by the account)
 * rather than the repository, so asking on every request or on every reconnect costs one `get`
 * rather than a database round trip. A miss resolves both facts from a single tenant-scoped read
 * and writes both back for `userStatusCacheTtlSeconds`.
 *
 * Both {@link UserStatusGuard} and {@link AuthTokenVerifierService} delegate here rather than
 * carrying a copy: the cache key shape, the miss path and the order of the two refusals are one
 * rule, and a second implementation of it is how the two drift apart.
 *
 * @layer Service
 */
@PinnedAll()
@Injectable()
export class AccountStatusService {
  private readonly logger = new Logger(AccountStatusService.name)

  /**
   * @param redis - The auth module's Redis service, holding the status and verified caches.
   * @param userRepo - The consumer's dashboard user repository, read on a cache miss.
   * @param options - Resolved module options, for the cache TTL and the blocked-status set.
   * @param platformUserRepo - The consumer's platform administrator repository. Absent unless
   *   `controllers.platform` is on, which is also the only configuration that can mint a
   *   platform token — so its absence is never a gap, and is refused rather than skipped.
   */
  constructor(
    @Inject(AuthRedisService) private readonly redis: AuthRedisService,
    @Inject(GUARDED_USER_REPOSITORY) private readonly userRepo: IUserRepository,
    @Inject(BYMAX_AUTH_OPTIONS) private readonly options: ResolvedOptions,
    @Optional()
    @Inject(GUARDED_PLATFORM_USER_REPOSITORY)
    private readonly platformUserRepo?: IPlatformUserRepository
  ) {}

  /**
   * Drops the cached status and email-verified flag for one account, so the next check re-reads
   * them from the repository.
   *
   * **Call this whenever you change an account's status outside this library.** A host suspending
   * a user through its own admin surface leaves this cache holding `active` until it expires, and
   * the suspended user keeps reaching protected routes for up to `userStatusCacheTtlSeconds`. This
   * is the supported way to close that window; reaching into the key prefix is not, because the
   * format is this library's to change and a delete that stops matching fails silently.
   *
   * Both keys go, not only the one a given caller cares about. They are written together and
   * dropping the other costs one repository read on the next request — a smaller price than an API
   * where the caller has to know which of two entries their change invalidated.
   *
   * Idempotent: deleting an absent key is not an error, so a caller need not know whether the
   * account was ever cached.
   *
   * **What it does not guarantee.** A request already in flight can repopulate the entry. The read
   * path fills the cache in two steps — resolve from the repository, then write — so a request
   * that resolved `active` just before your update lands will write `active` afterwards, with a
   * full TTL, however promptly you call this. The window is one repository read wide, not one TTL,
   * which is the whole improvement over letting the entry expire; it is not zero. **Order your own
   * writes accordingly: persist the status change first, then invalidate** — that way any request
   * whose repository read starts after your write already sees the new value, and only the
   * genuinely concurrent ones can lose the race.
   *
   * Closing it entirely needs the fill to be conditional on nothing having invalidated in between —
   * a per-account generation the write compares against — which is a mechanism this service does
   * not have. Tracked rather than implied.
   *
   * @param ref - The account whose cached facts are now stale. Both fields must be non-empty.
   * @throws {TypeError} When either id is empty or blank. Refused rather than attempted: an empty
   *   tenant derives a subject no read ever wrote, so the delete would
   *   remove nothing and resolve normally — the caller's admin surface reports the suspension
   *   applied while the cached `active` survives its full TTL. That is the exact silent failure
   *   this method exists to eliminate, and an unset resolver value or a `undefined` coerced by a
   *   JavaScript host is how it arrives. A caller error, so not an `AuthException`.
   */
  async invalidate(ref: { readonly userId: string; readonly tenantId: string }): Promise<void> {
    if (ref.userId.trim() === '' || ref.tenantId.trim() === '') {
      throw new TypeError('invalidate: userId and tenantId must both be non-empty')
    }

    const { statusKey, verifiedKey } = cacheKeysFor(ref, this.options.hmacKey)
    // The verified flag goes FIRST. If the second delete fails — a blip, a failover — the caller
    // sees the rejection either way, but the entry left behind should be the one whose staleness
    // merely costs a repository read. A stale `uev` of `0` locks a just-verified account out of
    // every protected route until it expires, and `verifyEmail` reaches here after the OTP is
    // spent and the flag is committed, so there is nothing for the user to retry.
    await pinned(this.redis.del(verifiedKey))
    await pinned(this.redis.del(statusKey))
  }

  /**
   * Kills the access tokens already issued for one dashboard account and leaves its refresh sessions alone.
   *
   * For a change a token carries, such as the role: the old token answers 401, and the next refresh
   * issues one stamped with the account's current values. Revoking the sessions ends those too.
   *
   * @param ref - The account whose tokens are now stale.
   * @throws {@link AuthException} `VALIDATION` when the tenant is blank.
   */
  async invalidateAccessTokens({
    userId,
    tenantId
  }: {
    readonly userId: string
    readonly tenantId: string
  }): Promise<void> {
    if (tenantId === '') {
      throw new AuthException(AUTH_ERROR_CODES.VALIDATION, [
        { field: 'tenantId', message: "tenantId is required to invalidate a user's tokens" }
      ])
    }
    await pinned(this.redis.bumpUserTokenEpoch(userId, tenantId, 'dashboard'))
  }

  /**
   * Refuses a dashboard account that is blocked, deleted, or unverified where verification gates
   * API access.
   *
   * @param ref - The account to resolve. The tenant is required, not optional: a repository id is
   *   unique only WITHIN a tenant, so a status cached or read under a bare id could answer for a
   *   colliding id in another tenant.
   * @throws {@link AuthException} with `TOKEN_INVALID` when no such account exists, the matching
   *   `ACCOUNT_*` code when the status is blocked, or `EMAIL_NOT_VERIFIED` when verification is
   *   required and the address is not verified.
   */
  async assertDashboardAccountUsable(ref: {
    readonly userId: string
    readonly tenantId: string
  }): Promise<void> {
    const { userId, tenantId } = ref
    const { statusKey, verifiedKey } = cacheKeysFor(ref, this.options.hmacKey)
    const cacheTtl = this.options.userStatusCacheTtlSeconds
    const requireVerified = this.options.emailVerification.required

    let status = await pinned(this.redis.get(statusKey))
    // Only consulted when verification is enforced; left null otherwise so the cost is a single
    // `get` for the common case.
    let verified = requireVerified ? await pinned(this.redis.get(verifiedKey)) : null

    if (status === null || (requireVerified && verified === null)) {
      // A miss on either fact resolves both from one repository read, scoped to the tenant.
      const userRecord = await pinned(this.userRepo.findById({ id: userId, tenantId }))
      if (!userRecord) {
        // The account is gone; the token outlived it.
        throw new AuthException(AUTH_ERROR_CODES.TOKEN_INVALID)
      }
      // The cache holds the effective state: a host block under its own status, else the marker
      // for a scheduled deletion, else the status.
      const state = effectiveAccountState(userRecord, this.options.blockedStatuses)
      status =
        state.kind === 'pending_deletion' ? PENDING_DELETION_STATUS_MARKER : userRecord.status
      await pinned(this.fillCache(statusKey, status, cacheTtl))
      if (requireVerified) {
        verified = userRecord.emailVerified ? '1' : '0'
        await pinned(this.fillCache(verifiedKey, verified, cacheTtl))
      }
    }

    // Passed as stored, not normalized here: `assertNotBlocked` canonicalizes both sides itself,
    // so folding the case first does the same work twice and puts the case rule in two places.
    // The cached marker carries no due date: the row is not in hand on this path.
    if (status === PENDING_DELETION_STATUS_MARKER) {
      throw new AuthException(AUTH_ERROR_CODES.ACCOUNT_PENDING_DELETION)
    }
    assertNotBlocked(status, this.options.blockedStatuses)

    // Email verification is a gate on API access, not only on `login`. Registration mints a
    // session before the address is verified; without this check that session reaches every
    // protected surface while `emailVerified` is still false. A blocked status is refused first,
    // so a banned account is told it is banned rather than that it must verify.
    if (requireVerified && verified === '0') {
      throw new AuthException(AUTH_ERROR_CODES.EMAIL_NOT_VERIFIED)
    }
  }

  /**
   * Stores one cached fact, best effort.
   *
   * The repository has already answered when this runs, so the decision does not depend on the
   * write: a store that cannot take it must not turn that decision into an error, and above all
   * must not answer a blocked account with an outage a client retries. A failed write is logged
   * without the store's text and the next request reads the repository again.
   *
   * @param key - The cache key.
   * @param value - The fact just read from the repository.
   * @param ttl - The cache lifetime in seconds.
   */
  private async fillCache(key: string, value: string, ttl: number): Promise<void> {
    try {
      await pinned(this.redis.set(key, value, ttl))
    } catch (err: unknown) {
      logStore(this.logger, 'AUTH_STORE_DEGRADED', 'account_status_cache_write', err)
    }
  }

  /**
   * The same decision as {@link assertDashboardAccountUsable}, read from the repository now.
   *
   * Neither reads nor writes the status cache, so the answer is as current as the repository:
   * for a caller whose contract is "authorized at this moment", such as a queued job that may run
   * long after the request that enqueued it, and for which a ban inside the cache window is exactly
   * the case that must not slip through. It costs one repository read per call.
   *
   * @param ref - The account and its tenant.
   * @throws {AuthException} `TOKEN_INVALID` for an account that no longer exists, the blocked
   *   status's own code, or `EMAIL_NOT_VERIFIED` when verification is required and missing.
   */
  async assertDashboardAccountUsableNow(ref: {
    readonly userId: string
    readonly tenantId: string
  }): Promise<void> {
    const user = await pinned(this.userRepo.findById({ id: ref.userId, tenantId: ref.tenantId }))
    if (!user) throw new AuthException(AUTH_ERROR_CODES.TOKEN_INVALID)
    assertAccountUsable(user, this.options.blockedStatuses)
    if (this.options.emailVerification.required && !user.emailVerified) {
      throw new AuthException(AUTH_ERROR_CODES.EMAIL_NOT_VERIFIED)
    }
  }

  /**
   * Refuses a platform administrator whose account is blocked or gone.
   *
   * Uncached, unlike the dashboard side. The platform repository exposes `findById(id)` with no
   * tenant to scope a cache key by, and the population is small enough that a read per call is
   * cheaper than a keyspace whose entries no flow invalidates.
   *
   * There is no email-verification arm: `emailVerification.required` gates tenant registration,
   * and a platform administrator is provisioned rather than self-registered.
   *
   * @param userId - The administrator's identifier, the token's `sub`.
   * @returns The administrator's current role and status, for a caller that records them.
   * @throws {@link AuthException} with `TOKEN_INVALID` when no platform repository is registered
   *   or no such administrator exists, or the matching `ACCOUNT_*` code when the status is
   *   blocked.
   */
  async assertPlatformAccountUsable(userId: string): Promise<{ role: string; status: string }> {
    // Refused rather than skipped. A deployment without `controllers.platform` registers no
    // repository AND mints no platform token, so this branch answers a token that cannot have
    // been issued here — which is exactly the case that must not be waved through. Skipping the
    // check because the collaborator is missing is how a gate fails open.
    if (!this.platformUserRepo) {
      throw new AuthException(AUTH_ERROR_CODES.TOKEN_INVALID)
    }

    const admin = await pinned(this.platformUserRepo.findById(userId))
    if (!admin) {
      throw new AuthException(AUTH_ERROR_CODES.TOKEN_INVALID)
    }

    assertNotBlocked(admin.status, this.options.blockedStatuses)
    return checked({ role: admin.role, status: admin.status })
  }
}
