/**
 * @fileoverview Tests for the Have I Been Pwned breach checker and the allow-all default.
 *
 * The two properties that matter here are that the password never leaves the process, and
 * that an unavailable corpus approves rather than blocks — a breach check must not become a
 * dependency of the credential path.
 */

import { createHash } from 'node:crypto'

import { Logger } from '@nestjs/common'

import { expectEvent } from '../__tests__/log-events'
import { AllowAllBreachChecker, HibpBreachChecker } from './hibp-breach-checker.provider'

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const PASSWORD = 'correct horse battery staple'

/**
 * The SHA-1 of the password, upper-cased, as the range API indexes it. Reproduced here so the
 * fixtures below are the real digest the provider will compute — not a password hash, and not a
 * value this test stores anywhere.
 */
// codeql[js/insufficient-password-hash]
const DIGEST = createHash('sha1').update(PASSWORD, 'utf8').digest('hex').toUpperCase()
const PREFIX = DIGEST.slice(0, 5)
const SUFFIX = DIGEST.slice(5)

/** A range response containing the password's suffix among unrelated ones. */
const HIT_BODY = [`0000000000000000000000000000000000A:3`, `${SUFFIX}:42`, `FFFFF:1`].join('\r\n')

/** A range response with only unrelated suffixes. */
const MISS_BODY = ['0000000000000000000000000000000000A:3', 'FFFFF:1'].join('\r\n')

/** Stub `fetch` with a body and status. */
function stubFetch(body: string, status = 200): jest.Mock {
  const mock = jest.fn().mockResolvedValue({
    ok: status >= 200 && status < 300,
    status,
    text: async () => body
  })
  globalThis.fetch = mock as unknown as typeof fetch
  return mock
}

// ---------------------------------------------------------------------------
// Suite
// ---------------------------------------------------------------------------

