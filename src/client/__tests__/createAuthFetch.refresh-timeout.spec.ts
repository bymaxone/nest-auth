/**
 * The cookie-mode refresh of `createAuthFetch` is bounded by the configured `timeout`.
 *
 * Every request that needs a refresh joins one single-flight promise, so a refresh that never
 * answers would hold all of them. A refresh that outlives the timeout is an unreachable one: the
 * callers keep their original 401 and are not told the session is over.
 *
 * `globalThis.fetch` is a jest mock whose refresh answer each case decides, under fake timers.
 */

import { createAuthFetch } from '../createAuthFetch'
import type { RefreshFailure } from '../createAuthFetch'

const REFRESH = '/auth/refresh'
const TIMEOUT_MS = 1_000

type Init = RequestInit | undefined
type FetchSpy = jest.Mock<Promise<Response>, [RequestInfo | URL, Init?]>

let fetchSpy: FetchSpy

beforeEach(() => {
  jest.useFakeTimers()
  fetchSpy = jest.fn()
  globalThis.fetch = fetchSpy
})

afterEach(() => {
  jest.useRealTimers()
  jest.restoreAllMocks()
})

/** An expired-session answer. */
function expired(): Response {
  return new Response(JSON.stringify({ error: { code: 'auth.token_invalid' } }), {
    status: 401,
    headers: { 'Content-Type': 'application/json' }
  })
}

/** A response whose body never produces a byte and never ends. */
function stalledBody(status: number): Response {
  return new Response(
    new ReadableStream({
      start() {
        /* deliberately never enqueues and never closes */
      }
    }),
    { status, headers: { 'Content-Type': 'application/json' } }
  )
}

/** A request that never answers, and rejects as `fetch` does once its signal aborts. */
function neverAnswers(init: Init): Promise<Response> {
  return new Promise((_resolve, reject) => {
    init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')))
  })
}

/** A request that ignores its signal and answers once `delayMs` have passed. */
function answersLate(status: number, delayMs: number): Promise<Response> {
  return new Promise((resolve) => {
    setTimeout(() => resolve(new Response(null, { status })), delayMs)
  })
}

/** How the refresh route answers; every other route answers an expired session. */
function routeWith(onRefresh: (init: Init) => Promise<Response>): void {
  fetchSpy.mockImplementation((input, init) =>
    String(input) === REFRESH ? onRefresh(init) : Promise.resolve(expired())
  )
}

/** The calls made to the refresh route. */
function refreshCalls(): number {
  return fetchSpy.mock.calls.filter(([input]) => String(input) === REFRESH).length
}

/** A wrapper that records what it was told about the refresh. */
function build(timeout: number = TIMEOUT_MS): {
  authFetch: ReturnType<typeof createAuthFetch>
  failed: RefreshFailure[]
  expiredCalls: () => number
} {
  const failed: RefreshFailure[] = []
  const onSessionExpired = jest.fn()
  const authFetch = createAuthFetch({
    refreshEndpoint: REFRESH,
    timeout,
    onRefreshFailed: (failure) => failed.push(failure),
    onSessionExpired
  })
  return { authFetch, failed, expiredCalls: () => onSessionExpired.mock.calls.length }
}

