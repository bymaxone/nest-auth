/**
 * @fileoverview Have I Been Pwned breach checker, queried by k-anonymity range.
 *
 * @layer Provider
 */
import { Injectable, Logger } from '@nestjs/common'

import { isRequestDeadlineMs, MAX_TIMER_DELAY_MS } from '../../shared/utils/timer-delay'
import { createHash } from '../crypto/captured-crypto'
import type { IPasswordBreachChecker } from '../interfaces/password-breach-checker.interface'
import { logEvent } from '../observability/log-event'
import { pinned } from '../utils/settle'

/** The range endpoint. The digest prefix is appended to it, so the request is `/range/{prefix}`. */
const HIBP_RANGE_URL = 'https://api.pwnedpasswords.com/range/'

/** Characters of the SHA-1 hex sent to the service. The rest never leaves the process. */
const PREFIX_LENGTH = 5

/** How long to wait before giving up and approving the password. */
const DEFAULT_TIMEOUT_MS = 1_500

/**
 * Checks a password against Have I Been Pwned without ever sending it.
 *
 * @remarks
 * The protocol is k-anonymity: the password is SHA-1'd locally, the **first five** hex
 * characters of the digest are sent, and the service answers with every suffix it holds under
 * that prefix — some hundreds of them. The comparison happens here. The service learns a
 * prefix shared by thousands of distinct passwords and nothing else.
 *
 * SHA-1 is not a security choice here and is not used as one: it is the corpus's index. The
 * password is still hashed for storage with scrypt.
 *
 * **Fails open, deliberately.** A timeout, a network error, a rate limit or a malformed
 * response all approve the password. The alternative is an outage in a third-party service
 * blocking password changes — including the password change someone is making *because* they
 * were breached. A breach check is a hardening measure; it is not an authorization decision,
 * and it must not become a dependency of the credential path.
 *
 * @example
 * ```typescript
 * BymaxAuthModule.registerAsync({
 *   useFactory: () => ({ ... }),
 *   extraProviders: [{ provide: BYMAX_AUTH_BREACH_CHECKER, useClass: HibpBreachChecker }]
 * })
 * ```
 *
 * @layer Provider
 */
@Injectable()
export class HibpBreachChecker implements IPasswordBreachChecker {
  private readonly logger = new Logger(HibpBreachChecker.name)

  /**
   * @param timeoutMs - How long to wait for the range response before approving the password.
   *   Defaults to 1500 ms — long enough for a healthy round trip, short enough that a
   *   degraded service does not become a visible delay on every registration.
   * @throws {TypeError} When `timeoutMs` is not a whole number from 1 to 2147483647: a timer gives
   *   a larger one, `NaN` and `Infinity` a 1 ms deadline or a `RangeError`, and either approves
   *   every password because the check did not happen.
   */
  constructor(private readonly timeoutMs: number = DEFAULT_TIMEOUT_MS) {
    if (!isRequestDeadlineMs(timeoutMs)) {
      throw new TypeError(
        `HibpBreachChecker: timeoutMs must be a whole number of milliseconds from 1 to ${MAX_TIMER_DELAY_MS}.`
      )
    }
  }

  /** @inheritdoc */
  async isBreached(password: string): Promise<boolean> {
    // SHA-1 is the range API's index, not a password hash: Have I Been Pwned publishes its
    // corpus keyed by SHA-1, so a lookup can only be performed in the algorithm the corpus was
    // built with. The digest is never stored and never leaves the process — only its first five
    // characters are sent, which is what makes the query k-anonymous. Credentials at rest are
    // hashed with scrypt by `PasswordService`; nothing here participates in that.
    // codeql[js/insufficient-password-hash]
    const digest = createHash('sha1').update(password, 'utf8').digest('hex').toUpperCase()
    const prefix = digest.slice(0, PREFIX_LENGTH)
    const suffix = digest.slice(PREFIX_LENGTH)

    const body = await pinned(this.fetchRange(prefix))
    if (body === null) return false

    // Each line is `SUFFIX:COUNT`. A match at all means the password is in the corpus; the
    // count is not consulted, because "breached once" is already disqualifying.
    //
    // The separator is required rather than assumed. `indexOf` answers -1 on a line without
    // one, and `slice(0, -1)` then silently drops the last character — so a 36-character line
    // of noise would be compared as its first 35, which is exactly the width of a suffix. That
    // is a comparison against something the service never sent, and the outcome depends on
    // bytes nobody validated. A line that is not `SUFFIX:COUNT` is not an answer about this
    // password, so it is skipped.
    return body.split('\n').some((line) => {
      const separator = line.indexOf(':')
      if (separator === -1) return false
      return line.slice(0, separator).trim().toUpperCase() === suffix
    })
  }

  /**
   * Fetch the suffix list for a prefix, or `null` when the service could not be consulted.
   *
   * @param prefix - The first five hex characters of the SHA-1 digest.
   * @returns The response body, or `null` on any failure — which approves the password.
   */
  private async fetchRange(prefix: string): Promise<string | null> {
    const abort = AbortSignal.timeout(this.timeoutMs)
    try {
      const response = await pinned(
        fetch(`${HIBP_RANGE_URL}${prefix}`, {
          headers: { 'Add-Padding': 'true' },
          signal: abort
        })
      )
      if (!response.ok) {
        logEvent(this.logger, 'AUTH_BREACH_CHECK_UNAVAILABLE', { reason: 'unavailable' })
        return null
      }
      return await pinned(response.text())
    } catch {
      // Timeout, DNS failure, TLS failure, offline — all the same decision. The message
      // carries no password material, only that the check did not happen.
      logEvent(this.logger, 'AUTH_BREACH_CHECK_UNAVAILABLE', { reason: 'unreachable' })
      return null
    }
  }
}

/**
 * A breach checker that approves every password.
 *
 * @remarks
 * **No longer the default** — `CommonPasswordChecker` is. Approving everything meant a
 * deployment on defaults accepted `password1` and `12345678`, which NIST SP 800-63B §3.1.1.2
 * states a verifier SHALL refuse and ASVS v5 §6.2.4 asks for at Level 1. It stays exported for
 * the deployment that has a deliberate reason to screen nothing — a migration importing legacy
 * accounts, a test fixture — and has to say so explicitly rather than getting it by default.
 *
 * @layer Provider
 */
@Injectable()
export class AllowAllBreachChecker implements IPasswordBreachChecker {
  /** @inheritdoc */
  async isBreached(_password: string): Promise<boolean> {
    return false
  }
}
