import { Inject, Injectable, type LoggerService } from '@nestjs/common'

import { BYMAX_AUTH_OPTIONS } from '../bymax-auth.constants'
import type { ResolvedOptions } from '../config/resolved-options'
import { randomInt } from '../crypto/captured-crypto'
import { hmacSha256, timingSafeCompare } from '../crypto/secure-token'
import { AUTH_ERROR_CODES } from '../errors/auth-error-codes'
import { AuthException } from '../errors/auth-exception'
import { logEvent, logStore } from '../observability/log-event'
import { AuthRedisService } from '../redis/auth-redis.service'
import { describeChannelStatus } from '../utils/describe-error'
import { pinned, PinnedAll } from '../utils/settle'
import { sleep } from '../utils/sleep'

/**
 * Gives the cooldown back when the work of a resend request throws, which the caller then answers as an error; a failed
 * release is logged, never raised. Work that only answers that nothing was issued keeps the cooldown: that happens to a
 * registered address alone, so releasing it would tell a registered address from an unknown one. A send that fails after the response left does
 * not release it either: a delete by key from there could remove the cooldown of a later request.
 */
export async function releasingCooldownOnFailure(
  redis: Pick<AuthRedisService, 'del'>,
  logger: LoggerService,
  cooldownKey: string,
  work: () => Promise<unknown>
): Promise<void> {
  const release = async (): Promise<void> => {
    try {
      await pinned(redis.del(cooldownKey))
    } catch (err: unknown) {
      logStore(logger, 'AUTH_STORE_FAILED', 'resend_cooldown_release', err)
    }
  }
  try {
    await pinned(work())
  } catch (error: unknown) {
    await pinned(release())
    throw error
  }
}

/** Maximum allowed OTP verification attempts before the code is locked. */
const MAX_ATTEMPTS = 5

/** Minimum duration in milliseconds for all OTP verify paths (timing normalization). */
const MIN_VERIFY_MS = 100

/** Holds a verify path until the minimum duration has passed since it started. */
function padTo(start: number): Promise<void> {
  return sleep(Math.max(0, MIN_VERIFY_MS - (Date.now() - start)))
}

/** Runs the attempt-counting verify script against the stored fingerprint. */
function verifyScript(
  redis: Pick<AuthRedisService, 'eval'>,
  key: string,
  fingerprint: string
): Promise<unknown> {
  return redis.eval(OTP_VERIFY_LUA, [key], [fingerprint, String(MAX_ATTEMPTS)])
}

/**
 * OTP record stored in Redis as JSON.
 *
 * Storing `attempts` alongside the `code` in one HASH avoids a separate Redis key for the
 * attempt counter, and lets the verify script bump it in place.
 */

/**
 * Write an OTP record and its expiry as one step.
 *
 * `HSET` + a separate `EXPIRE` would leave a window in which a crash strands a record with no
 * TTL — and an OTP that never expires is an OTP an attacker can grind against forever.
 */
const OTP_STORE_LUA = `
redis.call('HSET', KEYS[1], 'code', ARGV[1], 'attempts', '0')
redis.call('EXPIRE', KEYS[1], ARGV[2])
`

/**
 * Attempt-bounded verify + consume, as one atomic step.
 *
 * Held **byte-identical** to rust-auth's `crates/bymax-auth-redis/src/lua/otp_verify.lua`:
 * the two libraries read the same `otp:` records out of the same Redis (the prefix is pinned
 * in the shared wire contract), so the ceiling has to mean the same thing on both sides.
 *
 * `KEYS[1]` is the record; `ARGV[1]` the submitted code; `ARGV[2]` the attempt ceiling.
 * Returns `{ tag, code }`:
 *
 * - `{ 'EXPIRED', '' }` — no record (TTL elapsed), or one with no `code` field.
 * - `{ 'MAX', '' }` — the ceiling was already reached, or the counter is unreadable; the record
 *   is consumed.
 * - `{ 'PRESENT', storedCode }` — under the ceiling. The record is consumed on a plain match
 *   and its counter bumped in place on a mismatch. The plain comparison inside the script
 *   only decides which of those happened; the caller re-compares in constant time.
 *
 * An absent `attempts` field counts as 0. A present one is read only when it spells a
 * non-negative integer of at most 18 digits with no sign, space or leading zero; any other
 * value counts as the ceiling. `tonumber` alone would let `nan` and negative values pass it.
 *
 * `HINCRBY` is what makes the whole decision atomic without decoding anything, and it leaves
 * the key's TTL untouched so a wrong guess cannot buy extra OTP lifetime. The `HDEL` before it
 * names a field that never exists: it is a write that takes no memory, and a server over its memory
 * limit refuses a script only at its first write that takes some, so with the `HDEL` first Redis
 * counts a wrong guess there. The counter used to
 * be computed here in JS from a value read a round-trip earlier and written back with SET, so
 * N concurrent wrong guesses all read `attempts: 0` and all wrote `attempts: 1` — the ceiling
 * could be exceeded arbitrarily by submitting in parallel.
 */