describe('createAuthFetch — the refresh is bounded by the timeout', () => {
  // Scenario: the refresh request never answers while two requests wait on it. Expected: after
  // `timeout` both settle with their own 401, each is told the refresh was unreachable, and the
  // session is not reported as expired. Why: the refresh is shared, so one that never answers would hold every waiter.
  it('settles every waiter with its 401 once a refresh that never answers times out', async () => {
    // Arrange
    routeWith(neverAnswers)
    const { authFetch, failed, expiredCalls } = build()
    const statuses: number[] = []

    // Act
    void authFetch('/api/a').then((res) => statuses.push(res.status))
    void authFetch('/api/b').then((res) => statuses.push(res.status))
    await jest.advanceTimersByTimeAsync(TIMEOUT_MS)

    // Assert
    expect(statuses).toEqual([401, 401])
    expect(failed).toEqual([
      { ok: false, reason: 'unreachable', status: null },
      { ok: false, reason: 'unreachable', status: null }
    ])
    expect(expiredCalls()).toBe(0)
    expect(refreshCalls()).toBe(1)
  })

  // Scenario: the refresh answers 403 with a body that never ends, and `timeout` is shorter than
  // the bound the body read has on its own. Expected: once that read gives up the refresh is
  // unreachable, not unavailable. Why: the timer runs until the body is read, so a refresh that
  // outlived it is no answer at all.
  it('reports a refresh whose 403 body stalls as unreachable once the body read gives up', async () => {
    // Arrange
    routeWith((init) => {
      init?.signal?.addEventListener('abort', () => undefined)
      return Promise.resolve(stalledBody(403))
    })
    const { authFetch, failed } = build(500)
    const statuses: number[] = []

    // Act
    void authFetch('/api/a').then((res) => statuses.push(res.status))
    await jest.advanceTimersByTimeAsync(2_500)

    // Assert
    expect(statuses).toEqual([401])
    expect(failed).toEqual([{ ok: false, reason: 'unreachable', status: null }])
  })

  // Scenario: a refresh timed out and a later request needs one. Expected: it starts a new refresh
  // and, once that answers, the request is retried. Why: the timeout must not leave the
  // single-flight slot occupied.
  it('starts a new refresh for the next expired request after a timeout', async () => {
    // Arrange
    let attempts = 0
    fetchSpy.mockImplementation((input, init) => {
      if (String(input) !== REFRESH) {
        return Promise.resolve(attempts < 2 ? expired() : new Response('{}', { status: 200 }))
      }
      attempts += 1
      return attempts === 1
        ? neverAnswers(init)
        : Promise.resolve(new Response(null, { status: 204 }))
    })
    const { authFetch } = build()
    const first = authFetch('/api/a')
    await jest.advanceTimersByTimeAsync(TIMEOUT_MS)
    expect((await first).status).toBe(401)

    // Act
    const second = authFetch('/api/b')
    await jest.advanceTimersByTimeAsync(0)

    // Assert
    expect(refreshCalls()).toBe(2)
    expect((await second).status).toBe(200)
  })

  // Scenario: `timeout: 0` disables the timeout. Expected: no timer is left running for the
  // refresh, which then waits unbounded. Why: `0` means no bound, as it does for a request.
  it('starts no timer for the refresh when the timeout is 0', async () => {
    // Arrange
    routeWith(neverAnswers)
    const { authFetch } = build(0)

    // Act
    void authFetch('/api/a')
    await jest.advanceTimersByTimeAsync(0)

    // Assert
    expect(refreshCalls()).toBe(1)
    expect(jest.getTimerCount()).toBe(0)
  })

  // Scenario: with no timeout a refresh is refused with a 429. Expected: it is unavailable, as
  // it is under a timeout. Why: `0` attaches no signal, which the abort check must tolerate.
  it('classifies an answer normally when the timeout is 0', async () => {
    // Arrange
    routeWith(() => Promise.resolve(new Response(null, { status: 429 })))
    const { authFetch, failed } = build(0)

    // Act
    void authFetch('/api/a')
    await jest.advanceTimersByTimeAsync(0)

    // Assert
    expect(failed).toEqual([{ ok: false, reason: 'unavailable', status: 429 }])
  })

  // Scenario: a refresh answers in time. Expected: its timer is cleared. Why: a timer left
  // running would abort a signal nobody listens to, and keep a Node process alive.
  it('clears the timer once the refresh has answered', async () => {
    // Arrange
    routeWith(() => Promise.resolve(new Response(null, { status: 204 })))
    const { authFetch } = build()

    // Act
    void authFetch('/api/a')
    await jest.advanceTimersByTimeAsync(0)

    // Assert
    expect(refreshCalls()).toBe(1)
    expect(jest.getTimerCount()).toBe(0)
  })

  // Scenario: the consumer passes its own AbortSignal and the refresh times out. Expected: the
  // refresh runs on a signal of its own, the consumer's is not aborted, and a later request on the
  // same signal is sent with a live signal. Why: the refresh is shared by every waiter, so its
  // timeout must not cancel one caller's request or poison that caller's signal.
  it('does not abort or poison the consumer signal when the refresh times out', async () => {
    // Arrange
    const consumer = new AbortController()
    let refreshSignal: AbortSignal | null | undefined
    routeWith((init) => {
      refreshSignal ??= init?.signal
      return neverAnswers(init)
    })
    const { authFetch } = build()

    // Act
    const first = authFetch('/api/a', { signal: consumer.signal })
    await jest.advanceTimersByTimeAsync(TIMEOUT_MS)
    const response = await first
    const later = authFetch('/api/b', { signal: consumer.signal })
    await jest.advanceTimersByTimeAsync(0)

    // Assert
    expect(response.status).toBe(401)
    expect(refreshSignal).toBeInstanceOf(AbortSignal)
    expect(refreshSignal).not.toBe(consumer.signal)
    expect(refreshSignal?.aborted).toBe(true)
    expect(consumer.signal.aborted).toBe(false)
    const laterSignal = fetchSpy.mock.calls.filter(([input]) => String(input) === '/api/b')[0]?.[1]
      ?.signal
    expect(laterSignal?.aborted).toBe(false)
    await jest.advanceTimersByTimeAsync(TIMEOUT_MS)
    expect((await later).status).toBe(401)
  })

  // Scenario: the refresh request ignores its abort and answers after the timeout, with a success
  // or with a refusal. Expected: either way it is unreachable, the session is not reported as
  // expired and the original request is not sent again. Why: an answer past the bound is no
  // answer, so it must not be acted on as a verdict about the session.
  it.each([
    ['a late success', 200],
    ['a late refusal', 401]
  ])('treats %s from a request that ignores its abort as unreachable', async (_why, status) => {
    // Arrange
    routeWith(() => answersLate(status, TIMEOUT_MS + 500))
    const { authFetch, failed, expiredCalls } = build()
    const statuses: number[] = []

    // Act
    void authFetch('/api/a').then((res) => statuses.push(res.status))
    await jest.advanceTimersByTimeAsync(TIMEOUT_MS + 500)

    // Assert
    expect(failed).toEqual([{ ok: false, reason: 'unreachable', status: null }])
    expect(statuses).toEqual([401])
    expect(expiredCalls()).toBe(0)
    expect(fetchSpy.mock.calls.filter(([input]) => String(input) === '/api/a')).toHaveLength(1)
  })

  // Scenario: a second request joins the refresh while it is in flight, and the refresh times out.
  // Expected: both settle unreachable, and the next expired request starts exactly one new
  // refresh. Why: the single-flight slot must be free again whoever was waiting on it.
  it('frees the refresh slot after a timeout that a second waiter joined', async () => {
    // Arrange
    routeWith(neverAnswers)
    const { authFetch, failed } = build()
    const first = authFetch('/api/a')
    await jest.advanceTimersByTimeAsync(400)
    const joiner = authFetch('/api/b')
    await jest.advanceTimersByTimeAsync(TIMEOUT_MS)
    await Promise.all([first, joiner])
    expect(failed).toHaveLength(2)
    expect(refreshCalls()).toBe(1)

    // Act
    void authFetch('/api/c')
    await jest.advanceTimersByTimeAsync(0)

    // Assert
    expect(refreshCalls()).toBe(2)
  })

  // Scenario: the refresh answers a 403 that names a blocked account, or one whose deletion is
  // scheduled, before the timeout. Expected:
  // it is rejected and the session is reported as expired. Why: a terminal answer inside the bound
  // is a verdict; the timer must not turn it into unreachable.
  it.each(['auth.account_banned', 'auth.account_pending_deletion'])(
    'keeps a terminal 403 (%s) that arrives before the timeout as rejected',
    async (code) => {
      // Arrange
      routeWith(() =>
        Promise.resolve(
          new Response(JSON.stringify({ error: { code } }), {
            status: 403,
            headers: { 'Content-Type': 'application/json' }
          })
        )
      )
      const { authFetch, failed, expiredCalls } = build()

      // Act
      void authFetch('/api/a')
      await jest.advanceTimersByTimeAsync(100)

      // Assert
      expect(failed).toEqual([{ ok: false, reason: 'rejected', status: 403 }])
      expect(expiredCalls()).toBe(1)
    }
  )
})
