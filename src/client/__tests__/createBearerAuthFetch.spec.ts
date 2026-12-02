/**
 * Unit tests for `createBearerAuthFetch`: where the token goes, when the pair rotates, and what a
 * failed rotation does to the store.
 *
 * `globalThis.fetch` is a jest mock, so every request the wrapper sends is captured and every
 * answer is chosen by the test. The store is a real in-memory store, watched by spies.
 */

import { createBearerAuthFetch } from '../createBearerAuthFetch'
import {
  type AuthTokens,
  type AuthTokenStore,
  createMemoryTokenStore,
  persistAuthResult
} from '../tokenStore'

type FetchSpy = jest.Mock<Promise<Response>, [RequestInfo | URL, RequestInit?]>

const BASE = 'https://api.example.com'
const PAIR: AuthTokens = { accessToken: 'access-1', refreshToken: 'refresh-1' }
const ROTATED = { user: { id: 'u1' }, accessToken: 'access-2', refreshToken: 'refresh-2' }

let fetchSpy: FetchSpy

beforeEach(() => {
  fetchSpy = jest.fn()
  globalThis.fetch = fetchSpy
})

afterEach(() => {
  jest.restoreAllMocks()
})

/** A JSON response. */
function json(status: number, body?: unknown): Response {
  return new Response(body === undefined ? null : JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' }
  })
}

/** The 401 the server answers for an expired access token. */
function expired(): Response {
  return json(401, { error: { code: 'auth.token_invalid' } })
}

/** A memory store holding `PAIR`, with every method spied. */
function spiedStore(initial: AuthTokens | undefined = PAIR): {
  store: AuthTokenStore
  set: jest.SpyInstance
  clear: jest.SpyInstance
} {
  const store = createMemoryTokenStore(initial)
  return { store, set: jest.spyOn(store, 'set'), clear: jest.spyOn(store, 'clear') }
}

/** The Authorization header a captured call carried, `null` when it carried none. */
function authorizationOf(call: number): string | null {
  const init = fetchSpy.mock.calls[call]?.[1]
  return new Headers(init?.headers).get('authorization')
}

/** A manually settled promise. */
function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void } {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((res) => {
    resolve = res
  })
  return { promise, resolve }
}

describe('createBearerAuthFetch — configuration', () => {
  it.each([
    '/api',
    'api.example.com',
    'ftp://api.example.com',
    '',
    'http://api.example.com',
    'http://10.0.2.2:3000',
    'http://localhost.evil.test'
  ])('refuses the base URL %p', (baseUrl) => {
    /* Without an absolute https base, or a loopback one, the token has no safe origin to go to. */
    // Arrange
    const store = createMemoryTokenStore()

    // Act
    const build = (): unknown => createBearerAuthFetch({ baseUrl, tokenStore: store })

    // Assert
    expect(build).toThrow(
      new TypeError(
        'createBearerAuthFetch: baseUrl must be an absolute https URL, such as https://api.example.com; http is accepted only for localhost, 127.0.0.1 and [::1].'
      )
    )
  })

  it.each(['http://localhost:3000', 'http://127.0.0.1:3000', 'http://[::1]:3000'])(
    'accepts the loopback base URL %p over http',
    (baseUrl) => {
      /* Nothing crosses a network between an app and its own device. */
      // Arrange
      const store = createMemoryTokenStore()

      // Act
      const build = (): unknown => createBearerAuthFetch({ baseUrl, tokenStore: store })

      // Assert
      expect(build).not.toThrow()
    }
  )

  it.each([-1, Number.NaN, 2_147_483_648])('refuses the timeout %p', (timeout) => {
    /* The same range the cookie wrapper accepts: what setTimeout honours. */
    // Arrange
    const store = createMemoryTokenStore()

    // Act
    const build = (): unknown =>
      createBearerAuthFetch({ baseUrl: BASE, tokenStore: store, timeout })

    // Assert
    expect(build).toThrow(
      new TypeError(
        'createBearerAuthFetch: timeout must be a number of milliseconds from 0 to 2147483647.'
      )
    )
  })

  it('sends with credentials omitted by default and the configured ones when given', async () => {
    /* A bearer session needs no cookie, so none is sent unless the host asks. */
    // Arrange
    const store = createMemoryTokenStore(PAIR)
    fetchSpy.mockResolvedValue(json(200, {}))
    const plain = createBearerAuthFetch({ baseUrl: BASE, tokenStore: store, timeout: 0 })
    const withCookies = createBearerAuthFetch({
      baseUrl: BASE,
      tokenStore: store,
      credentials: 'include',
      defaultHeaders: { 'X-App': 'mobile' }
    })

    // Act
    await plain('/api/a')
    await withCookies('/api/b')

    // Assert
    expect(fetchSpy.mock.calls[0]?.[1]?.credentials).toBe('omit')
    expect(fetchSpy.mock.calls[0]?.[1]?.signal).toBeUndefined()
    expect(fetchSpy.mock.calls[1]?.[1]?.credentials).toBe('include')
    expect(new Headers(fetchSpy.mock.calls[1]?.[1]?.headers).get('x-app')).toBe('mobile')
    expect(fetchSpy.mock.calls[1]?.[1]?.signal).toBeInstanceOf(AbortSignal)
  })
})

