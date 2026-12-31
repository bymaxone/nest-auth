/**
 * @fileoverview A page that refreshes through the client's lock while the served script has an
 * extra presentation in flight. The served script runs in tabs of one origin, the client's
 * `underRefreshLock` runs in a page of the same origin, and the server is a model of the rotation:
 * a live token, a single-use grace pointer for the token it replaced that is honoured only while
 * its successor is still live, and a family revoked by any other presentation.
 */

import { transformSync } from 'esbuild'

import { installPage, uninstallPage } from '../../client/__tests__/fakeBrowser'
import { underRefreshLock } from '../../client/refreshLock'
import { LOCK_SCRIPT } from '../internal/refreshLockPage'
import { Origin } from './_lockHarness'

const ENDPOINT = 'https://app.example.com/api/auth/client-refresh'
const minified = transformSync(LOCK_SCRIPT, { minify: true }).code

/** The server's rotation of one refresh token family, and the cookie jar of the browser. */
class Rotation {
  jar = 'rt0'
  live: string | null = 'rt0'
  readonly grace = new Map<string, string>()
  private counter = 0
  reuses = 0
  graces = 0
  rotations = 0
  /** The tab of each request, in the order the server saw them. */
  readonly arrivals: number[] = []

  /** How long each tab's request takes to reach the server, and to come back. */
  constructor(
    private readonly transit: Record<number, number>,
    private readonly answer: Record<number, number>
  ) {}

  /** One refresh request: the cookie is read when it is sent and written when the answer lands. */
  async exchange(tab: number): Promise<{ ok: boolean; status: number }> {
    const sent = this.jar
    await new Promise<void>((resolve) => setTimeout(resolve, this.transit[tab] ?? 0))
    this.arrivals.push(tab)
    const answer = this.present(sent)
    await new Promise<void>((resolve) => setTimeout(resolve, this.answer[tab] ?? 0))
    if (answer !== null) this.jar = answer
    return { ok: answer !== null, status: answer === null ? 401 : 200 }
  }

  private present(token: string): string | null {
    if (this.live !== null && token === this.live) {
      const next = `rt${++this.counter}`
      this.grace.set(token, next)
      this.live = next
      this.rotations++
      return next
    }
    const recovered = this.grace.get(token)
    if (recovered !== undefined && recovered === this.live) {
      this.grace.delete(token)
      this.graces++
      return recovered
    }
    this.live = null
    this.reuses++
    return null
  }
}

describe.each([
  ['as served', LOCK_SCRIPT],
  ['minified', minified]
])('a client refresh queued behind the served script, %s', (_label, script) => {
  beforeEach(() => jest.useFakeTimers())
  afterEach(() => {
    uninstallPage()
    jest.useRealTimers()
  })

  const elapse = (ms: number): Promise<void> => jest.advanceTimersByTimeAsync(ms)

  /**
   * The holder presents at 0 and its answer lands at 1.7 s. A client page queues for the lock
   * before the waiting tab, which makes its one extra presentation at 1.5 s; that request reaches
   * the server at 1.9 s.
   */
  function scene(options: { holderCloses?: boolean } = {}): {
    server: Rotation
    client: Promise<{ ok: boolean; status: number }>
    holder: ReturnType<Origin['tab']>
    waiter: ReturnType<Origin['tab']>
    origin: Origin
  } {
    const origin = new Origin()
    const server = new Rotation({ 1: 0, 2: 400 }, { 1: 1_700, 2: 0, 3: 0 })
    origin.exchange = (tab) => server.exchange(tab)
    installPage(origin.clientLocks(), 'https://app.example.com/dash')
    const holder = origin.tab({ script, grace: 3 })
    const waiter = origin.tab({ script, grace: 3 })
    holder.run()
    if (options.holderCloses === true) setTimeout(() => holder.close(), 1_600)
    const client = underRefreshLock(
      ENDPOINT,
      30_000,
      () => server.exchange(3),
      () => ({ ok: false, status: 0 })
    )
    waiter.run()
    return { server, client, holder, waiter, origin }
  }

  it('keeps the session when the client queued ahead of the tab that made the extra presentation', async () => {
    const { server, client } = scene()

    await elapse(5_000)

    expect(server.arrivals).toEqual([1, 2, 3])
    expect(await client).toEqual({ ok: true, status: 200 })
    expect(server.reuses).toBe(0)
    expect(server.live).not.toBeNull()
  })

  it('keeps the session when the holder is closed while the extra presentation is in flight', async () => {
    const { server, client } = scene({ holderCloses: true })

    await elapse(5_000)

    expect(server.arrivals).toEqual([1, 2, 3])
    expect(await client).toEqual({ ok: true, status: 200 })
    expect(server.reuses).toBe(0)
    expect(server.live).not.toBeNull()
  })
})
