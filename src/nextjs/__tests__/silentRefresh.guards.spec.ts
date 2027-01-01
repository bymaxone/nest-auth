/**
 * @fileoverview The guards of the served refresh-lock script, one case each: a guard that nothing
 * in the suite fails without is a guard nobody can tell from dead code. The script runs as served
 * and minified against tabs of one origin, with a refresh endpoint the test scripts.
 */

import { transformSync } from 'esbuild'

import { LOCK_SCRIPT, buildRefreshLockPage } from '../internal/refreshLockPage'
import { Origin } from './_lockHarness'

const TAIL = 'https://app.example.com/api/auth/client-refresh'
const LOCK = `@bymax-one/nest-auth:refresh:${TAIL}`
const DONE = `@bymax-one/nest-auth:refreshed:${TAIL}`
const STARTED = `@bymax-one/nest-auth:started:${TAIL}`
const HEDGED = `@bymax-one/nest-auth:hedged:${TAIL}`
const PLAIN = '/api/auth/silent-refresh?plain=1&redirect=%2Fdashboard'
const NEVER = { delay: Infinity, status: 200 }
const OK = (delay: number): { delay: number; status: number } => ({ delay, status: 200 })
const REFUSED = (delay: number): { delay: number; status: number } => ({ delay, status: 401 })

const minified = transformSync(LOCK_SCRIPT, { minify: true }).code

