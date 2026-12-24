/**
 * @fileoverview The recorder: what it stores, what it withholds, and what a failing store does to
 * the action that recorded.
 *
 * @layer Test
 */

import { AUTH_EVENT_TYPES } from '../constants/auth-events'
import { resolveEvents } from '../config/events-options'
import { AUTH_ERROR_CODES } from '../errors/auth-error-codes'
import { AuthException } from '../errors/auth-exception'
import type {
  AuthEventRecord,
  IAuthEventRepository
} from '../interfaces/auth-event-repository.interface'
import type { ResolvedOptions } from '../config/resolved-options'
import { AuthEventsRecorder, type AuthEventInput } from './auth-events.recorder'

const INPUT: AuthEventInput = {
  type: 'login_failed',
  plane: 'dashboard',
  tenantId: 'tenant-a',
  userId: 'user-1',
  email: 'ana@example.com',
  reason: 'invalid_credentials',
  ip: '203.0.113.7',
  userAgent: 'Mozilla/5.0',
  sessionFamily: 'fam-1',
  via: 'password'
}

/** A full port whose only live method is the given `append`. */
function portOf(append: jest.Mock): IAuthEventRepository {
  return {
    append,
    list: jest.fn(),
    countByReason: jest.fn(),
    countByIp: jest.fn(),
    purge: jest.fn()
  }
}

const loggers = new WeakMap<AuthEventsRecorder, { error: jest.Mock }>()

function build(events: object, append: jest.Mock): AuthEventsRecorder {
  const options = { events: resolveEvents({ enabled: true, ...events }) } as ResolvedOptions
  const recorder = new AuthEventsRecorder(portOf(append), options)
  const logger = { log: jest.fn(), warn: jest.fn(), error: jest.fn() }
  Object.defineProperty(recorder, 'logger', { value: logger })
  loggers.set(recorder, logger)
  return recorder
}

const stored = (append: jest.Mock): AuthEventRecord => append.mock.calls[0]?.[0] as AuthEventRecord
const loggerOf = (recorder: AuthEventsRecorder): { error: jest.Mock } => {
  const logger = loggers.get(recorder)
  if (logger === undefined) throw new Error('recorder was not built by build()')
  return logger
}

