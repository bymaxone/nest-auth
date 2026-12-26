import { Inject, Injectable, Logger, Optional } from '@nestjs/common'

import { BYMAX_AUTH_OPTIONS } from '../bymax-auth.constants'
import type { ResolvedOptions } from '../config/resolved-options'
import { AUTH_ERROR_CODES } from '../errors/auth-error-codes'
import { AuthException } from '../errors/auth-exception'
import { AuthMetricsTally } from '../observability/auth-metrics-tally'
import { logEvent } from '../observability/log-event'
import { AuthRedisService } from '../redis/auth-redis.service'
import { integerReply } from '../redis/integer-reply'
import { settleLockout } from '../redis/settle-lockout.script'
import { checked, pinned, PinnedAll } from '../utils/settle'

/**
 * Redis key prefix for brute-force lockout counters.
 *
 * Full key pattern: `{namespace}:lf:{identifier}`
 * Example: `auth:lf:a3f2b8c1` (hashed identifier)
 */
const LOCKOUT_PREFIX = 'lf:'

/**
 * Maximum allowed byte length of an identifier passed to brute-force methods.
 * Prevents oversized Redis keys. SHA-256 hex strings are always 64 chars.
 */
const MAX_IDENTIFIER_LENGTH = 512

/** What one failed attempt did to the counter; see {@link BruteForceService.settleFailure}. */
export interface FailureSettlement {
  /** `true` for the one failure that brought the counter to the threshold. */
  readonly crossed: boolean
  /** `true` when the counter was already at the threshold, so this attempt is answered as locked. */
  readonly locked: boolean
}

/** What a correct answer found; see {@link BruteForceService.settleSuccess}. */
export interface SuccessSettlement {
  /** `true` when the counter was at the threshold, so the answer is refused as locked and nothing changed. */
  readonly locked: boolean
}

/**
 * Guards authentication endpoints against brute-force attacks by tracking
 * failed attempt counts in Redis.
 *
 * @remarks
 * Each failed authentication attempt for an `identifier` (typically a hashed
 * email address or IP address) increments a Redis counter under `lf:{identifier}`.
 * When the counter reaches `maxAttempts` the identifier is considered locked out.
 * The counter expires after `windowSeconds` from the **first** failed attempt,
 * implementing a fixed-window lockout.
 *
 * **Identifier choice:** Always pass a hashed identifier — e.g.
 * `hmacSha256(email, serverSecret)` or `sha256(ip)`. Both utilities are exported
 * from `@bymax-one/nest-auth`. Never pass raw email addresses or IP strings because:
 * 1. Redis keys are plaintext — raw PII should not appear there.
 * 2. Colons (`:`) in identifiers would corrupt the namespaced key structure.
 *
 * **Lockout check order:** Call `isLockedOut` before `recordFailure` to prevent an extra
 * increment on an already-locked account. That pair alone does not hold when attempts run in
 * parallel: each one can pass the check before any of them has counted. Where the answer is
 * decided between the check and the count, settle it with `settleFailure` and `settleSuccess`,
 * which decide on what the counter holds when the answer is known.
 *
 * @layer Service
 */
@PinnedAll()
@Injectable()
export class BruteForceService {
  private readonly logger = new Logger(BruteForceService.name)
  private readonly maxAttempts: number
  private readonly windowSeconds: number

  constructor(
    @Inject(AuthRedisService) private readonly redis: AuthRedisService,
    @Inject(BYMAX_AUTH_OPTIONS) options: ResolvedOptions,
    @Optional() @Inject(AuthMetricsTally) private readonly tally?: AuthMetricsTally
  ) {
    this.maxAttempts = options.bruteForce.maxAttempts
    this.windowSeconds = options.bruteForce.windowSeconds
  }

  /**
   * Returns `true` when the identifier has reached or exceeded the failure threshold.
   *
   * This is a read, and parallel attempts can all read `false` before the first has counted; it is
   * the cheap early answer, not the bound. See {@link settleFailure}.
   *
   * @param identifier - The value to check. Must not contain `:` or newline characters
   *   and must be at most 512 bytes. Use a hashed value for PII inputs.
   * @returns `true` if the identifier is locked out, `false` otherwise.
   * @throws {@link AuthException} `auth.internal` when the stored counter is no integer.
   */
  async isLockedOut(identifier: string): Promise<boolean> {
    this.validateIdentifier(identifier)
    const raw = await pinned(this.redis.get(`${LOCKOUT_PREFIX}${identifier}`))
    return raw !== null && integerReply(raw) >= this.maxAttempts
  }

