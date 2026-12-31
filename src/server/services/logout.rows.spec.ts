/**
 * @fileoverview A logout answers only once every `sessions_revoked` row it started has settled, on
 * every exit that starts one and on both planes, with `events.mode: 'required'`. An unreadable
 * record names no account, so that exit starts no row; its case shows the logout still answers.
 *
 * Built over the real recorder and the real `logoutNotice`: a row is held pending, the logout is
 * observed not to have answered, and only then is the row released.
 *
 * @layer Test
 */

import { Logger } from '@nestjs/common'

import { AuthEventsRecorder } from './auth-events.recorder'
import { AuthService } from './auth.service'
import { PlatformAuthService } from './platform-auth.service'
import { resolveEvents } from '../config/events-options'
import type { ResolvedOptions } from '../config/resolved-options'
import { AUTH_ERROR_CODES } from '../errors/auth-error-codes'
import { AuthException } from '../errors/auth-exception'
import type { AuthEventRecord } from '../interfaces/auth-event-repository.interface'
import { hooksRefOf } from '../__tests__/hooks-ref-of'

const FAMILY = '0f8fad5b-d9cb-469f-a165-70867728950e'
const OWNER = { userId: 'user-1', tenantId: 'tenant-1' as string | undefined }
const STORE_REFUSED = new Error('store refused the row')
const WRITE_REFUSED = new Error('READONLY replica')

/** How one plane names its keys. */
interface Plane {
  readonly name: 'dashboard' | 'platform'
  readonly live: string
  readonly marker: string
  readonly rest: string
  readonly consumed: string
  readonly owner: { userId: string; tenantId: string | undefined }
  readonly make: (
    events: AuthEventsRecorder,
    redis: Record<string, jest.Mock>,
    hooks?: Record<string, jest.Mock>
  ) => Logout
}
type Logout = () => Promise<string>

/** An append that holds the `sessions_revoked` row until it is released or refused. */
function heldRows(mode: 'required' | 'best-effort' = 'required') {
  const waiting: Array<{ resolve: () => void; reject: (error: Error) => void }> = []
  const append = jest.fn((record: AuthEventRecord) =>
    record.type === 'sessions_revoked'
      ? new Promise<void>((resolve, reject) => waiting.push({ resolve, reject }))
      : Promise.resolve()
  )
  const options = { events: resolveEvents({ enabled: true, mode }) } as ResolvedOptions
  const port = { append, list: jest.fn(), countByReason: jest.fn(), countByIp: jest.fn() }
  return {
    append,
    events: new AuthEventsRecorder({ ...port, purge: jest.fn() } as never, options),
    release: (): void => waiting.forEach((row) => row.resolve()),
    refuse: (): void => waiting.forEach((row) => row.reject(STORE_REFUSED)),
    releaseFirst: (): void => waiting[0]?.resolve(),
    started: (): number => waiting.length
  }
}

/** The store double of one plane: `owned` names the key whose record names the owner. */
function store(plane: Plane, owned: string, over: Record<string, jest.Mock> = {}) {
  return {
    readSessionOwner: jest.fn((key: string) =>
      Promise.resolve(
        key.startsWith(owned)
          ? { ...plane.owner, familyId: FAMILY }
          : { userId: '', tenantId: undefined }
      )
    ),
    get: jest.fn().mockResolvedValue(null),
    set: jest.fn().mockResolvedValue(undefined),
    del: jest.fn().mockResolvedValue(true),
    setRevocation: jest.fn().mockResolvedValue(undefined),
    srem: jest.fn().mockResolvedValue(undefined),
    smembers: jest.fn().mockResolvedValue([]),
    revokeSessionsAndBumpEpoch: jest.fn().mockResolvedValue(undefined),
    revokeFamily: jest.fn().mockResolvedValue({ sessionHashes: [] }),
    ...over
  }
}

const VERIFIED = { jti: 'j', exp: 9e9 }
const TOKENS = {
  verifyIgnoringExpiry: jest.fn().mockReturnValue(VERIFIED),
  verifyPlatformIgnoringExpiry: jest.fn().mockReturnValue(VERIFIED)
}

const DASHBOARD: Plane = {
  name: 'dashboard',
  live: 'rt:',
  marker: 'lp:',
  rest: 'rp:',
  consumed: 'cf:',
  owner: OWNER,
  make: (events, redis) => {
    const options = {
      hmacKey: 'k'.repeat(64),
      previousHmacKeys: [],
      jwt: { accessExpiresIn: '15m' },
      sessions: { enabled: false }
    }
    const service = new AuthService(
      options as never,
      {} as never,
      null,
      hooksRefOf(null),
      {} as never,
      TOKENS as never,
      {} as never,
      redis as never,
      {} as never,
      {} as never,
      {} as never,
      events
    )
    return () => service.logout('access', 'raw-refresh')
  }
}