describe('createBearerAuthFetch — where the token goes', () => {
  it('attaches the stored access token to a request under the base, without following redirects', async () => {
    /* The header goes to the configured server, and a redirect cannot carry it elsewhere. */
    // Arrange
    const authFetch = createBearerAuthFetch({
      baseUrl: `${BASE}/v1/`,
      tokenStore: createMemoryTokenStore(PAIR)
    })
    fetchSpy.mockResolvedValue(json(200, {}))

    // Act
    await authFetch('/projects')
    await authFetch(`${BASE}/v1`, { redirect: 'error' })

    // Assert
    expect(fetchSpy.mock.calls[0]?.[0]).toBe(`${BASE}/v1/projects`)
    expect(authorizationOf(0)).toBe('Bearer access-1')
    expect(fetchSpy.mock.calls[0]?.[1]?.redirect).toBe('manual')
    expect(authorizationOf(1)).toBe('Bearer access-1')
    expect(fetchSpy.mock.calls[1]?.[1]?.redirect).toBe('error')
  })

  it.each([
    ['another host', 'https://evil.test/v1/projects'],
    ['a lookalike host', 'https://api.example.com.evil.test/v1/projects'],
    ['userinfo naming the host', 'https://api.example.com@evil.test/v1/projects'],
    ['another scheme', 'http://api.example.com/v1/projects'],
    ['another port', 'https://api.example.com:8443/v1/projects'],
    ['a path beside the base', 'https://api.example.com/v1evil/projects'],
    ['a path outside the base', 'https://api.example.com/v2/projects'],
    ['an unparsable URL', 'https://']
  ])('sends no token to %s', async (_label, url) => {
    /* Only the configured origin and path may see the token; everything else goes out bare. */
    // Arrange
    const authFetch = createBearerAuthFetch({
      baseUrl: `${BASE}/v1`,
      tokenStore: createMemoryTokenStore(PAIR)
    })
    fetchSpy.mockResolvedValue(json(200, {}))

    // Act
    await authFetch(url, { redirect: 'follow' })

    // Assert
    expect(authorizationOf(0)).toBeNull()
    expect(fetchSpy.mock.calls[0]?.[1]?.redirect).toBe('follow')
  })

  it('sends no token to a URL object or Request on another origin', async () => {
    /* The check reads the resolved URL whatever the input shape. */
    // Arrange
    const authFetch = createBearerAuthFetch({
      baseUrl: BASE,
      tokenStore: createMemoryTokenStore(PAIR)
    })
    fetchSpy.mockResolvedValue(json(200, {}))

    // Act
    await authFetch(new URL('https://evil.test/a'))
    await authFetch(new Request('https://evil.test/b'))

    // Assert
    expect(authorizationOf(0)).toBeNull()
    expect(authorizationOf(1)).toBeNull()
  })

  it('sends no token to the routes that issue or end a session', async () => {
    /* login, refresh and logout carry their own credentials; the client adds what they need. */
    // Arrange
    const authFetch = createBearerAuthFetch({
      baseUrl: BASE,
      tokenStore: createMemoryTokenStore(PAIR)
    })
    fetchSpy.mockResolvedValue(json(401, { error: { code: 'auth.token_invalid' } }))

    // Act
    const response = await authFetch('/auth/login', { method: 'POST' })

    // Assert
    expect(authorizationOf(0)).toBeNull()
    expect(response.status).toBe(401)
    expect(fetchSpy).toHaveBeenCalledTimes(1)
  })

  it('sends no token and does not refresh when the store is empty', async () => {
    /* No pair means no session: the 401 is the answer. */
    // Arrange
    const onRefreshFailed = jest.fn()
    const authFetch = createBearerAuthFetch({
      baseUrl: BASE,
      tokenStore: createMemoryTokenStore(),
      onRefreshFailed
    })
    fetchSpy.mockResolvedValue(expired())

    // Act
    const response = await authFetch('/api/me')

    // Assert
    expect(response.status).toBe(401)
    expect(authorizationOf(0)).toBeNull()
    expect(fetchSpy).toHaveBeenCalledTimes(1)
    expect(onRefreshFailed).not.toHaveBeenCalled()
  })
})

