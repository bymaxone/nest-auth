/**
 * Unit tests for a failed bearer rotation: only a refused refresh token ends the session; an
 * outage or a lost connection keeps the stored pair, because a phone loses its network constantly.
 */

import { createBearerAuthFetch } from '../createBearerAuthFetch'
import { type AuthTokens, createMemoryTokenStore } from '../tokenStore'

type FetchSpy = jest.Mock<Promise<Response>, [RequestInfo | URL, RequestInit?]>

const BASE = 'https://api.example.com'
const PAIR: AuthTokens = { accessToken: 'access-1', refreshToken: 'refresh-1' }

let fetchSpy: FetchSpy

beforeEach(() => {
  fetchSpy = jest.fn()
  globalThis.fetch = fetchSpy
})

afterEach(() => {
  jest.restoreAllMocks()
})

/** A JSON response; `undefined` sends no body at all. */
function json(status: number, body?: unknown): Response {
  return new Response(body === undefined ? null : JSON.stringify(body), { status })
}

/** The 401 the server answers for an expired access token. */
function expired(): Response {
  return json(401, { error: { code: 'auth.token_invalid' } })
}

/** A wrapper over a fresh store holding `PAIR`, with both callbacks spied. */
function setup(): {
  authFetch: ReturnType<typeof createBearerAuthFetch>
  store: ReturnType<typeof createMemoryTokenStore>
  clear: jest.SpyInstance
  onRefreshFailed: jest.Mock
  onSessionExpired: jest.Mock
} {
  const store = createMemoryTokenStore(PAIR)
  const clear = jest.spyOn(store, 'clear')
  const onRefreshFailed = jest.fn()
  const onSessionExpired = jest.fn()
  const authFetch = createBearerAuthFetch({
    baseUrl: BASE,
    tokenStore: store,
    onRefreshFailed,
    onSessionExpired
  })
  return { authFetch, store, clear, onRefreshFailed, onSessionExpired }
}

describe('createBearerAuthFetch — a failure that keeps the session', () => {
  it.each([
    ['a 503', json(503), 503],
    ['a 503 with a body', json(503, { message: 'down' }), 503],
    ['a 429', json(429), 429],
    ['a 403 from the origin guard', json(403, { error: { code: 'auth.untrusted_origin' } }), 403],
    ['a 2xx without a pair', json(200, { user: { id: 'u' }, accessToken: '' }), 200],
    ['a 2xx that is not JSON', new Response('<html>', { status: 200 }), 200]
  ])('keeps the store on %s and reports it as unavailable', async (_label, answer, status) => {
    /* None of these is a statement about the refresh token, so the pair stays. */
    // Arrange
    const { authFetch, store, clear, onRefreshFailed, onSessionExpired } = setup()
    fetchSpy.mockResolvedValueOnce(expired()).mockResolvedValueOnce(answer)

    // Act
    const response = await authFetch('/api/me')

    // Assert
    expect(response.status).toBe(401)
    expect(store.get()).toEqual(PAIR)
    expect(clear).not.toHaveBeenCalled()
    expect(onRefreshFailed).toHaveBeenCalledWith({ ok: false, reason: 'unavailable', status })
    expect(onSessionExpired).not.toHaveBeenCalled()
  })

  it('keeps the store when the server cannot be reached, and reports it as unreachable', async () => {
    /* A network error is the everyday state of a phone; it must never sign anyone out. */
    // Arrange
    const { authFetch, store, clear, onRefreshFailed, onSessionExpired } = setup()
    fetchSpy
      .mockResolvedValueOnce(expired())
      .mockRejectedValueOnce(new TypeError('Network request failed'))

    // Act
    const response = await authFetch('/api/me')

    // Assert
    expect(response.status).toBe(401)
    expect(store.get()).toEqual(PAIR)
    expect(clear).not.toHaveBeenCalled()
    expect(onRefreshFailed).toHaveBeenCalledWith({ ok: false, reason: 'unreachable', status: null })
    expect(onSessionExpired).not.toHaveBeenCalled()
  })

  it('classifies the answer when dropping its body is refused, with no unhandled rejection', async () => {
    /* A body already locked by a reader refuses `cancel()`; the drain swallows that refusal. */
    // Arrange
    const { authFetch, onRefreshFailed } = setup()
    const answer = json(503, { message: 'down' })
    const body = answer.body as ReadableStream<Uint8Array>
    body.getReader()
    const cancel = jest.spyOn(body, 'cancel')
    const unhandled = jest.fn()
    process.on('unhandledRejection', unhandled)
    fetchSpy.mockResolvedValueOnce(expired()).mockResolvedValueOnce(answer)

    // Act
    const response = await authFetch('/api/me')
    await new Promise((resolve) => setImmediate(resolve))
    process.off('unhandledRejection', unhandled)

    // Assert
    expect(response.status).toBe(401)
    expect(cancel).toHaveBeenCalledTimes(1)
    // Matched by name: the stream's TypeError comes from Node's own realm, not the test's.
    await expect(cancel.mock.results[0]?.value).rejects.toMatchObject({ name: 'TypeError' })
    expect(onRefreshFailed).toHaveBeenCalledWith({ ok: false, reason: 'unavailable', status: 503 })
    expect(unhandled).not.toHaveBeenCalled()
  })
})