describe.each([
  ['as served', LOCK_SCRIPT],
  ['minified', minified]
])('the guards of the served script, %s', (_label, script) => {
  beforeEach(() => jest.useFakeTimers())
  afterEach(() => jest.useRealTimers())

  const tabs = (origin: Origin, count: number, grace = 30): ReturnType<Origin['tab']>[] =>
    Array.from({ length: count }, () => origin.tab({ script, grace }))
  const elapse = async (ms: number): Promise<void> => {
    for (let left = ms; left > 0; left -= 250)
      await jest.advanceTimersByTimeAsync(Math.min(250, left))
  }
  const senders = (origin: Origin): number[] => origin.sent.map((s) => s.tab)

  describe('the extra presentation of a waiting tab', () => {
    it('is made once for an attempt, whoever arrives after it was refused', async () => {
      const origin = new Origin()
      origin.script = [NEVER, REFUSED(100)]
      const [holder, waiter, late] = tabs(origin, 3)
      holder?.run()
      waiter?.run()
      await elapse(15_000)
      late?.run()
      await elapse(10_000)
      expect(senders(origin)).toEqual([1, 2])
    })

    it('is not made when the attempt cannot be marked as spent', async () => {
      const origin = new Origin()
      origin.failWrite = (key) => key === HEDGED
      origin.script = [NEVER, OK(100)]
      const [holder, waiter] = tabs(origin, 2)
      holder?.run()
      waiter?.run()
      await elapse(25_000)
      expect(senders(origin)).toEqual([1])
    })

    it('is not made by a tab that became the holder while the lock was being granted', async () => {
      const origin = new Origin()
      origin.grantDelay = 1_000
      origin.script = [NEVER, REFUSED(100), OK(100)]
      const [holder, hedger] = tabs(origin, 2)
      holder?.run()
      hedger?.run()
      await elapse(10_500)
      holder?.close()
      await elapse(5_000)
      expect(senders(origin)).toEqual([1, 2])
      expect(hedger?.replaced).toEqual([PLAIN])
    })

    it('is not made by the tab that holds the lock when its own timer runs out', async () => {
      const origin = new Origin()
      origin.script = [NEVER, NEVER, OK(100)]
      const [first, second] = tabs(origin, 2)
      first?.run()
      second?.run()
      await elapse(2_000)
      first?.close()
      await elapse(20_000)
      expect(senders(origin)).toEqual([1, 2])
    })

    it('is not made while another tab holds the lock of the attempt', async () => {
      const origin = new Origin()
      origin.script = [NEVER, OK(100)]
      const [holder, waiter] = tabs(origin, 2)
      holder?.run()
      waiter?.run()
      await elapse(500)
      const id = (origin.storage.get(STARTED) ?? '').split(' ')[0] ?? ''
      const release = origin.hold(`${LOCK}:hedge:${id}`)
      await elapse(12_000)
      expect(senders(origin)).toEqual([1])
      release()
    })

    it('is not tried by a tab that holds the lock, which leaves it to a waiter', async () => {
      const origin = new Origin()
      origin.grantDelay = 1_000
      origin.script = [NEVER, NEVER, OK(100)]
      const [first, holder, waiter] = tabs(origin, 3)
      first?.run()
      holder?.run()
      await elapse(2_000)
      first?.close()
      await elapse(9_000)
      waiter?.run()
      await elapse(3_000)
      expect(senders(origin)).toEqual([1, 2, 3])
      expect(waiter?.replaced).toEqual(['/dashboard'])
    })

    it('is not made for an attempt that another holder replaced while the lock was being granted', async () => {
      const origin = new Origin()
      origin.grantDelay = 1_000
      origin.script = [NEVER, OK(100)]
      const [holder, hedger] = tabs(origin, 2)
      holder?.run()
      hedger?.run()
      await elapse(10_200)
      origin.storage.set(STARTED, `other ${Date.now()}`)
      await elapse(3_000)
      expect(senders(origin)).toEqual([1])
      expect(hedger?.replaced).toEqual([])
    })

    it('is not made before one and a half seconds, however small the window', async () => {
      const origin = new Origin()
      origin.script = [NEVER, OK(10)]
      const [holder, waiter] = tabs(origin, 2, 3)
      holder?.run()
      waiter?.run()
      await elapse(1_400)
      expect(senders(origin)).toEqual([1])
      await elapse(200)
      expect(senders(origin)).toEqual([1, 2])
    })

    it('is not made after the answer of the holder came in during the lock grant', async () => {
      const origin = new Origin()
      origin.grantDelay = 1_000
      origin.script = [OK(10_500), OK(100)]
      const [holder, waiter] = tabs(origin, 2)
      holder?.run()
      waiter?.run()
      await elapse(13_000)
      expect(senders(origin)).toEqual([1])
      expect(waiter?.replaced).toEqual(['/dashboard'])
    })

    it('is requested once however many records and events a waiter sees before the time comes', async () => {
      const origin = new Origin()
      origin.script = [REFUSED(1_000), NEVER, OK(100)]
      const [first, holder, waiter] = tabs(origin, 3)
      first?.run()
      holder?.run()
      waiter?.run()
      await elapse(12_000)
      const id = (origin.storage.get(STARTED) ?? '').split(' ')[0] ?? ''
      expect(id).not.toBe('')
      expect(origin.names.filter((n) => n === `${LOCK}:hedge:${id}`)).toHaveLength(1)
    })
  })

  describe('a tab that is leaving, and lock requests that are rejected', () => {
    it('is not sent through the plain route a second time after it left with a success', async () => {
      const origin = new Origin()
      origin.script = [REFUSED(12_000), OK(100)]
      const [holder, waiter] = tabs(origin, 2)
      holder?.run()
      waiter?.run()
      await elapse(14_000)
      expect(waiter?.replaceCalls).toEqual(['/dashboard'])
      expect(holder?.replaceCalls).toEqual(['/dashboard'])
    })

    it('does not ask for the extra presentation from a tab that is already leaving', async () => {
      const origin = new Origin()
      origin.rejectLock = (name, tab) => tab === 1 && name === LOCK
      origin.script = [NEVER]
      const [leaving, holder] = tabs(origin, 2)
      leaving?.run()
      holder?.run()
      await elapse(15_000)
      expect(leaving?.replaceCalls).toEqual([PLAIN])
      expect(origin.names.filter((n) => n.includes(':hedge:'))).toEqual([])
    })

    it('goes to the plain route when its request for the lock is rejected', async () => {
      const origin = new Origin()
      origin.rejectLock = (name) => name === LOCK
      const [tab] = tabs(origin, 1)
      tab?.run()
      await elapse(100)
      expect(tab?.replaceCalls).toEqual([PLAIN])
      expect(origin.sent).toEqual([])
    })

    it('survives a rejected request for the hedge lock', async () => {
      const origin = new Origin()
      origin.rejectLock = (name) => name.includes(':hedge:')
      origin.script = [NEVER, OK(100)]
      const [holder, waiter] = tabs(origin, 2)
      holder?.run()
      waiter?.run()
      await elapse(12_000)
      expect(origin.caught.some((n) => n.includes(':hedge:'))).toBe(true)
      expect(senders(origin)).toEqual([1])
    })
  })

  describe('the request itself', () => {
    it('is a POST with the cookies, answered only by a body and never followed to a redirect', async () => {
      const origin = new Origin()
      const [tab] = tabs(origin, 1)
      tab?.run()
      await elapse(100)
      expect(origin.inits).toEqual([
        { method: 'POST', credentials: 'same-origin', redirect: 'error' }
      ])
    })

    it.each([
      ['a protocol-relative URL', '//evil.example.com/refresh'],
      ['an absolute URL', 'https://evil.example.com/refresh'],
      ['a relative path', 'api/auth/client-refresh']
    ])('is not sent to %s', async (_name, endpoint) => {
      const origin = new Origin()
      const tab = origin.tab({ script, grace: 30, endpoint })
      tab.run()
      await elapse(100)
      expect(origin.sent).toEqual([])
      expect(origin.names).toEqual([])
      expect(tab.replaceCalls).toEqual([PLAIN])
    })
  })

  describe('an attempt that is lost while another tab answers for it', () => {
    it('is not presented again while the extra presentation of a waiter is in flight, after a refusal', async () => {
      const origin = new Origin()
      origin.script = [REFUSED(11_000), OK(5_000), OK(100)]
      const [holder, hedger] = tabs(origin, 2)
      holder?.run()
      hedger?.run()
      await elapse(11_500)
      holder?.close()
      await elapse(2_500)
      expect(origin.sent.map((s) => s.at - origin.sent[0]!.at)).toEqual([0, 10_000])
      await elapse(2_500)
      expect(hedger?.replaced).toEqual(['/dashboard'])
      expect(senders(origin)).toEqual([1, 2])
    })

    it('presents once more, after the extra presentation settled, when that one was refused too', async () => {
      const origin = new Origin()
      origin.script = [REFUSED(11_000), REFUSED(5_000), OK(100)]
      const [holder, hedger] = tabs(origin, 2)
      holder?.run()
      hedger?.run()
      await elapse(11_500)
      holder?.close()
      await elapse(2_500)
      expect(senders(origin)).toEqual([1, 2])
      await elapse(2_500)
      expect(senders(origin)).toEqual([1, 2, 2])
      expect(hedger?.replaced).toEqual(['/dashboard'])
    })

    it('keeps the attempt on record until the extra presentation is over', async () => {
      const origin = new Origin()
      origin.script = [REFUSED(11_000), OK(5_000)]
      const [holder, hedger] = tabs(origin, 2)
      holder?.run()
      hedger?.run()
      await elapse(12_000)
      expect(origin.storage.has(STARTED)).toBe(true)
      expect(hedger?.replaced).toEqual([])
    })

    it('waits for the extra presentation after the system clock stepped back', async () => {
      const origin = new Origin()
      origin.script = [NEVER, OK(5_000), OK(100)]
      const [holder, hedger] = tabs(origin, 2)
      holder?.run()
      hedger?.run()
      await elapse(11_000)
      jest.setSystemTime(Date.now() - 20_000)
      holder?.close()
      await elapse(3_500)
      expect(senders(origin)).toEqual([1, 2])
      await elapse(1_000)
      expect(hedger?.replaced).toEqual(['/dashboard'])
    })

    it('does not arm a timer for a record dated in the future', async () => {
      const pending = async (record?: string): Promise<number> => {
        const origin = new Origin()
        if (record !== undefined) origin.storage.set(STARTED, record)
        origin.hold(LOCK)
        const [waiter] = tabs(origin, 1)
        waiter?.run()
        await elapse(1_000)
        return jest.getTimerCount()
      }
      const without = await pending()
      jest.clearAllTimers()
      const dated = await pending(`old ${Date.now() + 10 ** 10}`)
      expect(dated).toBe(without)
    })
  })

  it('leaves exactly the success time in storage after a success', async () => {
    const origin = new Origin()
    const [tab] = tabs(origin, 1)
    tab?.run()
    await elapse(100)
    expect([...origin.storage.keys()]).toEqual([DONE])
  })
})