describe('AuthEventsRecorder', () => {
  // Scenario: a complete event. Expected: every field stored, plus a UUID and an ISO instant.
  it('stores the event with an identifier and an instant', async () => {
    const append = jest.fn().mockResolvedValue(undefined)
    await build({}, append).record(INPUT)
    expect(stored(append)).toMatchObject({ ...INPUT })
    expect(stored(append).id).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
    )
    expect(new Date(stored(append).at).toISOString()).toBe(stored(append).at)
  })

  it('fills the optional parts of an event with null', async () => {
    const append = jest.fn().mockResolvedValue(undefined)
    await build({}, append).record({
      type: 'logout',
      plane: 'platform',
      tenantId: '',
      ip: 'x',
      userAgent: ''
    })
    expect(stored(append)).toMatchObject({
      userId: null,
      email: null,
      reason: null,
      sessionFamily: null,
      via: null
    })
  })

  // Scenario: the call site holds the address as the account stores it. Expected: the stored address is
  // the one login normalizes to, so a record of one account reads the same whichever route wrote it.
  it('stores the address trimmed and lowercased', async () => {
    const append = jest.fn().mockResolvedValue(undefined)
    await build({}, append).record({ ...INPUT, email: '  Ana@Example.COM ' })
    expect(stored(append).email).toBe('ana@example.com')
  })

  // Scenario: an account with no address, which the repository contract allows, in either mode.
  // Expected: the event is stored with email null and nothing throws.
  it.each(['best-effort', 'required'] as const)(
    'stores email null for an account with no address in %s mode',
    async (mode) => {
      const append = jest.fn().mockResolvedValue(undefined)
      await build({ mode }, append).record({ ...INPUT, email: null })
      await build({ mode }, append).record({
        type: 'logout',
        plane: 'dashboard',
        tenantId: 'tenant-a',
        ip: INPUT.ip,
        userAgent: INPUT.userAgent
      })
      await new Promise<void>((resolve) => setImmediate(resolve))
      expect(append.mock.calls.map(([record]) => (record as AuthEventRecord).email)).toEqual([
        null,
        null
      ])
    }
  )

  // Scenario: storeEmail none. Expected: the address never reaches the store.
  it('withholds the address when storeEmail is none', async () => {
    const append = jest.fn().mockResolvedValue(undefined)
    await build({ storeEmail: 'none' }, append).record(INPUT)
    expect(JSON.stringify(stored(append))).not.toContain('ana@example.com')
    expect(stored(append).email).toBeNull()
  })

  // Scenario: storeIp masked. Expected: the last group is replaced and the raw address is absent.
  it('masks the address when storeIp is masked', async () => {
    const append = jest.fn().mockResolvedValue(undefined)
    await build({ storeIp: 'masked' }, append).record(INPUT)
    expect(stored(append).ip).toBe('203.0.113.x')
    expect(JSON.stringify(stored(append))).not.toContain('203.0.113.7')
  })

  // Scenario: a hostile user agent. Expected: control characters gone and the length bounded.
  it('strips control characters and truncates the user agent', async () => {
    const append = jest.fn().mockResolvedValue(undefined)
    await build({}, append).record({ ...INPUT, userAgent: `a\r\nb\u0000c\u007f${'z'.repeat(600)}` })
    expect(stored(append).userAgent.startsWith('abc')).toBe(true)
    expect(stored(append).userAgent).toHaveLength(512)
    expect(
      [...stored(append).userAgent].every((c) => (c.codePointAt(0) ?? 0) > 0x1f && c !== '\u007f')
    ).toBe(true)
  })

  // Scenario: the edges of the filter. Expected: the unit separator goes, a space stays, and a
  // surrogate pair is kept or dropped whole at the length limit.
  it('filters at the exact edges and never splits a surrogate pair', async () => {
    const append = jest.fn().mockResolvedValue(undefined)
    const recorder = build({}, append)
    await recorder.record({ ...INPUT, userAgent: 'a\u001fb c\u0020' })
    expect(stored(append).userAgent).toBe('ab c ')
    append.mockClear()
    await recorder.record({ ...INPUT, userAgent: `${'z'.repeat(511)}\u{1F600}` })
    expect(stored(append).userAgent).toBe('z'.repeat(511))
    append.mockClear()
    await recorder.record({ ...INPUT, userAgent: `${'z'.repeat(510)}\u{1F600}` })
    expect(stored(append).userAgent).toHaveLength(512)
  })

  // Scenario: the log is off, or the port is absent. Expected: no type is wanted.
  it('wants nothing when the log is off or the port is absent', () => {
    const append = jest.fn()
    const off = new AuthEventsRecorder(portOf(append), {
      events: resolveEvents({ enabled: false })
    } as ResolvedOptions)
    const absent = new AuthEventsRecorder(undefined, {
      events: resolveEvents({ enabled: true })
    } as ResolvedOptions)
    expect(off.wants('login')).toBe(false)
    expect(absent.wants('login')).toBe(false)
  })

  // Scenario: a reason outside the vocabulary of the type. Expected: dropped, never stored as free text.
  it('drops a reason the type does not carry', async () => {
    const append = jest.fn().mockResolvedValue(undefined)
    await build({}, append).record({ ...INPUT, reason: 'because I said so' })
    expect(stored(append).reason).toBeNull()
    await build({}, append).record({ ...INPUT, type: 'login', reason: 'invalid_credentials' })
    expect((append.mock.calls[1]?.[0] as AuthEventRecord).reason).toBeNull()
  })

  // Scenario: types narrows the log. Expected: an excluded type is not stored.
  it('stores only the configured types', async () => {
    const append = jest.fn().mockResolvedValue(undefined)
    const recorder = build({ types: ['login'] }, append)
    await recorder.record(INPUT)
    expect(append).not.toHaveBeenCalled()
    expect(recorder.wants('login')).toBe(true)
    expect(recorder.wants('login_failed')).toBe(false)
    expect(AUTH_EVENT_TYPES).toContain('login_failed')
  })

  it('records nothing when events are disabled or the port is absent', async () => {
    const append = jest.fn()
    const off = new AuthEventsRecorder(portOf(append), {
      events: resolveEvents({ enabled: false })
    } as ResolvedOptions)
    await off.record(INPUT)
    const absent = new AuthEventsRecorder(undefined, {
      events: resolveEvents({ enabled: true })
    } as ResolvedOptions)
    await absent.record(INPUT)
    expect(append).not.toHaveBeenCalled()
  })

  describe('what the request can make it store', () => {
    const LONG = `${'a'.repeat(100_000)}:b`

    // Scenario: a value that is not one address, in each storeIp mode. Expected: the stored address
    // is the placeholder, never the value, so an unbounded string cannot reach the store.
    it.each(['full', 'masked'] as const)('stores no non-address under storeIp %s', async (mode) => {
      for (const ip of [LONG, 'fe80::1%' + 'e'.repeat(100_000), 'not an address', '']) {
        const append = jest.fn().mockResolvedValue(undefined)
        await build({ storeIp: mode }, append).record({ ...INPUT, ip })
        expect(stored(append).ip).toBe('unknown')
      }
    })

    it('keeps an address as given under full and masks it under masked', async () => {
      const full = jest.fn().mockResolvedValue(undefined)
      const masked = jest.fn().mockResolvedValue(undefined)
      await build({ storeIp: 'full' }, full).record({ ...INPUT, ip: '2001:db8::1' })
      await build({ storeIp: 'masked' }, masked).record({ ...INPUT, ip: '2001:db8::1' })
      expect([stored(full).ip, stored(masked).ip]).toEqual(['2001:db8::1', '2001:db8:…:x'])
    })

    // Scenario: C1 controls and the line and paragraph separators in a user agent. Expected: gone.
    it('drops C1 controls and U+2028 and U+2029 from the user agent', async () => {
      const append = jest.fn().mockResolvedValue(undefined)
      await build({}, append).record({
        ...INPUT,
        userAgent: 'a\u0080b\u009fc\u2028d\u2029e\u00a0f'
      })
      expect(stored(append).userAgent).toBe('abcde\u00a0f')
    })
  })

  describe('a record that cannot be built', () => {
    const hostile = {
      ...INPUT,
      get userAgent(): string {
        throw new Error('getter of the request')
      }
    } as AuthEventInput

    // Scenario: building the record throws, in best-effort mode. Expected: record() resolves, nothing
    // is appended, and the failure is logged with the type only.
    it('never fails the caller in best-effort', async () => {
      const append = jest.fn().mockResolvedValue(undefined)
      const recorder = build({}, append)
      await expect(recorder.record(hostile)).resolves.toBeUndefined()
      await new Promise((resolve) => setImmediate(resolve))
      expect(append).not.toHaveBeenCalled()
      expect(loggerOf(recorder).error).toHaveBeenCalledTimes(1)
    })

    // Scenario: the same failure in required mode. Expected: 503, as for a store failure.
    it('answers 503 in required mode', async () => {
      const recorder = build({ mode: 'required' }, jest.fn())
      await expect(recorder.record(hostile)).rejects.toBeInstanceOf(AuthException)
    })
  })

  describe('a store that never answers', () => {
    // Scenario: required mode and an append that hangs. Expected: 503 once events.timeoutMs passes,
    // with the type alone logged.
    it('is cut at events.timeoutMs', async () => {
      const recorder = build(
        { mode: 'required', timeoutMs: 20 },
        jest.fn(() => new Promise(() => undefined))
      )
      const error = await recorder.record(INPUT).catch((e: unknown) => e)
      expect((error as AuthException).getStatus()).toBe(503)
      expect(loggerOf(recorder).error).toHaveBeenCalledTimes(1)
      // The cause is what a host exception filter can log, so it names what happened.
      expect(((error as AuthException & { cause?: Error }).cause as Error).message).toBe(
        'the event store did not answer'
      )
    })
  })

  describe('best-effort', () => {
    // Scenario: the store rejects. Expected: record resolves, and the log names the type only.
    it('does not fail the action when the store rejects, and logs the type only', async () => {
      const append = jest.fn().mockRejectedValue(new Error('connection to ana@example.com refused'))
      const recorder = build({}, append)
      await expect(recorder.record(INPUT)).resolves.toBeUndefined()
      await new Promise((resolve) => setImmediate(resolve))
      const calls = loggerOf(recorder).error.mock.calls
      expect(calls).toHaveLength(1)
      expect(JSON.stringify(calls)).toContain('AUTH_EVENT_APPEND_FAILED')
      expect(JSON.stringify(calls)).toContain('login_failed')
      expect(JSON.stringify(calls)).not.toContain('ana@example.com')
    })

    it('does not fail the action when the store throws synchronously', async () => {
      const append = jest.fn(() => {
        throw new Error('boom')
      })
      await expect(build({}, append).record(INPUT)).resolves.toBeUndefined()
    })

    // Scenario: the store never answers. Expected: record still resolves at once.
    it('does not wait for a store that never answers', async () => {
      const append = jest.fn(() => new Promise<void>(() => undefined))
      await expect(build({}, append).record(INPUT)).resolves.toBeUndefined()
    })
  })

  describe('required', () => {
    it('waits for the store', async () => {
      let done = false
      const append = jest.fn(
        () =>
          new Promise<void>((resolve) => {
            setTimeout(() => {
              done = true
              resolve()
            }, 5)
          })
      )
      await build({ mode: 'required' }, append).record(INPUT)
      expect(done).toBe(true)
    })

    // Scenario: the store fails while the log is required. Expected: 503, cause kept, type logged only.
    it('ends the action in auth.service_unavailable when the store fails', async () => {
      const failure = new Error('disk full')
      const append = jest.fn().mockRejectedValue(failure)
      const recorder = build({ mode: 'required' }, append)
      const error = await recorder.record(INPUT).catch((e: unknown) => e)
      expect(error).toBeInstanceOf(AuthException)
      expect((error as AuthException).getStatus()).toBe(503)
      expect((error as AuthException & { cause?: unknown }).cause).toBe(failure)
      expect(JSON.stringify((error as AuthException).getResponse())).toContain(
        AUTH_ERROR_CODES.SERVICE_UNAVAILABLE
      )
      expect(loggerOf(recorder).error).toHaveBeenCalledTimes(1)
      expect(JSON.stringify(loggerOf(recorder).error.mock.calls)).toContain(
        'AUTH_EVENT_APPEND_FAILED'
      )
      expect(JSON.stringify(loggerOf(recorder).error.mock.calls)).not.toContain('disk full')
    })
  })
})
