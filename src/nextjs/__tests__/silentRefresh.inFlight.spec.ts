/**
 * @fileoverview What a tab does with a recorded success while its own refresh request is in
 * flight: a success that is not the answer to its own presentation cannot take it away, because
 * the answer carries the cookie the browser keeps. The served script runs against tabs of one
 * origin, with a refresh endpoint the test scripts and a storage that reaches one tab late.
 */

import { transformSync } from 'esbuild'

import { LOCK_SCRIPT } from '../internal/refreshLockPage'
import { Origin } from './_lockHarness'

const TAIL = 'https://app.example.com/api/auth/client-refresh'
const DONE = `@bymax-one/nest-auth:refreshed:${TAIL}`
const STARTED = `@bymax-one/nest-auth:started:${TAIL}`
const LOCK = `@bymax-one/nest-auth:refresh:${TAIL}`
const OK = (delay: number): { delay: number; status: number } => ({ delay, status: 200 })
const NEVER = { delay: Infinity, status: 200 }
const REFUSED = (delay: number): { delay: number; status: number } => ({ delay, status: 401 })

const minified = transformSync(LOCK_SCRIPT, { minify: true }).code

describe.each([
  ['as served', LOCK_SCRIPT],
  ['minified', minified]
])('a tab with its own refresh request in flight, %s', (_label, script) => {
  beforeEach(() => jest.useFakeTimers())
  afterEach(() => jest.useRealTimers())

  const elapse = (ms: number): Promise<void> => jest.advanceTimersByTimeAsync(ms)

  it('stays for the answer when the success of the holder before it becomes visible late', async () => {
    const origin = new Origin()
    origin.script = [OK(300), OK(300)]
    const first = origin.tab({ script, grace: 30 })
    const second = origin.tab({ script, grace: 30 })
    origin.lag(2, DONE)
    first.run()
    second.run()
    await elapse(350)
    expect(first.replaced).toEqual(['/dashboard'])
    expect(origin.sent.map((s) => s.tab)).toEqual([1, 2])
    origin.catchUp(2, DONE)
    await elapse(200)
    expect(second.replaced).toEqual([])
    await elapse(200)
    expect(second.replaced).toEqual(['/dashboard'])
    expect(origin.storage.get(DONE)?.split(' ')).toHaveLength(2)
  })

  it('stays for the answer when the late record is found by the timed read, not by an event', async () => {
    const origin = new Origin()
    origin.script = [OK(300), OK(1_800)]
    const first = origin.tab({ script, grace: 30 })
    const second = origin.tab({ script, grace: 30 })
    origin.lag(2, DONE)
    first.run()
    second.run()
    await elapse(350)
    expect(origin.sent.map((s) => s.tab)).toEqual([1, 2])
    origin.catchUp(2, DONE, false)
    await elapse(1_200)
    expect(first.replaced).toEqual(['/dashboard'])
    expect(second.replaced).toEqual([])
    await elapse(800)
    expect(second.replaced).toEqual(['/dashboard'])
  })

  it('leaves when the extra presentation of its own attempt succeeds, with its own answer pending', async () => {
    const origin = new Origin()
    origin.script = [NEVER, OK(100)]
    const holder = origin.tab({ script, grace: 30 })
    const waiter = origin.tab({ script, grace: 30 })
    holder.run()
    waiter.run()
    await elapse(10_400)
    expect(origin.sent.map((s) => s.tab)).toEqual([1, 2])
    expect(holder.replaced).toEqual(['/dashboard'])
    expect(waiter.replaced).toEqual(['/dashboard'])
  })

  it('does not leave on the success of the holder while its own extra presentation is in flight', async () => {
    const origin = new Origin()
    origin.script = [OK(1_700), OK(500)]
    const holder = origin.tab({ script, grace: 3 })
    const hedger = origin.tab({ script, grace: 3 })
    holder.run()
    hedger.run()
    await elapse(1_550)
    expect(origin.sent.map((s) => s.tab)).toEqual([1, 2])
    await elapse(300)
    expect(holder.replaced).toEqual(['/dashboard'])
    expect(hedger.replaced).toEqual([])
    await elapse(300)
    expect(hedger.replaced).toEqual(['/dashboard'])
  })

  it('goes on waiting after its extra presentation is refused, and leaves on the success it missed', async () => {
    const origin = new Origin()
    origin.script = [NEVER, { delay: 100, status: 401 }]
    const holder = origin.tab({ script, grace: 3 })
    const hedger = origin.tab({ script, grace: 3 })
    holder.run()
    hedger.run()
    await elapse(1_700)
    expect(origin.sent.map((s) => s.tab)).toEqual([1, 2])
    expect(hedger.replaced).toEqual([])
    origin.writeAnnounced(DONE, `x ${Date.now()}`)
    await elapse(100)
    expect(hedger.replaced).toEqual(['/dashboard'])
  })

  it('leaves for the destination, not the plain route, when its extra presentation is refused after a success', async () => {
    const origin = new Origin()
    origin.script = [OK(1_700), REFUSED(500)]
    const holder = origin.tab({ script, grace: 3 })
    const hedger = origin.tab({ script, grace: 3 })
    holder.run()
    hedger.run()
    await elapse(1_900)
    expect(holder.replaced).toEqual(['/dashboard'])
    expect(hedger.replaced).toEqual([])
    await elapse(400)
    expect(hedger.replaced).toEqual(['/dashboard'])
  })

  it('makes no extra presentation from a tab that left before the lock for it was granted', async () => {
    const origin = new Origin()
    origin.script = [NEVER, OK(100)]
    origin.grantDelay = 400
    const holder = origin.tab({ script, grace: 3 })
    const hedger = origin.tab({ script, grace: 3, navigationMs: 5_000 })
    holder.run()
    hedger.run()
    await elapse(10)
    origin.lag(2, STARTED)
    await elapse(1_590)
    origin.writeAnnounced(DONE, `earlier ${Date.now()}`)
    await elapse(1_000)
    expect(hedger.replaced).toEqual(['/dashboard'])
    expect(origin.sent.map((s) => s.tab)).toEqual([1])
  })

  it('makes no presentation from a tab that left before it was granted the main lock', async () => {
    const origin = new Origin()
    origin.script = [NEVER, OK(100)]
    origin.failWrite = (key) => key === DONE
    const holder = origin.tab({ script, grace: 3 })
    const hedger = origin.tab({ script, grace: 3, navigationMs: 5_000 })
    holder.run()
    hedger.run()
    await elapse(1_700)
    expect(origin.sent.map((s) => s.tab)).toEqual([1, 2])
    expect(hedger.replaced).toEqual(['/dashboard'])
    holder.close()
    await elapse(1_000)
    expect(origin.sent.map((s) => s.tab)).toEqual([1, 2])
    expect(origin.names.filter((n) => n === LOCK)).toHaveLength(2)
  })

  it('leaves for the destination on a success of another attempt recorded before its own refusal', async () => {
    const origin = new Origin()
    origin.script = [REFUSED(500)]
    const tab = origin.tab({ script, grace: 30 })
    tab.run()
    await elapse(300)
    origin.writeAnnounced(DONE, `other ${Date.now()}`)
    await elapse(100)
    expect(tab.replaced).toEqual([])
    await elapse(300)
    expect(tab.replaced).toEqual(['/dashboard'])
  })

  it.each([
    ['refused', { delay: 400, status: 401 }],
    ['failing', { delay: 400, status: 200, fails: true }]
  ])(
    'leaves without a request of its own when its %s extra presentation ends after the success of the holder',
    async (_kind, step) => {
      const origin = new Origin()
      origin.script = [OK(1_700), step]
      const holder = origin.tab({ script, grace: 3, navigationMs: 5_000 })
      const hedger = origin.tab({ script, grace: 3 })
      holder.run()
      hedger.run()
      await elapse(1_850)
      expect(holder.replaced).toEqual(['/dashboard'])
      expect(hedger.replaced).toEqual([])
      await elapse(100)
      expect(hedger.replaced).toEqual(['/dashboard'])
      expect(origin.sent.map((s) => s.tab)).toEqual([1, 2])
    }
  )

  it.each([
    ['refused', { delay: 400, status: 401 }],
    ['failing', { delay: 400, status: 200, fails: true }]
  ])(
    'leaves when its %s extra presentation ends after a success while the holder keeps the lock',
    async (_kind, step) => {
      const origin = new Origin()
      origin.script = [NEVER, step]
      const holder = origin.tab({ script, grace: 3 })
      const hedger = origin.tab({ script, grace: 3 })
      holder.run()
      hedger.run()
      await elapse(1_700)
      expect(origin.sent.map((s) => s.tab)).toEqual([1, 2])
      origin.writeAnnounced(DONE, `x ${Date.now()}`)
      await elapse(100)
      expect(hedger.replaced).toEqual([])
      await elapse(200)
      expect(hedger.replaced).toEqual(['/dashboard'])
      expect(origin.sent.map((s) => s.tab)).toEqual([1, 2])
    }
  )

  it('holds a tab that loads after the success while the extra presentation of another is undecided', async () => {
    const origin = new Origin()
    origin.script = [OK(1_800), { delay: 4_000, status: 401 }]
    const holder = origin.tab({ script, grace: 3 })
    const hedger = origin.tab({ script, grace: 3 })
    holder.run()
    hedger.run()
    await elapse(2_500)
    expect(holder.replaced).toEqual(['/dashboard'])
    expect(origin.sent.map((s) => s.tab)).toEqual([1, 2])
    const late = origin.tab({ script, grace: 3 })
    late.run()
    await elapse(2_000)
    expect(late.replaced).toEqual([])
    expect(origin.sent.map((s) => s.tab)).toEqual([1, 2])
    await elapse(2_000)
    expect(late.replaced).toEqual(['/dashboard'])
    expect(origin.sent.map((s) => s.tab)).toEqual([1, 2, 3])
  })
})