describe('createBearerAuthFetch — a refused refresh token', () => {
  it.each([
    ['a 401', json(401, { error: { code: 'auth.refresh_token_invalid' } }), 401],
    ['a 401 without a body', json(401), 401],
    [
      'a 403 for a suspended account',
      json(403, { error: { code: 'auth.account_suspended' } }),
      403
    ],
    [
      'a 403 for an account pending deletion',
      json(403, { error: { code: 'auth.account_pending_deletion' } }),
      403
    ],
    [
      'a 403 for an email that is not verified',
      json(403, { error: { code: 'auth.email_not_verified' } }),
      403
    ]
  ])('clears the store on %s and reports the expiry once', async (_label, answer, status) => {
    /* The server looked at the refresh token and refused it: the session is over. */
    // Arrange
    const { authFetch, store, onRefreshFailed, onSessionExpired } = setup()
    fetchSpy.mockResolvedValueOnce(expired()).mockResolvedValueOnce(answer)

    // Act
    const response = await authFetch('/api/me')

    // Assert
    expect(response.status).toBe(401)
    expect(store.get()).toBeNull()
    expect(onRefreshFailed).toHaveBeenCalledWith({ ok: false, reason: 'rejected', status })
    expect(onSessionExpired).toHaveBeenCalledTimes(1)
  })

  it('reports the expiry once for every request that failed together', async () => {
    /* One rotation, one refusal, one notification, however many requests waited on it. */
    // Arrange
    const { authFetch, clear, onRefreshFailed, onSessionExpired } = setup()
    fetchSpy.mockImplementation((input) =>
      Promise.resolve(String(input).endsWith('/auth/refresh') ? json(401) : expired())
    )

    // Act
    await Promise.all([authFetch('/api/a'), authFetch('/api/b'), authFetch('/api/c')])

    // Assert
    expect(clear).toHaveBeenCalledTimes(1)
    expect(onRefreshFailed).toHaveBeenCalledTimes(1)
    expect(onSessionExpired).toHaveBeenCalledTimes(1)
  })

  it('reports the expiry after the store is cleared', async () => {
    /* The host navigates to sign-in from the callback; the store must already be empty there. */
    // Arrange
    const store = createMemoryTokenStore(PAIR)
    let seen: unknown = 'not called'
    const authFetch = createBearerAuthFetch({
      baseUrl: BASE,
      tokenStore: store,
      onSessionExpired: () => {
        seen = store.get()
      }
    })
    fetchSpy.mockResolvedValueOnce(expired()).mockResolvedValueOnce(json(401))

    // Act
    await authFetch('/api/me')

    // Assert
    expect(seen).toBeNull()
  })

  it('works without callbacks', async () => {
    /* Both callbacks are optional. */
    // Arrange
    const store = createMemoryTokenStore(PAIR)
    const authFetch = createBearerAuthFetch({ baseUrl: BASE, tokenStore: store })
    fetchSpy.mockResolvedValueOnce(expired()).mockResolvedValueOnce(json(401))

    // Act
    const response = await authFetch('/api/me')

    // Assert
    expect(response.status).toBe(401)
    expect(store.get()).toBeNull()
  })
})