const OTP_VERIFY_LUA = `
local code = redis.call('HGET', KEYS[1], 'code')
if not code then
    return { 'EXPIRED', '' }
end
local raw = redis.call('HGET', KEYS[1], 'attempts')
local attempts = 0
if raw then
    if raw == '0' or (#raw <= 18 and string.match(raw, '^[1-9]%d*$')) then
        attempts = tonumber(raw)
    else
        attempts = tonumber(ARGV[2])
    end
end
if attempts >= tonumber(ARGV[2]) then
    redis.call('DEL', KEYS[1])
    return { 'MAX', '' }
end
if code == ARGV[1] then
    redis.call('DEL', KEYS[1])
else
    redis.call('HDEL', KEYS[1], '-')
    redis.call('HINCRBY', KEYS[1], 'attempts', 1)
end
return { 'PRESENT', code }
`

/**
 * Narrow the script's two-element reply to the stored fingerprint it may be compared against.
 *
 * Only a `PRESENT` reply whose second element is a string yields one. Every other reply — an
 * `EXPIRED` or `MAX` tag, an unknown tag, a short array, a non-string code, something that is not
 * an array — yields `undefined`, the one refusal they all share. The tag alone decides: a `MAX` or
 * `EXPIRED` reply is refused even if it carries a code. Telling the shapes apart would tell a
 * caller that *something* is stored under their identifier.
 *
 * A short array needs no arity check: its missing second element reads as `undefined`, which the
 * string check refuses. An empty stored string is not refused here because the comparison in
 * `verify` refuses it: the submitted side is always a 64-character HMAC digest, never empty.
 *
 * @param raw - Whatever `eval` returned.
 * @returns The stored fingerprint of a `PRESENT` record, or `undefined` for every other reply.
 */
function storedFingerprintOf(raw: unknown): string | undefined {
  if (!Array.isArray(raw)) return undefined
  const [tag, storedCode]: unknown[] = raw
  if (tag !== 'PRESENT' || typeof storedCode !== 'string') return undefined
  return storedCode
}

/**
 * The Redis key one OTP record lives under. `store`, `verify` and `invalidate` all build it here,
 * so a record can never be written under one spelling and read or dropped under another.
 */
function otpKey(purpose: string, identifier: string): string {
  return `otp:${purpose}:${identifier}`
}

/**
 * Manages one-time passwords for email verification and password reset flows.
 *
 * OTPs are generated with `crypto.randomInt` (cryptographically secure) and
 * stored in Redis with an expiry. Each verification atomically reads the stored
 * record and checks the attempt counter before comparing the code.
 *
 * @remarks
 * **Timing normalization** — all code paths inside {@link verify} wait at least
 * `MIN_VERIFY_MS` (100 ms) before returning, regardless of whether the OTP was
 * found, the code matched, or the attempt limit was reached. This prevents an
 * attacker from distinguishing "OTP not found" from "wrong code" by measuring
 * response time.
 *
 * **Constant-time comparison** — codes of different lengths are rejected
 * immediately (before `timingSafeEqual`) because Node.js throws a `RangeError`
 * when the buffer sizes differ. This short-circuit does NOT leak timing
 * information about the correct code length beyond what the OTP digit count
 * already implies.
 *
 * @layer Service
 */