const PLATFORM: Plane = {
  name: 'platform',
  live: 'prt:',
  marker: 'plp:',
  rest: 'prp:',
  consumed: 'pcf:',
  owner: { userId: 'admin-1', tenantId: undefined },
  make: (events, redis, hooks) => {
    const options = {
      hmacKey: 'k'.repeat(64),
      previousHmacKeys: [],
      jwt: { accessExpiresIn: '15m' },
      sessions: { enabled: false }
    }
    const service = new PlatformAuthService(
      {} as never,
      {} as never,
      TOKENS as never,
      {} as never,
      redis as never,
      options as never,
      hooksRefOf(hooks ?? null),
      events
    )
    return () => service.logout('access', 'raw-refresh')
  }
}

/** Keeps the services' log lines out of the run. */
function silenceLogger(): void {
  for (const level of ['log', 'warn', 'error'] as const)
    jest.spyOn(Logger.prototype, level).mockImplementation(() => undefined)
}

/** How a call ended. */
interface Ended {
  resolved?: unknown
  rejected?: unknown
}

/** Starts watching a call and reports how it ended. */
async function endOf(call: Promise<unknown>): Promise<Ended> {
  return await call.then(
    (value) => ({ resolved: value }),
    (error: unknown) => ({ rejected: error })
  )
}

const typesOf = (append: jest.Mock): string[] =>
  append.mock.calls.map((call) => (call[0] as AuthEventRecord).type)

/** The status and `code` an {@link AuthException} answers with. */
function failure(error: unknown): { status: number; code: unknown } {
  if (!(error instanceof AuthException)) throw error as Error
  const body = error.getResponse() as { error?: { code?: unknown } }
  return { status: error.getStatus(), code: body.error?.code }
}

/** Runs the logout, asserts it has not answered while the row is held, and returns the call. */
async function held(
  rows: ReturnType<typeof heldRows>,
  call: Promise<string>
): Promise<{ outcome: Promise<Ended> }> {
  const outcome = endOf(call)
  let early = 'pending'
  void outcome.then(() => (early = 'settled'))
  await new Promise((resolve) => setImmediate(resolve))
  expect(rows.started()).toBeGreaterThan(0)
  expect(early).toBe('pending')
  return { outcome }
}