describe('createBearerAuthFetch — rotation', () => {
  it('rotates on an expired-token 401, stores the new pair, and retries once with it', async () => {
    /* The refresh token goes in the body, and the retry carries the rotated access token. */
    // Arrange
    const { store } = spiedStore()
    const authFetch = createBearerAuthFetch({
      baseUrl: BASE,
      tokenStore: store,
      routePrefix: '/auth/'
    })
    fetchSpy
      .mockResolvedValueOnce(expired())
      .mockResolvedValueOnce(json(200, ROTATED))
      .mockResolvedValueOnce(json(200, { ok: true }))

    // Act
    const response = await authFetch('/api/me')

    // Assert
    expect(response.status).toBe(200)
    const [refreshUrl, refreshInit] = fetchSpy.mock.calls[1] ?? []
    expect(refreshUrl).toBe(`${BASE}/auth/refresh`)
    expect(refreshInit).toMatchObject({ method: 'POST', redirect: 'manual', credentials: 'omit' })
    expect(JSON.parse(String(refreshInit?.body))).toEqual({ refreshToken: 'refresh-1' })
    expect(authorizationOf(2)).toBe('Bearer access-2')
    expect(store.get()).toEqual({ accessToken: 'access-2', refreshToken: 'refresh-2' })
  })

  it('composes the refresh URL without a prefix when the prefix is empty', async () => {
    /* A server mounted at the root has no prefix segment. */
    // Arrange
    const authFetch = createBearerAuthFetch({
      baseUrl: BASE,
      tokenStore: createMemoryTokenStore(PAIR),
      routePrefix: ''
    })
    fetchSpy.mockResolvedValueOnce(expired()).mockResolvedValueOnce(json(503))

    // Act
    await authFetch('/api/me')

    // Assert
    expect(fetchSpy.mock.calls[1]?.[0]).toBe(`${BASE}/refresh`)
  })

  it('does not rotate on a 401 that is not an expired token', async () => {
    /* A wrong-role or wrong-credential 401 says nothing about the access token. */
    // Arrange
    const authFetch = createBearerAuthFetch({
      baseUrl: BASE,
      tokenStore: createMemoryTokenStore(PAIR)
    })
    fetchSpy.mockResolvedValue(json(401, { error: { code: 'auth.invalid_credentials' } }))

    // Act
    const response = await authFetch('/api/me')

    // Assert
    expect(response.status).toBe(401)
    expect(fetchSpy).toHaveBeenCalledTimes(1)
  })

  it('returns a non-401 answer as it is', async () => {
    /* Only a 401 can start a rotation. */
    // Arrange
    const authFetch = createBearerAuthFetch({
      baseUrl: BASE,
      tokenStore: createMemoryTokenStore(PAIR)
    })
    fetchSpy.mockResolvedValue(json(403, { error: { code: 'auth.token_invalid' } }))

    // Act
    const response = await authFetch('/api/me')

    // Assert
    expect(response.status).toBe(403)
    expect(fetchSpy).toHaveBeenCalledTimes(1)
  })

  it('rotates exactly once for concurrent 401s, and every request retries with the new token', async () => {
    /* A refresh token presented twice is read by the server as theft, so the rotation is shared. */
    // Arrange
    const store = createMemoryTokenStore(PAIR)
    const authFetch = createBearerAuthFetch({ baseUrl: BASE, tokenStore: store })
    const refresh = deferred<Response>()
    fetchSpy.mockImplementation((input, init) => {
      if (String(input).endsWith('/auth/refresh')) return refresh.promise
      const auth = new Headers(init?.headers).get('authorization')
      return Promise.resolve(auth === 'Bearer access-1' ? expired() : json(200, {}))
    })

    // Act
    const pending = [authFetch('/api/a'), authFetch('/api/b'), authFetch('/api/c')]
    await new Promise((resolve) => setTimeout(resolve, 10))
    refresh.resolve(json(200, ROTATED))
    const responses = await Promise.all(pending)

    // Assert
    const refreshCalls = fetchSpy.mock.calls.filter(([input]) => String(input).endsWith('/refresh'))
    expect(refreshCalls).toHaveLength(1)
    expect(responses.map((r) => r.status)).toEqual([200, 200, 200])
  })

  it('shares one rotation between two wrappers built over the same store', async () => {
    /* The single-flight is keyed by the store, so a client and a wrapper still rotate once. */
    // Arrange
    const store = createMemoryTokenStore(PAIR)
    const first = createBearerAuthFetch({ baseUrl: BASE, tokenStore: store })
    const second = createBearerAuthFetch({ baseUrl: BASE, tokenStore: store })
    const refresh = deferred<Response>()
    fetchSpy.mockImplementation((input, init) => {
      if (String(input).endsWith('/auth/refresh')) return refresh.promise
      const auth = new Headers(init?.headers).get('authorization')
      return Promise.resolve(auth === 'Bearer access-1' ? expired() : json(200, {}))
    })

    // Act
    const pending = [first('/api/a'), second('/api/b')]
    await new Promise((resolve) => setTimeout(resolve, 10))
    refresh.resolve(json(200, ROTATED))
    await Promise.all(pending)

    // Assert
    expect(fetchSpy.mock.calls.filter(([i]) => String(i).endsWith('/refresh'))).toHaveLength(1)
  })

  it('finishes writing the rotated pair before the retry is sent', async () => {
    /* A retry sent before the keychain write completes would leave the store a pair behind. */
    // Arrange
    const store = createMemoryTokenStore(PAIR)
    const write = deferred<void>()
    const realSet = store.set.bind(store)
    store.set = async (tokens): Promise<void> => {
      await write.promise
      await realSet(tokens)
    }
    const authFetch = createBearerAuthFetch({ baseUrl: BASE, tokenStore: store })
    fetchSpy
      .mockResolvedValueOnce(expired())
      .mockResolvedValueOnce(json(200, ROTATED))
      .mockResolvedValueOnce(json(200, {}))

    // Act
    const pending = authFetch('/api/me')
    await new Promise((resolve) => setTimeout(resolve, 10))
    const callsWhileWriting = fetchSpy.mock.calls.length
    write.resolve()
    await pending

    // Assert
    expect(callsWhileWriting).toBe(2)
    expect(fetchSpy).toHaveBeenCalledTimes(3)
    expect(authorizationOf(2)).toBe('Bearer access-2')
  })

  it('rejects with the store error when the rotated pair cannot be written, and clears the consumed pair', async () => {
    /* The host sees the error, not a rejected session; the pair the server consumed is not kept. */
    // Arrange
    const { store, clear } = spiedStore()
    const failure = new Error('keychain locked')
    store.set = (): Promise<void> => Promise.reject(failure)
    const onSessionExpired = jest.fn()
    const authFetch = createBearerAuthFetch({ baseUrl: BASE, tokenStore: store, onSessionExpired })
    fetchSpy.mockResolvedValueOnce(expired()).mockResolvedValueOnce(json(200, ROTATED))

    // Act
    const pending = authFetch('/api/me')

    // Assert
    await expect(pending).rejects.toBe(failure)
    expect(fetchSpy).toHaveBeenCalledTimes(2)
    expect(clear).toHaveBeenCalledTimes(1)
    expect(onSessionExpired).not.toHaveBeenCalled()
  })

  it('retries with the stored token, without rotating, when another request rotated while it was out', async () => {
    /* Rotating again would present a refresh token the server has already rotated away. */
    // Arrange
    const store = createMemoryTokenStore(PAIR)
    const authFetch = createBearerAuthFetch({ baseUrl: BASE, tokenStore: store })
    const late = deferred<Response>()
    fetchSpy
      .mockReturnValueOnce(late.promise)
      .mockResolvedValueOnce(expired())
      .mockResolvedValueOnce(json(200, ROTATED))
      .mockResolvedValue(json(200, {}))

    // Act
    const pending = authFetch('/api/b')
    await new Promise((resolve) => setTimeout(resolve, 5))
    const first = await authFetch('/api/a')
    late.resolve(expired())
    const response = await pending

    // Assert
    expect(first.status).toBe(200)
    expect(response.status).toBe(200)
    expect(fetchSpy.mock.calls.filter(([i]) => String(i).endsWith('/refresh'))).toHaveLength(1)
    expect(fetchSpy).toHaveBeenCalledTimes(5)
    expect(authorizationOf(4)).toBe('Bearer access-2')
  })

  it('returns the 401 when the host emptied the store after another request rotated', async () => {
    /* A pair rotated and then cleared leaves nothing to retry with. */
    // Arrange
    const store = createMemoryTokenStore(PAIR)
    const authFetch = createBearerAuthFetch({ baseUrl: BASE, tokenStore: store })
    const late = deferred<Response>()
    fetchSpy
      .mockReturnValueOnce(late.promise)
      .mockResolvedValueOnce(expired())
      .mockResolvedValueOnce(json(200, ROTATED))
      .mockResolvedValue(json(200, {}))

    // Act
    const pending = authFetch('/api/b')
    await new Promise((resolve) => setTimeout(resolve, 5))
    await authFetch('/api/a')
    await store.clear()
    late.resolve(expired())
    const response = await pending

    // Assert
    expect(response.status).toBe(401)
    expect(fetchSpy).toHaveBeenCalledTimes(4)
  })

  it('returns the 401 without a refresh when the store emptied before the rotation read it', async () => {
    /* A logout racing the request leaves no refresh token to present. */
    // Arrange
    const store = createMemoryTokenStore(PAIR)
    const authFetch = createBearerAuthFetch({ baseUrl: BASE, tokenStore: store })
    fetchSpy.mockImplementationOnce(async () => {
      await store.clear()
      return expired()
    })

    // Act
    const response = await authFetch('/api/me')

    // Assert
    expect(response.status).toBe(401)
    expect(fetchSpy).toHaveBeenCalledTimes(1)
  })
})