describe('HibpBreachChecker', () => {
  const originalFetch = globalThis.fetch
  let warn: jest.SpyInstance

  beforeEach(() => {
    warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined)
  })

  afterEach(() => {
    globalThis.fetch = originalFetch
    warn.mockRestore()
  })

  // The k-anonymity property, asserted on the wire: only the five-character prefix is sent.
  // Anything more — the whole digest, let alone the password — would defeat the entire point
  // of using a range query instead of a lookup.
  it('sends only the five-character hash prefix, never the password or the full digest', async () => {
    const fetchMock = stubFetch(MISS_BODY)

    await new HibpBreachChecker().isBreached(PASSWORD)

    const url = String(fetchMock.mock.calls[0]?.[0])
    expect(url).toBe(`https://api.pwnedpasswords.com/range/${PREFIX}`)
    expect(url).not.toContain(SUFFIX)
    expect(url).not.toContain(PASSWORD)
    // Padding hides the true response size from a network observer.
    expect(fetchMock.mock.calls[0]?.[1]).toMatchObject({ headers: { 'Add-Padding': 'true' } })
  })

  // The match itself: the suffix is compared locally against every line of the range.
  it('reports a password whose suffix appears in the range', async () => {
    stubFetch(HIT_BODY)

    await expect(new HibpBreachChecker().isBreached(PASSWORD)).resolves.toBe(true)
  })

  // A range that does not contain the suffix is a clean password, not an error.
  it('approves a password whose suffix is absent from the range', async () => {
    stubFetch(MISS_BODY)

    await expect(new HibpBreachChecker().isBreached(PASSWORD)).resolves.toBe(false)
  })

  // Suffixes come back upper-cased and the comparison must not be thrown by whitespace from
  // the CRLF line endings the service uses.
  it('matches case-insensitively and tolerates whitespace around the suffix', async () => {
    stubFetch(`  ${SUFFIX.toLowerCase()}\t:9\r\n`)

    await expect(new HibpBreachChecker().isBreached(PASSWORD)).resolves.toBe(true)
  })

  // A line carrying no `:` is not an answer about this password. Without the separator check
  // `indexOf` gives -1, `slice(0, -1)` drops the final character, and a line one character
  // wider than a suffix is compared as its first 35 — a match decided by bytes that were never
  // part of any suffix the service published. The line here is exactly that shape.
  it('ignores a line with no separator rather than comparing a truncated one', async () => {
    stubFetch(`${SUFFIX}X\n`)

    await expect(new HibpBreachChecker().isBreached(PASSWORD)).resolves.toBe(false)
  })

  // An empty trailing line is the ordinary case of the same thing: every CRLF-terminated body
  // ends with one, so this runs on every real response.
  it('ignores the empty line a terminated body ends with', async () => {
    stubFetch(`${SUFFIX}:9\n`)

    await expect(new HibpBreachChecker().isBreached(PASSWORD)).resolves.toBe(true)
  })

  // Fail-open, the rule that keeps this from becoming a dependency: a service that is down,
  // rate-limiting, or slow must not stop someone changing their password — least of all during
  // an incident, when changing it is the urgent thing.
  it.each([
    ['a non-OK status', () => stubFetch('', 429)],
    [
      'a network failure',
      () => {
        const mock = jest.fn().mockRejectedValue(new Error('ECONNREFUSED'))
        globalThis.fetch = mock as unknown as typeof fetch
        return mock
      }
    ],
    [
      'a timeout',
      () => {
        const mock = jest
          .fn()
          .mockRejectedValue(Object.assign(new Error('timeout'), { name: 'TimeoutError' }))
        globalThis.fetch = mock as unknown as typeof fetch
        return mock
      }
    ]
  ])('approves the password on %s', async (_label, arrange) => {
    arrange()

    await expect(new HibpBreachChecker().isBreached(PASSWORD)).resolves.toBe(false)
    expect(warn).toHaveBeenCalled()
  })

  // The event is the operator's only signal that the check silently did not happen, and it must
  // not carry password material.
  it.each([
    ['a refused status', () => stubFetch('', 503), 'unavailable'],
    [
      'an unreachable service',
      () => {
        globalThis.fetch = jest
          .fn()
          .mockRejectedValue(new Error('ECONNREFUSED')) as unknown as typeof fetch
      },
      'unreachable'
    ]
  ])(
    'logs that the check did not happen on %s, without the password',
    async (_l, arrange, reason) => {
      arrange()

      await new HibpBreachChecker().isBreached(PASSWORD)

      // The two failures are distinguishable in the log, and an operator triages them differently.
      expectEvent(warn, 'AUTH_BREACH_CHECK_UNAVAILABLE', { reason }, [PASSWORD, SUFFIX])
    }
  )

  // A caller-supplied timeout is honored, so a deployment can tighten the budget it is
  // willing to spend on the check.
  it('honors a caller-supplied timeout', async () => {
    stubFetch(MISS_BODY)

    await new HibpBreachChecker(50).isBreached(PASSWORD)

    const signal = (globalThis.fetch as unknown as jest.Mock).mock.calls[0]?.[1]?.signal as
      AbortSignal | undefined
    expect(signal).toBeInstanceOf(AbortSignal)
  })

  // A timer takes at most a signed 32-bit delay: a larger one, NaN and Infinity give a 1 ms
  // deadline or a RangeError, and either approves a breached password because the check "did not
  // happen". A value the constructor cannot honor is refused instead of being turned into that.
  describe('the timeout bound', () => {
    it.each([
      ['2^31', 2_147_483_648],
      ['3e9', 3e9],
      ['2^32', 4_294_967_296],
      ['NaN', Number.NaN],
      ['0', 0],
      ['a negative number', -1],
      ['Infinity', Number.POSITIVE_INFINITY],
      ['a fraction', 1.5]
    ])('refuses %s when the checker is created', (_label, timeoutMs) => {
      expect(() => new HibpBreachChecker(timeoutMs)).toThrow(
        'HibpBreachChecker: timeoutMs must be a whole number of milliseconds from 1 to 2147483647.'
      )
    })

    it.each([
      ['the largest delay a timer honors', 2_147_483_647],
      ['one millisecond', 1]
    ])('accepts %s and passes it to the deadline unchanged', async (_label, timeoutMs) => {
      stubFetch(MISS_BODY)
      const timeout = jest.spyOn(AbortSignal, 'timeout')

      await new HibpBreachChecker(timeoutMs).isBreached(PASSWORD)

      expect(timeout).toHaveBeenCalledWith(timeoutMs)
      timeout.mockRestore()
    })
  })
})

describe('AllowAllBreachChecker', () => {
  // The default when nothing is wired: the credential path behaves exactly as it did before
  // the check existed, and no network call is made. A library should not start talking to a
  // third party because it was upgraded.
  it('approves every password without reaching the network', async () => {
    const fetchMock = jest.fn()
    globalThis.fetch = fetchMock as unknown as typeof fetch

    await expect(new AllowAllBreachChecker().isBreached('hunter2')).resolves.toBe(false)
    expect(fetchMock).not.toHaveBeenCalled()
  })
})