describe.each([DASHBOARD, PLATFORM])('$name logout — rows the logout started', (plane) => {
  beforeEach(silenceLogger)
  afterEach(() => jest.restoreAllMocks())

  // Scenario: a later write is refused after the session delete started its row. Expected: the
  // logout waits for the row before it raises the write's error, and the error is still that one
  // when the row is refused too.
  it.each(['released', 'refused'] as const)(
    'waits for a started row before raising a refused write, %s',
    async (how) => {
      const rows = heldRows()
      const redis = store(plane, plane.live, {
        del: jest.fn((key: string) =>
          key.startsWith(plane.rest) ? Promise.reject(WRITE_REFUSED) : Promise.resolve(true)
        )
      })
      const { outcome } = await held(rows, plane.make(rows.events, redis)())

      if (how === 'released') rows.release()
      else rows.refuse()

      expect((await outcome).rejected).toBe(WRITE_REFUSED)
      expect(typesOf(rows.append)).toEqual(['sessions_revoked'])
      expect(redis.setRevocation).toHaveBeenCalledWith(
        `rv:${VERIFIED.jti}`,
        '1',
        expect.any(Number)
      )
    }
  )

  // Scenario: the marker of a marker-sourced logout cannot be claimed after the session delete
  // started its row. Expected: the logout waits for the row, then answers the claim's error.
  it('waits for a started row before raising a refused marker claim', async () => {
    const rows = heldRows()
    const redis = store(plane, plane.marker, {
      del: jest.fn((key: string) =>
        key.startsWith(plane.marker) ? Promise.reject(WRITE_REFUSED) : Promise.resolve(true)
      )
    })
    const { outcome } = await held(rows, plane.make(rows.events, redis)())

    rows.refuse()

    expect(failure((await outcome).rejected).code).toBe(AUTH_ERROR_CODES.INTERNAL)
  })

  // Scenario: another retry claimed the marker, so this logout is not announced, after its session
  // delete started a row. Expected: the logout waits for the row and answers the row's 503 when the
  // store refuses it, without storing a `logout` row of its own.
  it('waits for a started row when another retry claimed the marker, and raises its refusal', async () => {
    const rows = heldRows()
    const redis = store(plane, plane.marker, {
      del: jest.fn((key: string) => Promise.resolve(!key.startsWith(plane.marker)))
    })
    const { outcome } = await held(rows, plane.make(rows.events, redis)())

    rows.refuse()

    expect(failure((await outcome).rejected)).toEqual({
      status: 503,
      code: AUTH_ERROR_CODES.SERVICE_UNAVAILABLE
    })
    expect(typesOf(rows.append)).toEqual(['sessions_revoked'])
  })

  // Scenario: the same logout, the row stored. Expected: it answers the owner once the row settled.
  it('answers the owner once the row of an unannounced logout is stored', async () => {
    const rows = heldRows()
    const redis = store(plane, plane.marker, {
      del: jest.fn((key: string) => Promise.resolve(!key.startsWith(plane.marker)))
    })
    const { outcome } = await held(rows, plane.make(rows.events, redis)())

    rows.release()

    expect(await outcome).toEqual({ resolved: plane.owner.userId })
    expect(typesOf(rows.append)).toEqual(['sessions_revoked'])
  })

  // Scenario: best-effort mode, the row started and still held when the logout answers.
  // Expected: the logout answers the owner without waiting for it, and again after it is refused.
  it('answers the owner in best-effort mode without waiting for the row', async () => {
    const rows = heldRows('best-effort')
    const redis = store(plane, plane.live)

    const outcome = endOf(plane.make(rows.events, redis)())
    await new Promise((resolve) => setImmediate(resolve))
    expect(rows.started()).toBe(1)
    expect(await outcome).toEqual({ resolved: plane.owner.userId })

    rows.refuse()
    await new Promise((resolve) => setImmediate(resolve))
    expect(typesOf(rows.append)).toEqual(['sessions_revoked', 'logout'])
  })

  // Scenario: the sign-in held a second session, so ending it starts a row of its own beside the
  // one of the session that signed out. Expected: with the first row stored the logout is still
  // waiting for the second, and once that one is refused it answers 503.
  it('waits for the rows the end of the sign-in started', async () => {
    const rows = heldRows()
    const redis = store(plane, plane.live, {
      revokeFamily: jest.fn().mockResolvedValue({ sessionHashes: ['sibling-hash'] })
    })
    const { outcome } = await held(rows, plane.make(rows.events, redis)())
    expect(rows.started()).toBe(2)

    rows.releaseFirst()
    await new Promise((resolve) => setImmediate(resolve))
    rows.refuse()

    expect(failure((await outcome).rejected).status).toBe(503)
  })

  // Scenario: the account of a rotated token cannot be read, so the logout ends only its access
  // tokens and names no account. Expected: no row starts, so nothing waits, and the logout answers
  // the read's own error.
  it('answers the refused read when the record names no account, with no row started', async () => {
    const rows = heldRows()
    const unreadable = new Error('READONLY replica')
    const redis = store(plane, 'none', {
      get: jest.fn((key: string) =>
        Promise.resolve(key.startsWith(plane.consumed) ? FAMILY : null)
      ),
      smembers: jest.fn().mockRejectedValue(unreadable)
    })

    const outcome = await endOf(plane.make(rows.events, redis)())

    expect(outcome.rejected).toBe(unreadable)
    expect(rows.started()).toBe(0)
    expect(rows.append).not.toHaveBeenCalled()
  })
})

describe('platform logout — the hook', () => {
  beforeEach(silenceLogger)
  afterEach(() => jest.restoreAllMocks())

  // Scenario: the row is still held when the logout completes. Expected: `afterPlatformLogout` has
  // fired by then, so the hook never waits for the event store.
  it('fires afterPlatformLogout while a row is still held', async () => {
    const rows = heldRows()
    const hooks = { afterPlatformLogout: jest.fn() }
    const redis = store(PLATFORM, PLATFORM.live)

    const { outcome } = await held(rows, PLATFORM.make(rows.events, redis, hooks)())

    expect(hooks.afterPlatformLogout).toHaveBeenCalledTimes(1)
    expect(hooks.afterPlatformLogout.mock.calls[0]?.[0]).toBe(PLATFORM.owner.userId)
    rows.release()
    expect((await outcome).resolved).toBe(PLATFORM.owner.userId)
  })
})