describe('createBearerAuthFetch — a callback that fails', () => {
  it('reports a callback that throws and goes on', async () => {
    /* A broken handler must not stop the store from being cleared or the request from settling. */
    // Arrange
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined)
    const thrown = new Error('handler bug')
    const store = createMemoryTokenStore(PAIR)
    const authFetch = createBearerAuthFetch({
      baseUrl: BASE,
      tokenStore: store,
      onRefreshFailed: () => {
        throw thrown
      },
      onSessionExpired: () => {
        throw thrown
      }
    })
    fetchSpy.mockResolvedValueOnce(expired()).mockResolvedValueOnce(json(401))

    // Act
    const response = await authFetch('/api/me')

    // Assert
    expect(response.status).toBe(401)
    expect(store.get()).toBeNull()
    expect(warn).toHaveBeenCalledWith('[nest-auth] onRefreshFailed callback threw:', thrown)
    expect(warn).toHaveBeenCalledWith('[nest-auth] onSessionExpired callback threw:', thrown)
  })

  it('reports a callback whose promise rejects', async () => {
    /* An async handler's rejection is reported, not left unhandled. */
    // Arrange
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined)
    const rejected = new Error('async handler bug')
    const authFetch = createBearerAuthFetch({
      baseUrl: BASE,
      tokenStore: createMemoryTokenStore(PAIR),
      onRefreshFailed: () => Promise.reject(rejected)
    })
    fetchSpy.mockResolvedValueOnce(expired()).mockResolvedValueOnce(json(503))

    // Act
    await authFetch('/api/me')
    await new Promise((resolve) => setTimeout(resolve, 0))

    // Assert
    expect(warn).toHaveBeenCalledWith('[nest-auth] onRefreshFailed callback threw:', rejected)
  })
})

describe('createBearerAuthFetch — a refresh that never answers', () => {
  afterEach(() => {
    jest.useRealTimers()
  })

  it('aborts the refresh at the timeout and reports it as unreachable, keeping the pair', async () => {
    /* A hung refresh would hold every waiter, and every later request, for as long as it hangs. */
    // Arrange
    jest.useFakeTimers()
    const store = createMemoryTokenStore(PAIR)
    const onRefreshFailed = jest.fn()
    const authFetch = createBearerAuthFetch({
      baseUrl: BASE,
      tokenStore: store,
      timeout: 5_000,
      onRefreshFailed
    })
    fetchSpy.mockResolvedValueOnce(expired()).mockImplementationOnce(
      (_input, init) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(new Error('aborted')))
        })
    )

    // Act
    const pending = authFetch('/api/me')
    await jest.advanceTimersByTimeAsync(5_000)
    const response = await pending

    // Assert
    expect(response.status).toBe(401)
    expect(store.get()).toEqual(PAIR)
    expect(onRefreshFailed).toHaveBeenCalledWith({ ok: false, reason: 'unreachable', status: null })
  })

  it('aborts the refresh when a 2xx sends its headers and stalls the body, keeping the pair', async () => {
    /* The timeout covers the body: a stalled body must not hold the rotation, and every waiter, forever. */
    // Arrange
    jest.useFakeTimers()
    const store = createMemoryTokenStore(PAIR)
    const onRefreshFailed = jest.fn()
    const authFetch = createBearerAuthFetch({
      baseUrl: BASE,
      tokenStore: store,
      timeout: 5_000,
      onRefreshFailed
    })
    fetchSpy.mockResolvedValueOnce(expired()).mockImplementationOnce(
      async (_input, init) =>
        new Response(
          new ReadableStream({
            start(controller) {
              init?.signal?.addEventListener('abort', () => controller.error(new Error('aborted')))
            }
          }),
          { status: 200 }
        )
    )
    const settled = jest.fn()

    // Act
    void authFetch('/api/me').then(settled)
    await jest.advanceTimersByTimeAsync(5_000)

    // Assert
    expect(settled).toHaveBeenCalledTimes(1)
    expect(store.get()).toEqual(PAIR)
    expect(onRefreshFailed).toHaveBeenCalledWith({ ok: false, reason: 'unreachable', status: null })
  })

  it('sends the refresh without a signal when the timeout is disabled', async () => {
    /* A deployment that disables the timeout asked for no deadline on any request. */
    // Arrange
    const store = createMemoryTokenStore(PAIR)
    const authFetch = createBearerAuthFetch({ baseUrl: BASE, tokenStore: store, timeout: 0 })
    fetchSpy.mockResolvedValueOnce(expired()).mockResolvedValueOnce(json(503))

    // Act
    await authFetch('/api/me')

    // Assert
    expect(fetchSpy.mock.calls[1]?.[1]?.signal).toBeUndefined()
  })
})
