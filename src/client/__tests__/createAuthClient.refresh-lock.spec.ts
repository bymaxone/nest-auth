/**
 * The explicit `refresh()` of the cookie client presents the same cookie as the automatic refresh,
 * so it waits for the same lock of its own URL and answers a wait that ran out with an error.
 */

import { AuthClientError } from '../../shared'
import { createAuthClient } from '../createAuthClient'
import { createAuthFetch } from '../createAuthFetch'
import { FakeLocks, installPage, makeServer, uninstallPage } from './fakeBrowser'
import type { Jar } from './fakeBrowser'

const API = 'https://api.test'
const LOCK = `@bymax-one/nest-auth:refresh:${API}/auth/refresh`

let jar: Jar
let server: ReturnType<typeof makeServer>
let locks: FakeLocks

beforeEach(() => {
  jar = { access: 'valid', refresh: 'rt0' }
  server = makeServer(jar)
  locks = new FakeLocks()
  installPage(locks)
  globalThis.fetch = jest.fn(server.fetchImpl)
})

afterEach(() => {
  uninstallPage()
  jest.useRealTimers()
})

describe('createAuthClient refresh', () => {
  it('throws the refusal of an explicit refresh without reporting an expired session', async () => {
    globalThis.fetch = jest.fn(
      async () =>
        new Response(JSON.stringify({ error: { code: 'auth.email_not_verified' } }), {
          status: 403,
          headers: { 'Content-Type': 'application/json' }
        })
    )
    const onSessionExpired = jest.fn()
    const onRefreshFailed = jest.fn()
    const client = createAuthClient({ baseUrl: API, onSessionExpired, onRefreshFailed })

    await expect(client.refresh()).rejects.toMatchObject({ status: 403 })
    expect(onSessionExpired).not.toHaveBeenCalled()
    expect(onRefreshFailed).not.toHaveBeenCalled()
  })

  it('keeps three pages that refresh explicitly together signed in', async () => {
    const clients = [1, 2, 3].map(() => createAuthClient({ baseUrl: API }))

    await Promise.all(clients.map((client) => client.refresh()))

    expect(locks.requested).toEqual([LOCK, LOCK, LOCK])
    expect(server.log.reuses).toBe(0)
    expect(server.log.peak).toBe(1)
  })

  it('shares the lock with the automatic refresh when both go to one URL', async () => {
    jar.access = 'expired'
    const client = createAuthClient({ baseUrl: API, refreshEndpoint: `${API}/auth/refresh` })
    const other = createAuthFetch({ baseUrl: API, refreshEndpoint: `${API}/auth/refresh` })

    const [, answer] = await Promise.all([client.refresh(), other('/api/me')])

    expect(answer.status).toBe(200)
    expect(server.log.reuses).toBe(0)
    expect(server.log.peak).toBe(1)
  })

  it('fails as an unreachable refresh, and sends none, when the wait runs out', async () => {
    jest.useFakeTimers()
    locks.hold(LOCK)
    const client = createAuthClient({ baseUrl: API, timeout: 400 })

    const failure = client.refresh().catch((err: unknown) => err)
    await jest.advanceTimersByTimeAsync(400)
    const error = await failure

    expect(error).toBeInstanceOf(AuthClientError)
    expect(error).toMatchObject({ message: 'Refresh failed: unreachable', status: 0 })
    expect(server.log.refreshes).toBe(0)
  })

  it('waits without a bound when the timeout is 0', async () => {
    jest.useFakeTimers()
    const release = locks.hold(LOCK)
    let settled = false
    const pending = createAuthClient({ baseUrl: API, timeout: 0 })
      .refresh()
      .then(() => {
        settled = true
      })

    await jest.advanceTimersByTimeAsync(60 * 60 * 1_000)
    expect(settled).toBe(false)
    release()
    await jest.advanceTimersByTimeAsync(50)

    await pending
    expect(server.log.refreshes).toBe(1)
  })

  it.each([-1, Number.NaN, Number.POSITIVE_INFINITY])(
    'waits the default 30 s, not forever, when the timeout is %p',
    async (timeout) => {
      jest.useFakeTimers()
      locks.hold(LOCK)
      const client = createAuthClient({ baseUrl: API, authFetch: createAuthFetch({}), timeout })

      const failure = client.refresh().catch((err: unknown) => err)
      await jest.advanceTimersByTimeAsync(29_999)
      expect(server.log.refreshes).toBe(0)
      await jest.advanceTimersByTimeAsync(1)

      expect(await failure).toMatchObject({ message: 'Refresh failed: unreachable', status: 0 })
      expect(server.log.refreshes).toBe(0)
    }
  )

  it('rejects with the 401 and sends one refresh when the server refuses the lock holder itself', async () => {
    jar.refresh = 'unknown'
    const client = createAuthClient({
      baseUrl: API,
      refreshEndpoint: `${API}/auth/refresh`,
      timeout: 0
    })

    await expect(client.refresh()).rejects.toMatchObject({ status: 401 })

    expect(locks.requested).toEqual([LOCK])
    expect(server.log.refreshes).toBe(1)
  })

  it('does not wait on its own lock when the supplied fetch skips a different refresh route', async () => {
    jest.useFakeTimers()
    jar.refresh = 'unknown'
    const authFetch = createAuthFetch({
      baseUrl: API,
      routePrefix: 'other',
      refreshEndpoint: `${API}/sso/refresh`,
      timeout: 0
    })
    globalThis.fetch = jest.fn(async (input: RequestInfo | URL) => {
      if (String(input).endsWith('/sso/refresh')) {
        return new Response('{}', { status: 401 })
      }
      return server.fetchImpl(input)
    })
    const client = createAuthClient({
      baseUrl: API,
      routePrefix: 'sso',
      refreshEndpoint: `${API}/sso/refresh`,
      authFetch,
      timeout: 0
    })

    const outcome = client.refresh().catch((err: unknown) => err)
    await jest.advanceTimersByTimeAsync(60_000)

    await expect(outcome).resolves.toMatchObject({ status: 401 })
  })

  it('rejects with the status the server answered', async () => {
    jar.refresh = 'unknown'

    await expect(createAuthClient({ baseUrl: API }).refresh()).rejects.toMatchObject({
      status: 401
    })
  })
})
