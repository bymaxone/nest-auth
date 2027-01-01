/**
 * @fileoverview What the served script does with each answer the real client refresh route gives
 * it. The page's refresh goes through `createClientRefreshHandler` with only its upstream faked,
 * so the page receives the status that route really answers (a refusal is a 401, a throttle or an
 * outage keeps its own status, a failed upstream is a 502), and the script treats them all as a
 * refresh that did not succeed.
 */

import { transformSync } from 'esbuild'

import { LOCK_SCRIPT } from '../internal/refreshLockPage'
import { Origin } from './_lockHarness'

const TAIL = 'https://app.example.com/api/auth/client-refresh'
const DONE = `@bymax-one/nest-auth:refreshed:${TAIL}`
const STARTED = `@bymax-one/nest-auth:started:${TAIL}`
const PLAIN = '/api/auth/silent-refresh?plain=1&redirect=%2Fdashboard'

const minified = transformSync(LOCK_SCRIPT, { minify: true }).code

type Step = { delay: number; status: number; retryAfter?: string; upstreamFails?: boolean }

/** What the upstream does, and the status the route hands the page for it. */
const ANSWERS: ReadonlyArray<readonly [string, Omit<Step, 'delay'>, number]> = [
  ['a refused upstream', { status: 401 }, 401],
  ['a throttled upstream with Retry-After', { status: 429, retryAfter: '7' }, 429],
  ['an upstream outage (503)', { status: 503 }, 503],
  ['an upstream gateway timeout (504)', { status: 504 }, 504],
  ['an upstream request that throws', { status: 200, upstreamFails: true }, 502]
]

describe.each([
  ['as served', LOCK_SCRIPT],
  ['minified', minified]
])('the script against the real client refresh route, %s', (_label, script) => {
  beforeEach(() => jest.useFakeTimers())
  afterEach(() => jest.useRealTimers())

  const elapse = (ms: number): Promise<void> => jest.advanceTimersByTimeAsync(ms)

  it.each(ANSWERS)(
    'sends the tab to the plain route and keeps the lock until it navigates, on %s',
    async (_name, step, expected) => {
      const origin = new Origin()
      origin.viaHandler = true
      origin.script = [
        { delay: 100, ...step },
        { delay: 100, ...step }
      ]
      const tabs = [
        origin.tab({ script, navigationMs: 1_000 }),
        origin.tab({ script, navigationMs: 1_000 })
      ]
      tabs.forEach((tab) => tab.run())
      await elapse(500)
      expect(origin.answered).toEqual([expected])
      expect(tabs[0]?.replaced).toEqual([PLAIN])
      expect(tabs[1]?.replaced).toEqual([])
      expect(origin.refreshes).toBe(1)
      expect(origin.storage.has(DONE)).toBe(false)
      expect(origin.storage.has(STARTED)).toBe(false)
      await elapse(1_000)
      expect(origin.refreshes).toBe(2)
      expect(origin.answered).toEqual([expected, expected])
      expect(tabs[1]?.replaced).toEqual([PLAIN])
    }
  )

  it.each([401, 429])(
    'does not present for a spent attempt in a waiting tab, which ends on the plain route after %i',
    async (status) => {
      const origin = new Origin()
      origin.viaHandler = true
      origin.script = [
        { delay: 500, status, ...(status === 429 ? { retryAfter: '7' } : {}) },
        { delay: 100, status, ...(status === 429 ? { retryAfter: '7' } : {}) }
      ]
      const holder = origin.tab({ script, navigationMs: 1_000 })
      const waiter = origin.tab({ script, navigationMs: 1_000 })
      holder.run()
      await elapse(100)
      waiter.run()
      await elapse(700)
      expect(holder.replaced).toEqual([PLAIN])
      expect(origin.sent.map((s) => s.tab)).toEqual([1])
      expect(waiter.replaced).toEqual([])
      await elapse(1_500)
      expect(origin.sent.map((s) => s.tab)).toEqual([1, 2])
      expect(origin.answered).toEqual([status, status])
      expect(waiter.replaced).toEqual([PLAIN])
    }
  )

  it('ignores an extra presentation answered 503 while the holder request is open', async () => {
    const origin = new Origin()
    origin.viaHandler = true
    origin.script = [
      { delay: 2_500, status: 200 },
      { delay: 100, status: 503 }
    ]
    const holder = origin.tab({ script, grace: 3 })
    const hedger = origin.tab({ script, grace: 3 })
    holder.run()
    hedger.run()
    await elapse(2_000)
    expect(origin.sent.map((s) => s.tab)).toEqual([1, 2])
    expect(origin.answered).toEqual([503])
    expect(hedger.replaced).toEqual([])
    expect(holder.replaced).toEqual([])
    await elapse(700)
    expect(origin.answered).toEqual([503, 200])
    expect(holder.replaced).toEqual(['/dashboard'])
    expect(hedger.replaced).toEqual(['/dashboard'])
  })
})