@PinnedAll()
@Injectable()
export class OtpService {
  constructor(
    @Inject(AuthRedisService) private readonly redis: AuthRedisService,
    @Inject(BYMAX_AUTH_OPTIONS) private readonly options: ResolvedOptions
  ) {}

  /**
   * Keyed one-way transform of an OTP under which it is stored and compared.
   *
   * The record is never the code itself: a six-digit code is a keyspace of a million, which a
   * plain digest lets anyone who reads Redis reverse instantly, so the transform is HMAC-SHA256
   * under the library's server-only `hmacKey` — the same key that already conceals the identifier.
   * It is bound to the identifier so the same code under two accounts does not collapse to one
   * value. `store` and `verify` compute it the same way; the byte-identical verify script keeps
   * comparing two opaque strings, so the rust-auth side stays in step by transforming the code the
   * same way before it reads or writes the shared record.
   *
   * @param identifier - The user-scoped identifier the record is keyed by.
   * @param code - The plaintext OTP.
   * @returns The hex HMAC written to, and compared against, the record.
   */
  private fingerprint(identifier: string, code: string): string {
    return hmacSha256(`${identifier}:${code}`, this.options.hmacKey)
  }

  // ---------------------------------------------------------------------------
  // Generate
  // ---------------------------------------------------------------------------

  /**
   * Generates a cryptographically secure numeric OTP string.
   *
   * @param length - Number of digits. Defaults to 6.
   * @returns Zero-padded numeric string of the specified length.
   */
  generate(length: number = 6): string {
    const max = 10 ** length
    const num = randomInt(0, max)
    return String(num).padStart(length, '0')
  }

  // ---------------------------------------------------------------------------
  // Store
  // ---------------------------------------------------------------------------

  /**
   * Stores an OTP in Redis under `otp:{purpose}:{identifier}`.
   *
   * @param purpose - Logical purpose (e.g. `'email_verification'`, `'password_reset'`).
   * @param identifier - User-scoped identifier (e.g. `hmac(len(tenantId):tenantId:email)`).
   * @param code - The OTP string to store.
   * @param ttlSeconds - Time-to-live in seconds after which the OTP expires.
   */
  async store(
    purpose: string,
    identifier: string,
    code: string,
    ttlSeconds: number
  ): Promise<void> {
    // A HASH of `code` + `attempts`, matching what the verify script bumps in place. Written
    // through one script so the record never exists without its expiry — a `HSET` followed by
    // a separate `EXPIRE` leaves a window where a crash strands an OTP with no TTL, and every
    // key in this keyspace is required to carry one.
    await pinned(
      this.redis.eval(
        OTP_STORE_LUA,
        [otpKey(purpose, identifier)],
        [this.fingerprint(identifier, code), String(ttlSeconds)]
      )
    )
  }

  // ---------------------------------------------------------------------------
  // Invalidate
  // ---------------------------------------------------------------------------

  /**
   * Drops a stored OTP without verifying it.
   *
   * Used when the account the code was issued for is going away: a code left behind would still
   * verify once the same address registers again. Dropping a record that does not exist is not an
   * error.
   *
   * @param purpose - Logical purpose matching the one used in {@link store}.
   * @param identifier - User-scoped identifier matching the one used in {@link store}.
   */
  async invalidate(purpose: string, identifier: string): Promise<void> {
    await pinned(this.redis.del(otpKey(purpose, identifier)))
  }

  // ---------------------------------------------------------------------------
  // Verify
  // ---------------------------------------------------------------------------

