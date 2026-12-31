/**
 * @fileoverview The one extra presentation a waiting tab makes while the tab that holds the refresh
 * lock is still undecided: when it is made, who makes it, and what nobody does while it is in
 * flight. The served script is executed against tabs of one origin, with a refresh endpoint the
 * test scripts.
 */

import { transformSync } from 'esbuild'

import { createSilentRefreshHandler } from '..'
import { LOCK_SCRIPT } from '../internal/refreshLockPage'
import { Origin } from './_lockHarness'

const LOCK = '@bymax-one/nest-auth:refresh:https://app.example.com/api/auth/client-refresh'
const DONE = '@bymax-one/nest-auth:refreshed:https://app.example.com/api/auth/client-refresh'
const STARTED = '@bymax-one/nest-auth:started:https://app.example.com/api/auth/client-refresh'
const PLAIN = '/api/auth/silent-refresh?plain=1&redirect=%2Fdashboard'
const NEVER = { delay: Infinity, status: 200 }
const OK = (delay: number): { delay: number; status: number } => ({ delay, status: 200 })
const REFUSED = (delay: number): { delay: number; status: number } => ({ delay, status: 401 })

const minified = transformSync(LOCK_SCRIPT, { minify: true }).code

describe.each([
  ['as served', LOCK_SCRIPT],
  ['minified', minified]
])('the hedge of the served script, %s', (_label, script) => {
  beforeEach(() => jest.useFakeTimers())
  afterEach(() => jest.useRealTimers())

  const tabs = (origin: Origin, count: number, grace = 30): ReturnType<Origin['tab']>[] =>
    Array.from({ length: count }, () => origin.tab({ script, grace }))
  const elapse = (ms: number): Promise<void> => jest.advanceTimersByTimeAsync(ms)

  it('makes one presentation from a waiter ten seconds after the holder started, and both leave', async () => {
    const origin = new Origin()
    origin.script = [NEVER, OK(100)]
    const [holder, waiter] = tabs(origin, 2)
    holder?.run()
    waiter?.run()
    await elapse(9_900)
    expect(origin.sent.map((s) => s.tab)).toEqual([1])
    await elapse(400)
    expect(origin.sent.map((s) => s.tab)).toEqual([1, 2])
    expect(waiter?.replaced).toEqual(['/dashboard'])
    expect(holder?.replaced).toEqual(['/dashboard'])
    expect(origin.storage.has(DONE)).toBe(true)
  })

  it('lets only one of several waiters present', async () => {
    const origin = new Origin()
    origin.script = [NEVER, OK(100)]
    const all = tabs(origin, 4)
    all.forEach((tab) => tab.run())
    await elapse(12_000)
    expect(origin.sent).toHaveLength(2)
    all.forEach((tab) => expect(tab.replaced).toEqual(['/dashboard']))
  })

  it('presents nothing more after a refused hedge until the lock is free', async () => {
    const origin = new Origin()
    origin.script = [NEVER, REFUSED(100), NEVER]
    const [holder, first, second] = tabs(origin, 3)
    holder?.run()
    first?.run()
    second?.run()
    await elapse(44_000)
    expect(origin.sent.map((s) => s.tab)).toEqual([1, 2])
    holder?.close()
    await elapse(1_000)
    expect(origin.sent.map((s) => s.tab)).toEqual([1, 2, 2])
  })

  it.each([0, 1, 2, Number.NaN])(
    'makes no presentation when the grace window is %s',
    async (grace) => {
      const origin = new Origin()
      origin.script = [NEVER, OK(100)]
      const [holder, waiter] = tabs(origin, 2, grace)
      holder?.run()
      waiter?.run()
      await elapse(50_000)
      expect(origin.sent).toHaveLength(1)
    }
  )

  it.each([3, 10, 300])('makes the presentation when the grace window is %i', async (grace) => {
    const origin = new Origin()
    origin.script = [NEVER, OK(10)]
    const [holder, waiter] = tabs(origin, 2, grace)
    holder?.run()
    waiter?.run()
    await elapse(Math.max(1_500, Math.min(10, grace / 3) * 1000) + 500)
    expect(origin.sent).toHaveLength(2)
    expect(waiter?.replaced).toEqual(['/dashboard'])
  })

  it('makes no presentation when localStorage is unavailable', async () => {
    const origin = new Origin()
    origin.storageThrows = true
    origin.script = [NEVER, OK(100)]
    const [holder, waiter] = tabs(origin, 2)
    holder?.run()
    waiter?.run()
    await elapse(50_000)
    expect(origin.sent).toHaveLength(1)
  })

  it('presents at once for a tab that arrives after the ten seconds, up to two seconds before the window ends', async () => {
    const origin = new Origin()
    origin.script = [NEVER, OK(100)]
    const [holder, late] = tabs(origin, 2)
    holder?.run()
    await elapse(25_000)
    late?.run()
    await elapse(300)
    expect(origin.sent.map((s) => s.tab)).toEqual([1, 2])
    expect(late?.replaced).toEqual(['/dashboard'])
  })

  it('does not present for a tab that arrives in the last two seconds of the window', async () => {
    const origin = new Origin()
    origin.script = [NEVER, OK(100)]
    const [holder, late] = tabs(origin, 2)
    holder?.run()
    await elapse(29_000)
    late?.run()
    await elapse(5_000)
    expect(origin.sent).toHaveLength(1)
  })

  it('does not present when the hedge lock is granted after the last moment of the window', async () => {
    const origin = new Origin()
    origin.grantDelay = 1_000
    origin.script = [NEVER, OK(100)]
    const [holder, late] = tabs(origin, 2)
    holder?.run()
    await elapse(27_500)
    late?.run()
    await elapse(5_000)
    expect(origin.sent).toHaveLength(1)
  })

  it('removes the start record when the attempt succeeds', async () => {
    const origin = new Origin()
    origin.script = [OK(500)]
    const [holder] = tabs(origin, 1)
    holder?.run()
    await elapse(200)
    expect(origin.storage.has(STARTED)).toBe(true)
    await elapse(600)
    expect(origin.storage.has(STARTED)).toBe(false)
    expect(holder?.replaced).toEqual(['/dashboard'])
  })

  it('presents nobody while the hedge is in flight and the holder is closed', async () => {
    const origin = new Origin()
    origin.script = [NEVER, OK(5_000)]
    const [holder, hedger, other] = tabs(origin, 3)
    holder?.run()
    hedger?.run()
    other?.run()
    await elapse(11_000)
    holder?.close()
    await elapse(1_000)
    expect(origin.sent.map((s) => s.tab)).toEqual([1, 2])
    await elapse(5_000)
    expect(origin.sent).toHaveLength(2)
    expect(hedger?.replaced).toEqual(['/dashboard'])
    expect(other?.replaced).toEqual(['/dashboard'])
  })

  it('does not send the holder to the plain route while the hedge is in flight and succeeds', async () => {
    const origin = new Origin()
    origin.script = [REFUSED(12_000), OK(5_000)]
    const [holder, waiter] = tabs(origin, 2)
    holder?.run()
    waiter?.run()
    await elapse(14_000)
    expect(holder?.replaced).toEqual([])
    await elapse(2_000)
    expect(holder?.replaced).toEqual(['/dashboard'])
    expect(waiter?.replaced).toEqual(['/dashboard'])
    expect(origin.sent).toHaveLength(2)
  })

  it('goes to the plain route when the holder is refused and no hedge is in flight', async () => {
    const origin = new Origin()
    origin.script = [REFUSED(2_000)]
    const [holder] = tabs(origin, 1)
    holder?.run()
    await elapse(3_000)
    expect(holder?.replaced).toEqual([PLAIN])
  })

  it('removes the start record when the attempt settles, before the tab leaves', async () => {
    const origin = new Origin()
    origin.script = [REFUSED(2_000)]
    const [holder] = tabs(origin, 1)
    holder?.run()
    await elapse(1_000)
    expect(origin.storage.has(STARTED)).toBe(true)
    await elapse(1_500)
    expect(origin.storage.has(STARTED)).toBe(false)
  })

  it('does not hedge for a tab that arrives while a refused holder is on its way to the plain route', async () => {
    const origin = new Origin()
    origin.script = [REFUSED(2_000), OK(100)]
    const holder = origin.tab({ script, grace: 30, navigationMs: 10 ** 9 })
    const late = origin.tab({ script, grace: 30 })
    holder.run()
    await elapse(15_000)
    late.run()
    await elapse(10_000)
    expect(origin.sent).toHaveLength(1)
  })

  it('arms a waiter that arrived before any record existed when the next holder writes one', async () => {
    const origin = new Origin()
    const client = origin.hold(LOCK)
    origin.script = [NEVER, OK(100)]
    const [first, waiter] = tabs(origin, 2)
    first?.run()
    await elapse(1_000)
    waiter?.run()
    await elapse(4_000)
    client()
    await elapse(9_000)
    expect(origin.sent).toHaveLength(1)
    await elapse(2_000)
    expect(origin.sent.map((s) => s.tab)).toEqual([1, 2])
  })

  it('takes the hedge lock of a record by its id, so an old attempt does not block a new one', async () => {
    const origin = new Origin()
    origin.script = [NEVER, NEVER, OK(100)]
    const [first, second, third] = tabs(origin, 3)
    first?.run()
    second?.run()
    third?.run()
    await elapse(3_000)
    first?.close()
    await elapse(8_000)
    expect(origin.sent.map((s) => s.tab)).toEqual([1, 2])
    await elapse(3_000)
    expect(origin.sent.map((s) => s.tab)).toEqual([1, 2, 3])
  })
})

describe('serializeTabRefresh.graceWindowSeconds', () => {
  const BASE = {
    apiBase: 'https://api.example.com',
    loginPath: '/login',
    cookieNames: { access: 'access_token', refresh: 'refresh_token', hasSession: 'has_session' }
  } as const

  it.each([0, 3, 30, 300])('accepts %i', (graceWindowSeconds) => {
    expect(() =>
      createSilentRefreshHandler({ ...BASE, serializeTabRefresh: { graceWindowSeconds } })
    ).not.toThrow()
  })

  it.each([-1, 301, 1.5, Number.NaN, Number.POSITIVE_INFINITY])(
    'rejects %s',
    (graceWindowSeconds) => {
      expect(() =>
        createSilentRefreshHandler({ ...BASE, serializeTabRefresh: { graceWindowSeconds } })
      ).toThrow(/graceWindowSeconds/)
    }
  )

  it('rejects the value a JavaScript caller passes for the old boolean form', () => {
    expect(() =>
      createSilentRefreshHandler({ ...BASE, serializeTabRefresh: true as never })
    ).toThrow(/graceWindowSeconds/)
  })
})