describe('createBearerAuthFetch — a sign-in during a rotation', () => {
  const B_PAIR: AuthTokens = { accessToken: 'access-b', refreshToken: 'refresh-b' }

  /** Signs B in, as every sign-in flow of the client does. */
  async function signInB(store: AuthTokenStore): Promise<void> {
    await persistAuthResult(store, { ...B_PAIR, user: ROTATED.user as never })
  }

  /** Routes the refresh to `refresh`; every request under `expiredTokens` gets the expired 401. */
  function route(refresh: () => Promise<Response>, expiredTokens: string[]): void {
    fetchSpy.mockImplementation((input, init) => {
      if (String(input).endsWith('/auth/refresh')) return refresh()
      const auth = new Headers(init?.headers).get('authorization') ?? ''
      return Promise.resolve(expiredTokens.includes(auth) ? expired() : json(200, {}))
    })
  }

  it("keeps B's pair when A's rotation succeeds after B signed in", async () => {
    /* A's rotated pair belongs to a session the store no longer holds. */
    // Arrange
    const store = createMemoryTokenStore(PAIR)
    const authFetch = createBearerAuthFetch({ baseUrl: BASE, tokenStore: store })
    const refresh = deferred<Response>()
    route(() => refresh.promise, ['Bearer access-1'])

    // Act
    const pending = authFetch('/api/a')
    await new Promise((resolve) => setTimeout(resolve, 10))
    await signInB(store)
    refresh.resolve(json(200, ROTATED))
    const response = await pending

    // Assert
    expect(store.get()).toEqual(B_PAIR)
    expect(response.status).toBe(401)
    expect(fetchSpy).toHaveBeenCalledTimes(2)
  })

  it("keeps B's pair, and reports no expiry, when A's rotation is refused after B signed in", async () => {
    /* The refusal concerns A's session; B's is untouched. The failed rotation is still reported. */
    // Arrange
    const store = createMemoryTokenStore(PAIR)
    const onSessionExpired = jest.fn()
    const onRefreshFailed = jest.fn()
    const authFetch = createBearerAuthFetch({
      baseUrl: BASE,
      tokenStore: store,
      onSessionExpired,
      onRefreshFailed
    })
    const refresh = deferred<Response>()
    route(() => refresh.promise, ['Bearer access-1'])

    // Act
    const pending = authFetch('/api/a')
    await new Promise((resolve) => setTimeout(resolve, 10))
    await signInB(store)
    refresh.resolve(json(401))
    const response = await pending
    await new Promise((resolve) => setTimeout(resolve, 0))

    // Assert
    expect(store.get()).toEqual(B_PAIR)
    expect(response.status).toBe(401)
    expect(onSessionExpired).not.toHaveBeenCalled()
    expect(onRefreshFailed).toHaveBeenCalledWith({ ok: false, reason: 'rejected', status: 401 })
  })

  it("does not replay A's request under B's token", async () => {
    /* A's request body was meant for A's session; sending it under B's token acts as B. */
    // Arrange
    const store = createMemoryTokenStore(PAIR)
    const authFetch = createBearerAuthFetch({ baseUrl: BASE, tokenStore: store })
    const first = deferred<Response>()
    fetchSpy.mockReturnValueOnce(first.promise).mockResolvedValue(json(200, {}))

    // Act
    const pending = authFetch('/api/a', { method: 'POST', body: 'for-a' })
    await new Promise((resolve) => setTimeout(resolve, 5))
    await signInB(store)
    first.resolve(expired())
    const response = await pending

    // Assert
    expect(response.status).toBe(401)
    expect(fetchSpy).toHaveBeenCalledTimes(1)
  })

  it("starts B's own rotation instead of joining A's", async () => {
    /* A's rotation presents A's refresh token; its answer cannot serve a request made under B. */
    // Arrange
    const store = createMemoryTokenStore(PAIR)
    const authFetch = createBearerAuthFetch({ baseUrl: BASE, tokenStore: store })
    const refreshA = deferred<Response>()
    const ROTATED_B = { user: ROTATED.user, accessToken: 'access-b2', refreshToken: 'refresh-b2' }
    const answers = [refreshA.promise, Promise.resolve(json(200, ROTATED_B))]
    route(() => answers.shift() as Promise<Response>, ['Bearer access-1', 'Bearer access-b'])

    // Act
    const pendingA = authFetch('/api/a')
    await new Promise((resolve) => setTimeout(resolve, 10))
    await signInB(store)
    const pendingB = authFetch('/api/b')
    await new Promise((resolve) => setTimeout(resolve, 10))
    refreshA.resolve(json(200, ROTATED))
    const [responseA, responseB] = await Promise.all([pendingA, pendingB])

    // Assert
    const bodies = fetchSpy.mock.calls
      .filter(([input]) => String(input).endsWith('/refresh'))
      .map(([, init]) => JSON.parse(String(init?.body)) as unknown)
    expect(bodies).toEqual([{ refreshToken: 'refresh-1' }, { refreshToken: 'refresh-b' }])
    expect(responseB.status).toBe(200)
    expect(responseA.status).toBe(401)
    expect(store.get()).toEqual({ accessToken: 'access-b2', refreshToken: 'refresh-b2' })
  })

  it('keeps a newer rotation joinable after the stale one settles', async () => {
    /* The stale rotation, settling last, must not drop the entry of the rotation that replaced it. */
    // Arrange
    const store = createMemoryTokenStore(PAIR)
    const authFetch = createBearerAuthFetch({ baseUrl: BASE, tokenStore: store })
    const refreshA = deferred<Response>()
    const refreshB = deferred<Response>()
    const ROTATED_B = { user: ROTATED.user, accessToken: 'access-b2', refreshToken: 'refresh-b2' }
    const answers = [refreshA.promise, refreshB.promise]
    route(() => answers.shift() as Promise<Response>, ['Bearer access-1', 'Bearer access-b'])

    // Act
    const pendingA = authFetch('/api/a')
    await new Promise((resolve) => setTimeout(resolve, 10))
    await signInB(store)
    const pendingB1 = authFetch('/api/b1')
    await new Promise((resolve) => setTimeout(resolve, 10))
    refreshA.resolve(json(200, ROTATED))
    await pendingA
    const pendingB2 = authFetch('/api/b2')
    await new Promise((resolve) => setTimeout(resolve, 10))
    refreshB.resolve(json(200, ROTATED_B))
    const responses = await Promise.all([pendingB1, pendingB2])

    // Assert
    expect(fetchSpy.mock.calls.filter(([i]) => String(i).endsWith('/refresh'))).toHaveLength(2)
    expect(responses.map((r) => r.status)).toEqual([200, 200])
  })
})

