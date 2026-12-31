/**
 * Pages of one origin that renew a session together, over one cookie jar and one backend that
 * accepts a single presentation of a consumed refresh token.
 *
 * Each `createAuthFetch` is one page: it has its own single-flight slot, and the pages share only
 * the jar, the lock manager and the backend (`fakeBrowser`). The lock manager is a fake with the
 * exclusive queue and the abort of a pending request, not a browser's.
 */

import { createAuthFetch } from '../createAuthFetch'
import type { AuthFetch } from '../createAuthFetch'
import { FakeLocks, installPage, makeServer, uninstallPage } from './fakeBrowser'
import type { Jar } from './fakeBrowser'

const API = 'https://api.test'
const REFRESH = `${API}/auth/refresh`
const LOCK = `@bymax-one/nest-auth:refresh:${API}/auth/refresh`

let jar: Jar
let server: ReturnType<typeof makeServer>
let locks: FakeLocks
let expired: jest.Mock
let failed: jest.Mock

beforeEach(() => {
  jar = { access: 'expired', refresh: 'rt0' }
  server = makeServer(jar)
  locks = new FakeLocks()
  expired = jest.fn()
  failed = jest.fn()
  installPage(locks)
  globalThis.fetch = jest.fn(server.fetchImpl) as unknown as typeof fetch
})

afterEach(() => {
  uninstallPage()
  jest.useRealTimers()
  jest.restoreAllMocks()
})

function pages(count: number, timeout?: number): AuthFetch[] {
  return Array.from({ length: count }, () =>
    createAuthFetch({
      baseUrl: API,
      refreshEndpoint: REFRESH,
      onSessionExpired: expired,
      onRefreshFailed: failed,
      ...(timeout === undefined ? {} : { timeout })
    })
  )
}

function only(list: AuthFetch[]): AuthFetch {
  const first = list[0]
  if (first === undefined) throw new Error('no page')
  return first
}

describe('pages that renew together', () => {
  it.each([2, 3, 4])('keeps %i pages that hit the 401 together signed in', async (count) => {
    const answers = await Promise.all(pages(count).map((page) => page('/api/me')))

    expect(answers.map((r) => r.status)).toEqual(Array(count).fill(200))
    expect({ expired: expired.mock.calls.length, reuses: server.log.reuses }).toEqual({
      expired: 0,
      reuses: 0
    })
    expect(server.log.peak).toBe(1)
    expect(server.log.rotations).toBe(count)
  })

  it('keeps the session when one answer was lost and two pages then renew together', async () => {
    const [lost, b, c] = pages(3) as [AuthFetch, AuthFetch, AuthFetch]
    server.loseNextAnswer()
    await lost('/api/me')
    jar.access = 'expired'

    const answers = await Promise.all([b('/api/me'), c('/api/me')])

    expect(answers.map((r) => r.status)).toEqual([200, 200])
    expect({ expired: expired.mock.calls.length, reuses: server.log.reuses }).toEqual({
      expired: 0,
      reuses: 0
    })
  })

  it('still ends the session when a consumed token is presented after its window', async () => {
    const page = only(pages(1))
    await page('/api/me')
    server.endWindow()
    jar.refresh = 'rt0'
    jar.access = 'expired'

    const answer = await page('/api/me')

    expect(answer.status).toBe(401)
    expect(server.log.reuses).toBe(1)
    expect(expired).toHaveBeenCalledTimes(1)
  })

  it('takes the lock of the refresh URL once per page, however many requests wait on it', async () => {
    const page = only(pages(1))

    await Promise.all([page('/api/a'), page('/api/b'), page('/api/c')])

    expect(locks.requested).toEqual([LOCK])
    expect(server.log.refreshes).toBe(1)
  })

  it('does not make pages of another refresh endpoint wait', async () => {
    const release = locks.hold(LOCK)
    const other = createAuthFetch({
      baseUrl: API,
      refreshEndpoint: `${API}/other/refresh`,
      onSessionExpired: expired
    })
    globalThis.fetch = jest.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.endsWith('/other/refresh')) {
        jar.access = 'valid'
        return new Response('{}', { status: 200 })
      }
      return server.fetchImpl(input)
    }) as unknown as typeof fetch

    const answer = await other('/api/me')

    expect(answer.status).toBe(200)
    release()
  })

  it('keeps the original response of a request whose body cannot be sent twice', async () => {
    const [a, b] = pages(2) as [AuthFetch, AuthFetch]
    const stream = (): ReadableStream =>
      new ReadableStream({
        start(controller) {
          controller.enqueue(new TextEncoder().encode('x'))
          controller.close()
        }
      })

    const answers = await Promise.all([
      a('/api/upload', { method: 'POST', body: stream(), duplex: 'half' } as RequestInit),
      b('/api/me')
    ])

    expect(answers.map((r) => r.status)).toEqual([401, 200])
    expect(expired).not.toHaveBeenCalled()
    expect(server.log.reuses).toBe(0)
  })
})

