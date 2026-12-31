/**
 * @fileoverview How a waiting tab learns of the other tabs' records when no `storage` event reaches
 * it: the attempt of the holder, and a success, are both read again on a timer. The records are
 * written straight into the shared storage of the test origin, which delivers no event.
 */

import { transformSync } from 'esbuild'

import { LOCK_SCRIPT, RECHECK_MS } from '../internal/refreshLockPage'
import { Origin } from './_lockHarness'

const TAIL = 'https://app.example.com/api/auth/client-refresh'
const LOCK = `@bymax-one/nest-auth:refresh:${TAIL}`
const DONE = `@bymax-one/nest-auth:refreshed:${TAIL}`
const STARTED = `@bymax-one/nest-auth:started:${TAIL}`
const OK = (delay: number): { delay: number; status: number } => ({ delay, status: 200 })
const REFUSED = (delay: number): { delay: number; status: number } => ({ delay, status: 401 })
const NEVER = { delay: Infinity, status: 200 }

const minified = transformSync(LOCK_SCRIPT, { minify: true }).code

describe.each([
  ['as served', LOCK_SCRIPT],
  ['minified', minified]
])('a waiting tab that receives no storage event, %s', (_label, script) => {
  beforeEach(() => jest.useFakeTimers())
  afterEach(() => jest.useRealTimers())

  const elapse = (ms: number): Promise<void> => jest.advanceTimersByTimeAsync(ms)
  /** A tab that waits for a lock another document holds, with the holder's record still to come. */
  const waiting = (origin: Origin): ReturnType<Origin['tab']> => {
    origin.hold(LOCK)
    const tab = origin.tab({ script, grace: 30 })
    tab.run()
    return tab
  }

  it('hedges once, ten seconds after a record written after its first read', async () => {
    const origin = new Origin()
    origin.script = [OK(100)]
    const tab = waiting(origin)
    await elapse(2_500)
    origin.storage.set(STARTED, `attempt ${Date.now()}`)
    await elapse(9_900)
    expect(origin.sent).toHaveLength(0)
    await elapse(200)
    expect(origin.sent).toHaveLength(1)
    expect(tab.replaced).toEqual(['/dashboard'])
  })

  it('hedges at the same moment when it was written between two reads', async () => {
    const origin = new Origin()
    origin.script = [OK(100)]
    waiting(origin)
    await elapse(RECHECK_MS / 2)
    origin.storage.set(STARTED, `attempt ${Date.now()}`)
    await elapse(9_900)
    expect(origin.sent).toHaveLength(0)
    await elapse(200)
    expect(origin.sent).toHaveLength(1)
  })

  it('leaves for the destination within a second of a success written without an event', async () => {
    const origin = new Origin()
    const tab = waiting(origin)
    await elapse(500)
    origin.storage.set(DONE, String(Date.now()))
    expect(tab.replaced).toEqual([])
    await elapse(RECHECK_MS + 100)
    expect(tab.replaced).toEqual(['/dashboard'])
    expect(origin.sent).toHaveLength(0)
  })

  it('reads again a record dated in the future, and hedges ten seconds after its date', async () => {
    const origin = new Origin()
    origin.script = [OK(100)]
    waiting(origin)
    await elapse(1_500)
    origin.storage.set(STARTED, `attempt ${Date.now() + 5_000}`)
    await elapse(14_900)
    expect(origin.sent).toHaveLength(0)
    await elapse(200)
    expect(origin.sent).toHaveLength(1)
  })

  it.each([
    ['in flight', NEVER],
    ['refused', REFUSED(100)]
  ])(
    'makes no second presentation for one attempt while the first is %s',
    async (_state, first) => {
      const origin = new Origin()
      origin.script = [first, OK(100)]
      waiting(origin)
      await elapse(500)
      origin.storage.set(STARTED, `attempt ${Date.now()}`)
      await elapse(60_000)
      expect(origin.sent).toHaveLength(1)
    }
  )

  it('makes no presentation for a record older than the span in which one is allowed', async () => {
    const origin = new Origin()
    origin.script = [OK(100)]
    waiting(origin)
    await elapse(500)
    origin.storage.set(STARTED, `attempt ${Date.now() - 29_000}`)
    await elapse(30_000)
    expect(origin.sent).toHaveLength(0)
  })

  it('keeps one timer while it waits and none after it has left', async () => {
    const origin = new Origin()
    const tab = waiting(origin)
    await elapse(3_000)
    expect(jest.getTimerCount()).toBe(1)
    origin.storage.set(DONE, String(Date.now()))
    await elapse(RECHECK_MS + 100)
    expect(tab.replaced).toEqual(['/dashboard'])
    expect(jest.getTimerCount()).toBe(0)
  })

  it('leaves within a second of a success written without an event while a record is pending', async () => {
    const origin = new Origin()
    origin.script = [OK(100)]
    const tab = waiting(origin)
    await elapse(500)
    origin.storage.set(STARTED, `attempt ${Date.now()}`)
    await elapse(1_500)
    origin.storage.set(DONE, String(Date.now()))
    await elapse(RECHECK_MS + 100)
    expect(tab.replaced).toEqual(['/dashboard'])
    expect(origin.sent).toHaveLength(0)
  })

  it('makes no presentation for a record with no id', async () => {
    const origin = new Origin()
    origin.script = [OK(100)]
    waiting(origin)
    await elapse(500)
    origin.storage.set(STARTED, ` ${Date.now()}`)
    await elapse(30_000)
    expect(origin.sent).toHaveLength(0)
  })

  it('makes no presentation when the record becomes unreadable before the hedge lock is granted', async () => {
    const origin = new Origin()
    origin.script = [OK(100)]
    origin.grantDelay = 2_000
    waiting(origin)
    await elapse(500)
    origin.storage.set(STARTED, `attempt ${Date.now()}`)
    await elapse(10_500)
    origin.storage.set(STARTED, 'attempt unreadable')
    await elapse(5_000)
    expect(origin.sent).toHaveLength(0)
  })

  it('has no timer left once its own request has succeeded', async () => {
    const origin = new Origin()
    origin.script = [OK(1_500)]
    const tab = origin.tab({ script, grace: 30 })
    tab.run()
    await elapse(1_000)
    expect(jest.getTimerCount()).toBeGreaterThan(0)
    await elapse(600)
    expect(tab.replaced).toEqual(['/dashboard'])
    expect(jest.getTimerCount()).toBe(0)
  })

  it('keeps one timer when a storage event that is no success reaches it', async () => {
    const origin = new Origin()
    const tab = waiting(origin)
    await elapse(500)
    const before = jest.getTimerCount()
    origin.writeAnnounced(DONE, '1')
    await elapse(1)
    expect(jest.getTimerCount()).toBe(before)
    expect(tab.replaced).toEqual([])
  })

  it('stays where it is when an event reaches it after it has left', async () => {
    const origin = new Origin()
    const tab = waiting(origin)
    await elapse(500)
    origin.storage.set(DONE, String(Date.now()))
    await elapse(RECHECK_MS + 100)
    expect(tab.replaced).toEqual(['/dashboard'])
    origin.writeAnnounced(DONE, '1')
    await elapse(1)
    expect(tab.replaced).toEqual(['/dashboard'])
    expect(jest.getTimerCount()).toBe(0)
  })
})