describe('createBearerAuthFetch — replay', () => {
  it('retries a Request input with its spare clone', async () => {
    /* The first send consumed the Request; the retry needs an untouched copy of it. */
    // Arrange
    const authFetch = createBearerAuthFetch({
      baseUrl: BASE,
      tokenStore: createMemoryTokenStore(PAIR)
    })
    fetchSpy
      .mockResolvedValueOnce(expired())
      .mockResolvedValueOnce(json(200, ROTATED))
      .mockResolvedValueOnce(json(200, {}))
    const request = new Request(`${BASE}/api/items`, { method: 'POST', body: 'payload' })

    // Act
    const response = await authFetch(request)

    // Assert
    expect(response.status).toBe(200)
    const retried = fetchSpy.mock.calls[2]?.[0]
    expect(retried).toBeInstanceOf(Request)
    expect(retried).not.toBe(request)
    expect(authorizationOf(2)).toBe('Bearer access-2')
  })

  it('returns the 401 for a streamed body, which cannot be sent twice, after storing the new pair', async () => {
    /* The rotation still happened, so the next request goes out with the new token. */
    // Arrange
    const store = createMemoryTokenStore(PAIR)
    const authFetch = createBearerAuthFetch({ baseUrl: BASE, tokenStore: store })
    fetchSpy.mockResolvedValueOnce(expired()).mockResolvedValueOnce(json(200, ROTATED))
    const body = new ReadableStream({ start: (c) => c.close() })

    // Act
    const response = await authFetch('/api/upload', {
      method: 'POST',
      body,
      duplex: 'half'
    } as RequestInit)

    // Assert
    expect(response.status).toBe(401)
    expect(fetchSpy).toHaveBeenCalledTimes(2)
    expect((store.get() as AuthTokens | null)?.accessToken).toBe('access-2')
  })
})