  /**
   * Verifies an OTP and consumes it on success.
   *
   * Reads the stored record, checks the attempt counter, performs a
   * constant-time comparison, and deletes the key on successful verification.
   * On failure, the attempt count is incremented in Redis.
   *
   * All code paths are delayed to at least {@link MIN_VERIFY_MS} to prevent
   * timing side-channel attacks.
   *
   * @param purpose - Logical purpose matching the one used in {@link store}.
   * @param identifier - User-scoped identifier matching the one used in {@link store}.
   * @param code - The OTP code supplied by the user.
   * @throws {@link AuthException} with `OTP_INVALID` — for a missing record, an exhausted
   *   attempt ceiling, and a wrong code alike. The three are deliberately indistinguishable:
   *   see the note in the body.
   */
  async verify(purpose: string, identifier: string, code: string): Promise<void> {
    const start = Date.now()
    const key = otpKey(purpose, identifier)

    // One atomic step: read, check the ceiling, bump-or-consume. The bump used to be computed
    // here in JS from a value read a round-trip earlier and written back with SET, so N
    // concurrent wrong guesses all read `attempts: 0` and all wrote `attempts: 1` — the
    // ceiling could be exceeded arbitrarily by submitting in parallel, for the OTP's whole
    // lifetime. This is the one counter in the codebase that was not built on an atomic
    // primitive. The script is byte-identical to rust-auth's `otp_verify.lua`.
    // The record holds the keyed fingerprint, never the code, so the submitted code is
    // transformed the same way before it reaches the script: the byte-identical comparison inside
    // Lua then matches fingerprint against fingerprint exactly as it used to match code against
    // code, and the stored value the script returns is a fingerprint the caller re-compares.
    const fingerprint = this.fingerprint(identifier, code)
    const raw = await pinned(verifyScript(this.redis, key, fingerprint))
    const storedCode = storedFingerprintOf(raw)

    // Every failure answers `OTP_INVALID`, in the same time, whatever went wrong: a missing
    // record, an exhausted attempt ceiling, a malformed reply and a wrong code are one branch.
    //
    // Distinguishing them defeated the anti-enumeration the flows in front of this were built
    // for. `forgot-password` deliberately answers the same whether or not the address exists —
    // but it only writes an OTP record when it does, so a caller could ask for a reset and then
    // submit one wrong code: `OTP_EXPIRED` meant "no record was ever written, that address has
    // no account", `OTP_INVALID` meant "there is one". One extra request turned a uniform
    // answer into a definitive one. `OTP_MAX_ATTEMPTS` said the same thing more slowly: only a
    // record that exists can reach a ceiling.
    //
    // `OTP_EXPIRED` and `OTP_MAX_ATTEMPTS` stay in the catalog as internal, diagnostic codes —
    // the same treatment `TOKEN_REVOKED` and `TOKEN_EXPIRED` already get, for the same reason.
    //
    // The script's own comparison only decided the bump-or-consume; this is the authoritative
    // one, constant-time over the fingerprints. `timingSafeCompare` answers false on a length
    // mismatch, so a stored code of any other length, the empty one included, is refused here.
    if (storedCode === undefined || !timingSafeCompare(fingerprint, storedCode)) {
      await pinned(padTo(start))
      throw new AuthException(AUTH_ERROR_CODES.OTP_INVALID)
    }

    // Success — the script already consumed the record.
    await pinned(padTo(start))
  }
}

/**
 * Stores the code of an email verification, and reports whether it was stored.
 *
 * Best effort: the account exists by the time the code is stored, and a code that cannot be stored
 * is one the user asks for again through the resend route. Failing here would answer an error for an
 * account that was created and would tell a caller whether the address was new. The refusal is logged
 * as a closed code and the shape of the failure, never the address, the user id or text the store wrote, and the caller sends
 * nothing for a code that was not stored.
 *
 * @param otpService - The service that holds the code.
 * @param logger - Where the refusal is logged.
 * @param identifier - The HMAC identifier of the tenant and address.
 * @param otp - The generated code.
 * @param ttlSeconds - How long the code lives.
 * @returns `true` when the code was stored, `false` when the store refused it.
 */
export async function storeVerificationCode(
  otpService: OtpService,
  logger: LoggerService,
  identifier: string,
  otp: string,
  ttlSeconds: number
): Promise<boolean> {
  try {
    await pinned(otpService.store('email_verification', identifier, otp, ttlSeconds))
    return true
  } catch (err: unknown) {
    logEvent(logger, 'AUTH_OTP_STORE_FAILED', { detail: describeChannelStatus(err) })
    return false
  }
}