describe('the page', () => {
  const input = {
    destination: '/a?x=1&y="2"<b>\'c\'',
    endpoint: '/api/auth/client-refresh',
    scriptUrl: '?script=refresh-lock',
    graceWindowSeconds: 30
  } as const

  it.each([
    ['an ampersand', '&amp;y='],
    ['a double quote', '&quot;2&quot;'],
    ['a less-than sign', '&lt;b&gt;'],
    ['a single quote', '&#39;c&#39;']
  ])('escapes %s in an attribute', (_name, escaped) => {
    const html = buildRefreshLockPage(input)
    expect(/data-destination="([^"]*)"/.exec(html)?.[1]).toContain(escaped)
  })

  it('is one document: the title, a refresh to the plain route with and without script, and the script', () => {
    const plain = '?plain=1&amp;redirect=%2Fdashboard%3Fa%3D1'
    expect(
      buildRefreshLockPage({
        destination: '/dashboard?a=1',
        endpoint: '/api/auth/client-refresh',
        scriptUrl: '?script=refresh-lock',
        graceWindowSeconds: 30
      })
    ).toBe(
      '<!doctype html><html><head><meta charset="utf-8"><title>Restoring your session</title>' +
        `<noscript><meta http-equiv="refresh" content="0;url=${plain}"></noscript>` +
        `<meta http-equiv="refresh" content="60;url=${plain}">` +
        '</head><body>' +
        '<script async src="?script=refresh-lock" data-destination="/dashboard?a=1" ' +
        'data-endpoint="/api/auth/client-refresh" data-grace="30"></script>' +
        '</body></html>'
    )
  })
})