  /**
   * Records a single failed authentication attempt for the identifier.
   *
   * Uses an atomic Lua script that increments the counter and sets a fixed TTL
   * only on the first increment. Subsequent failures do not extend the window,
   * preventing an attacker from perpetually deferring the lockout expiry.
   *
   * Paired with `isLockedOut` this does not bound parallel attempts: they can all pass the check
   * before the first has counted. Use {@link settleFailure} where the verdict is computed between
   * the check and the count.
   *
   * @param identifier - The value to penalize. Must not contain `:` or newline
   *   characters and must be at most 512 bytes. Use a hashed value for PII inputs.
   * @returns `true` for the one failure that reaches the threshold, `false` for every other.
   */
  async recordFailure(identifier: string): Promise<boolean> {
    return (await pinned(this.settleFailure(identifier))).crossed
  }

  /**
   * Counts a failed attempt and reports whether the attempt was over the limit.
   *
   * The count and the verdict are one step: of any number of simultaneous attempts, only those
   * that bring the counter to `maxAttempts` or below are answered as ordinary failures; each later
   * one finds `locked: true` and is to be answered as the lockout is, whatever the answer was.
   *
   * @param identifier - The value to penalize; the same rules as {@link recordFailure}.
   * @returns `crossed` for the one failure that reaches the threshold, and `locked` for each that
   *   finds the counter already past it.
   */
  async settleFailure(identifier: string): Promise<FailureSettlement> {
    this.validateIdentifier(identifier)
    const count = await pinned(
      this.redis.incrWithFixedTtl(`${LOCKOUT_PREFIX}${identifier}`, this.windowSeconds)
    )
    // Counted at the failure that reaches the threshold, so one lockout is one count however many
    // attempts follow it.
    const crossed = count === this.maxAttempts
    if (crossed) this.tally?.lockout()
    return checked({ crossed, locked: count > this.maxAttempts })
  }

  /**
   * Settles a correct answer against the counter: refused when the counter is at the threshold,
   * accepted otherwise.
   *
   * A refused answer changes nothing, so a correct guess made after the limit is answered exactly
   * as a wrong one is. An accepted answer deletes the counter when `reset` is set; a flow that
   * resets later, after further checks, leaves it and calls {@link resetFailures} itself.
   *
   * @param identifier - The value to settle; the same rules as {@link recordFailure}.
   * @param options - `reset`: delete the counter when the answer is accepted.
   * @returns `locked` when the counter was at the threshold.
   * @throws {@link AuthException} `auth.internal` when the stored counter is no integer.
   */
  async settleSuccess(
    identifier: string,
    options: { readonly reset: boolean }
  ): Promise<SuccessSettlement> {
    this.validateIdentifier(identifier)
    const locked = await pinned(
      settleLockout(this.redis, `${LOCKOUT_PREFIX}${identifier}`, this.maxAttempts, options.reset)
    )
    return checked({ locked })
  }

  /**
   * Clears all recorded failures for the identifier.
   *
   * Called after a successful authentication to prevent a legitimately
   * authenticated user from becoming locked out by previous failures.
   *
   * @param identifier - The value to reset. Must not contain `:` or newline characters.
   */
  async resetFailures(identifier: string): Promise<void> {
    this.validateIdentifier(identifier)
    await pinned(this.redis.del(`${LOCKOUT_PREFIX}${identifier}`))
  }

  /**
   * Returns the remaining lockout duration in seconds.
   *
   * @param identifier - The value to query. Must not contain `:` or newline characters.
   * @returns Seconds until the lockout expires, or `0` if not locked out or
   *   the key has no TTL set.
   */
  async getRemainingLockoutSeconds(identifier: string): Promise<number> {
    this.validateIdentifier(identifier)
    const ttl = await pinned(this.redis.ttl(`${LOCKOUT_PREFIX}${identifier}`))
    // Redis answers -1 for a key with no expiry and -2 for a missing one. Neither is a lockout window to report; whether the
    // account is locked is `isLockedOut`'s question, answered from the counter.
    return Math.max(ttl, 0)
  }

  /**
   * Validates an identifier before it is used as a Redis key suffix.
   *
   * Throws {@link AuthException} with `FORBIDDEN` so the error is caught by the
   * NestJS exception filter and does not leak internal implementation details
   * (key structure, service name) to HTTP responses. The root cause is logged
   * at error level for developer diagnosis.
   *
   * @throws {@link AuthException} with `FORBIDDEN` if the identifier contains
   *   `:`, `\n`, or `\r` characters, or exceeds the maximum allowed byte length.
   */
  private validateIdentifier(identifier: string): void {
    if (identifier.includes(':') || identifier.includes('\n') || identifier.includes('\r')) {
      logEvent(this.logger, 'AUTH_IDENTIFIER_REFUSED', { reason: 'forbidden_characters' })
      throw new AuthException(AUTH_ERROR_CODES.FORBIDDEN)
    }
    if (Buffer.byteLength(identifier, 'utf8') > MAX_IDENTIFIER_LENGTH) {
      logEvent(this.logger, 'AUTH_IDENTIFIER_REFUSED', { reason: 'too_long' })
      throw new AuthException(AUTH_ERROR_CODES.FORBIDDEN)
    }
  }
}