describe('when the lock cannot be had', () => {
  it('runs the refresh unserialized on a page without the Web Locks API', async () => {
    uninstallPage()
    installPage(undefined)

    await Promise.all(pages(3).map((page) => page('/api/me')))

    expect(server.log.peak).toBe(3)
  })

  it('takes no lock outside a browsing context, even where the API exists', async () => {
    const present = Object.getOwnPropertyDescriptor(globalThis, 'document')
    Reflect.deleteProperty(globalThis, 'document')

    await Promise.all(pages(2).map((page) => page('/api/me')))

    expect(locks.requested).toEqual([])
    if (present !== undefined) Object.defineProperty(globalThis, 'document', present)
  })

  it('refreshes unserialized when the lock manager refuses the request', async () => {
    locks.rejectNextWith = new DOMException('insecure', 'SecurityError')

    const answer = await only(pages(1))('/api/me')

    expect(answer.status).toBe(200)
    expect(expired).not.toHaveBeenCalled()
  })

  it('refreshes unserialized when the refresh endpoint is not a URL', async () => {
    const page = createAuthFetch({
      refreshEndpoint: 'http://',
      onSessionExpired: expired,
      onRefreshFailed: failed
    })
    globalThis.fetch = jest.fn(async (input: RequestInfo | URL) => {
      if (String(input) === 'http://') {
        jar.access = 'valid'
        return new Response('{}', { status: 200 })
      }
      return server.fetchImpl(input)
    }) as unknown as typeof fetch

    const answer = await page('https://api.test/api/me')

    expect(answer.status).toBe(200)
    expect(locks.requested).toEqual([])
  })

  it('names the lock after the page when the refresh endpoint is relative', async () => {
    const page = createAuthFetch({ onSessionExpired: expired })
    globalThis.fetch = jest.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url === '/api/auth/client-refresh') {
        jar.access = 'valid'
        return new Response('{}', { status: 200 })
      }
      return server.fetchImpl(input)
    }) as unknown as typeof fetch

    const answer = await page('https://api.test/api/me')

    expect(answer.status).toBe(200)
    expect(locks.requested).toEqual([
      '@bymax-one/nest-auth:refresh:https://app.test/api/auth/client-refresh'
    ])
  })

  it('releases the lock when the refresh answers a failure', async () => {
    const [a, b] = pages(2) as [AuthFetch, AuthFetch]
    server.failNextRefreshWith(503)

    const first = await a('/api/me')
    const second = await b('/api/me')

    expect([first.status, second.status]).toEqual([401, 200])
    expect(expired).not.toHaveBeenCalled()
  })
})

describe('the wait for the lock', () => {
  beforeEach(() => {
    jest.useFakeTimers()
  })

  it('ends as an unreachable refresh, without a refresh sent, behind several slow holders', async () => {
    const releases = [locks.hold(LOCK), locks.hold(LOCK), locks.hold(LOCK)]
    const [waiting, later] = pages(2, 1_000) as [AuthFetch, AuthFetch]

    const pending = waiting('/api/me')
    await jest.advanceTimersByTimeAsync(1_000)
    const answer = await pending

    expect(answer.status).toBe(401)
    expect(expired).not.toHaveBeenCalled()
    expect(failed).toHaveBeenCalledWith({ ok: false, reason: 'unreachable', status: null })
    expect(server.log.refreshes).toBe(0)

    releases.forEach((release) => release())
    const next = later('/api/me')
    await jest.advanceTimersByTimeAsync(50)

    expect((await next).status).toBe(200)
    expect(server.log.refreshes).toBe(1)
    expect(server.log.reuses).toBe(0)
  })

  it('does not run the refresh of a request that gave up waiting once the holders go', async () => {
    const release = locks.hold(LOCK)
    const pending = only(pages(1, 500))('/api/me')
    await jest.advanceTimersByTimeAsync(500)
    await pending

    release()
    await jest.advanceTimersByTimeAsync(50)

    expect(server.log.refreshes).toBe(0)
  })

  it('waits without a bound when the timeout is 0', async () => {
    const release = locks.hold(LOCK)
    let settled = false
    const pending = only(pages(1, 0))('/api/me').then((response) => {
      settled = true
      return response
    })

    await jest.advanceTimersByTimeAsync(24 * 60 * 60 * 1_000)
    expect(settled).toBe(false)
    expect(server.log.refreshes).toBe(0)

    release()
    await jest.advanceTimersByTimeAsync(50)

    expect((await pending).status).toBe(200)
  })

  it('does not count the wait against the refresh timeout', async () => {
    const release = locks.hold(LOCK)
    const pending = only(pages(1, 1_000))('/api/me')

    await jest.advanceTimersByTimeAsync(900)
    release()
    await jest.advanceTimersByTimeAsync(50)

    expect((await pending).status).toBe(200)
    expect(failed).not.toHaveBeenCalled()
  })
})
