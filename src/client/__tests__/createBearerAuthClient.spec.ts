/**
 * Unit tests for `createBearerAuthClient`: every flow that returns a session writes the pair to
 * the store, `refresh()` shares the wrapper's rotation, and `logout()` clears the store whatever
 * the server answers.
 */

import { AuthClientError } from '@bymax-one/nest-auth/shared'

import { createBearerAuthClient } from '../createBearerAuthClient'
import { type AuthTokens, type AuthTokenStore, createMemoryTokenStore } from '../tokenStore'

type FetchSpy = jest.Mock<Promise<Response>, [RequestInfo | URL, RequestInit?]>

const BASE = 'https://api.example.com'
const PAIR: AuthTokens = { accessToken: 'access-1', refreshToken: 'refresh-1' }
const USER = { id: 'u1', email: 'a@example.com' }
const SESSION = { user: USER, accessToken: 'access-2', refreshToken: 'refresh-2' }
const LOGIN = { email: 'a@example.com', password: 'pw', tenantId: 't' }

let fetchSpy: FetchSpy

beforeEach(() => {
  fetchSpy = jest.fn()
  globalThis.fetch = fetchSpy
})

/** A JSON response; `undefined` sends no body. */
function json(status: number, body?: unknown): Response {
  return new Response(body === undefined ? null : JSON.stringify(body), { status })
}

/** A client over a memory store. */
function setup(initial?: AuthTokens): {
  auth: ReturnType<typeof createBearerAuthClient>
  store: AuthTokenStore
} {
  const store = createMemoryTokenStore(initial)
  return { auth: createBearerAuthClient({ baseUrl: BASE, tokenStore: store }), store }
}

describe('createBearerAuthClient — flows that start a session', () => {
  it('stores the pair a login returns, and sends no token to the login route', async () => {
    /* Login issues the session, so it must not carry a stale one. */
    // Arrange
    const { auth, store } = setup(PAIR)
    fetchSpy.mockResolvedValueOnce(json(200, SESSION))

    // Act
    const result = await auth.login(LOGIN)

    // Assert
    expect(result).toEqual(SESSION)
    expect(store.get()).toEqual({ accessToken: 'access-2', refreshToken: 'refresh-2' })
    expect(fetchSpy.mock.calls[0]?.[0]).toBe(`${BASE}/auth/login`)
    expect(new Headers(fetchSpy.mock.calls[0]?.[1]?.headers).get('authorization')).toBeNull()
  })

  it('stores nothing for a login that asks for MFA, then stores the pair the challenge returns', async () => {
    /* The temp token is not a session; the challenge answer is. */
    // Arrange
    const { auth, store } = setup()
    fetchSpy
      .mockResolvedValueOnce(json(200, { mfaRequired: true, mfaTempToken: 'tmp' }))
      .mockResolvedValueOnce(json(200, SESSION))

    // Act
    const challenge = await auth.login(LOGIN)
    const stored = store.get()
    const result = await auth.mfaChallenge('tmp', '123456')

    // Assert
    expect(challenge).toEqual({ mfaRequired: true, mfaTempToken: 'tmp' })
    expect(stored).toBeNull()
    expect(result).toEqual(SESSION)
    expect(store.get()).toEqual({ accessToken: 'access-2', refreshToken: 'refresh-2' })
    expect(JSON.parse(String(fetchSpy.mock.calls[1]?.[1]?.body))).toEqual({
      mfaTempToken: 'tmp',
      code: '123456'
    })
  })

  it('stores the pair a registration returns', async () => {
    /* The server signs a new account in, so the store holds its session. */
    // Arrange
    const { auth, store } = setup()
    fetchSpy.mockResolvedValueOnce(json(201, SESSION))

    // Act
    const result = await auth.register({ ...LOGIN, name: 'A' })

    // Assert
    expect(result).toEqual(SESSION)
    expect(store.get()).toEqual({ accessToken: 'access-2', refreshToken: 'refresh-2' })
  })

  it('refuses a session answer without a pair, as a cookie-mode server sends', async () => {
    /* Storing an empty token would leave the client thinking it is signed in. */
    // Arrange
    const { auth, store } = setup()
    fetchSpy.mockResolvedValueOnce(json(200, { user: USER, accessToken: '' }))

    // Act
    const pending = auth.login(LOGIN)

    // Assert
    await expect(pending).rejects.toBeInstanceOf(TypeError)
    expect(store.get()).toBeNull()
  })

  it('reuses the base client for the flows that need no token handling', async () => {
    /* getMe goes through the bearer wrapper, so it carries the token. */
    // Arrange
    const { auth } = setup(PAIR)
    fetchSpy.mockResolvedValueOnce(json(200, USER))

    // Act
    const me = await auth.getMe()

    // Assert
    expect(me).toEqual(USER)
    expect(new Headers(fetchSpy.mock.calls[0]?.[1]?.headers).get('authorization')).toBe(
      'Bearer access-1'
    )
  })
})

describe('createBearerAuthClient — refresh', () => {
  it('rotates the pair and returns the new session', async () => {
    /* An explicit refresh presents the stored refresh token in the body. */
    // Arrange
    const { auth, store } = setup(PAIR)
    fetchSpy.mockResolvedValueOnce(json(200, SESSION))

    // Act
    const result = await auth.refresh()

    // Assert
    expect(result).toEqual(SESSION)
    expect(store.get()).toEqual({ accessToken: 'access-2', refreshToken: 'refresh-2' })
    expect(JSON.parse(String(fetchSpy.mock.calls[0]?.[1]?.body))).toEqual({
      refreshToken: 'refresh-1'
    })
  })

  it('shares one rotation between concurrent calls', async () => {
    /* Two explicit refreshes must not present the same refresh token twice. */
    // Arrange
    const { auth } = setup(PAIR)
    fetchSpy.mockResolvedValue(json(200, SESSION))

    // Act
    await Promise.all([auth.refresh(), auth.refresh()])

    // Assert
    expect(fetchSpy).toHaveBeenCalledTimes(1)
  })

  it('starts a new rotation once the previous one has settled', async () => {
    /* A settled rotation is not joined: the second refresh presents the token the first stored. */
    // Arrange
    const { auth } = setup(PAIR)
    const NEXT = { user: USER, accessToken: 'access-3', refreshToken: 'refresh-3' }
    fetchSpy.mockResolvedValueOnce(json(200, SESSION)).mockResolvedValueOnce(json(200, NEXT))

    // Act
    await auth.refresh()
    const second = await auth.refresh()

    // Assert
    expect(second).toEqual(NEXT)
    expect(JSON.parse(String(fetchSpy.mock.calls[1]?.[1]?.body))).toEqual({
      refreshToken: 'refresh-2'
    })
  })

  it.each([
    ['an empty store', undefined, undefined, 401, 'No session to refresh'],
    ['a refused token', PAIR, json(401), 401, 'Refresh failed: rejected'],
    ['an outage', PAIR, json(503), 503, 'Refresh failed: unavailable'],
    ['no network', PAIR, new TypeError('offline'), 0, 'Refresh failed: unreachable']
  ])('throws an AuthClientError for %s', async (_label, initial, answer, status, message) => {
    /* The status tells AuthProvider whether the answer is final: 401 is, 503 and 0 are not. */
    // Arrange
    const { auth } = setup(initial)
    if (answer instanceof Response) fetchSpy.mockResolvedValueOnce(answer)
    else if (answer !== undefined) fetchSpy.mockRejectedValueOnce(answer)

    // Act
    const pending = auth.refresh()

    // Assert
    await expect(pending).rejects.toEqual(new AuthClientError(message, status))
    await expect(pending).rejects.toMatchObject({ status })
  })
})

describe('createBearerAuthClient — logout', () => {
  it('sends both tokens, the access token as a header and the refresh token in the body', async () => {
    /* The server revokes the session named by the refresh token. */
    // Arrange
    const { auth, store } = setup(PAIR)
    fetchSpy.mockResolvedValueOnce(json(204))

    // Act
    await auth.logout()

    // Assert
    const [url, init] = fetchSpy.mock.calls[0] ?? []
    expect(url).toBe(`${BASE}/auth/logout`)
    expect(init?.method).toBe('POST')
    expect(init?.redirect).toBe('manual')
    expect(new Headers(init?.headers).get('authorization')).toBe('Bearer access-1')
    expect(JSON.parse(String(init?.body))).toEqual({ refreshToken: 'refresh-1' })
    expect(store.get()).toBeNull()
  })

  it('clears the store when the server fails, and still rejects', async () => {
    /* The device forgets the session whatever happens; the caller learns the server did not
       confirm it. */
    // Arrange
    const { auth, store } = setup(PAIR)
    fetchSpy.mockResolvedValueOnce(json(503, { message: 'down', statusCode: 503, error: 'x' }))

    // Act
    const pending = auth.logout()

    // Assert
    await expect(pending).rejects.toMatchObject({ status: 503 })
    expect(store.get()).toBeNull()
  })

  it('clears the store when the server cannot be reached', async () => {
    /* No answer at all is still no reason to keep the tokens on the device. */
    // Arrange
    const { auth, store } = setup(PAIR)
    fetchSpy.mockRejectedValueOnce(new TypeError('offline'))

    // Act
    const pending = auth.logout()

    // Assert
    await expect(pending).rejects.toBeInstanceOf(TypeError)
    expect(store.get()).toBeNull()
  })

  it.each([
    ['answers', (): Promise<Response> => Promise.resolve(json(204))],
    ['fails', (): Promise<Response> => Promise.resolve(json(503))],
    ['cannot be reached', (): Promise<Response> => Promise.reject(new TypeError('offline'))]
  ])(
    'leaves the store empty when a rotation answers after a logout whose server %s',
    async (_label, logoutAnswer) => {
      /* The rotation started from the session the logout ended: its pair must not sign the device
         back in, and the next request goes out without a token. */
      // Arrange
      const { auth, store } = setup(PAIR)
      let answerRefresh!: (response: Response) => void
      const refresh = new Promise<Response>((resolve) => {
        answerRefresh = resolve
      })
      fetchSpy.mockImplementation((input, init) => {
        const url = String(input)
        if (url.endsWith('/auth/refresh')) return refresh
        if (url.endsWith('/auth/logout')) return logoutAnswer()
        const authorization = new Headers(init?.headers).get('authorization')
        return Promise.resolve(
          authorization === 'Bearer access-1'
            ? new Response(JSON.stringify({ error: { code: 'auth.token_invalid' } }), {
                status: 401,
                headers: { 'Content-Type': 'application/json' }
              })
            : json(200, {})
        )
      })

      // Act
      const pending = auth.authFetch('/api/me')
      await new Promise((resolve) => setTimeout(resolve, 10))
      await auth.logout().catch(() => undefined)
      answerRefresh(json(200, SESSION))
      const response = await pending
      await auth.authFetch('/api/next')

      // Assert
      expect(store.get()).toBeNull()
      expect(response.status).toBe(401)
      const last = fetchSpy.mock.calls.at(-1)
      expect(last?.[0]).toBe(`${BASE}/api/next`)
      expect(new Headers(last?.[1]?.headers).get('authorization')).toBeNull()
    }
  )

  it('sends nothing when the store is empty', async () => {
    /* There is no session to revoke. */
    // Arrange
    const { auth } = setup()

    // Act
    await auth.logout()

    // Assert
    expect(fetchSpy).not.toHaveBeenCalled()
  })
})

describe('createBearerAuthClient — getMe after a failed rotation', () => {
  it.each([
    ['answers 503', (): Promise<Response> => Promise.resolve(json(503)), 503],
    ['answers 429', (): Promise<Response> => Promise.resolve(json(429)), 429],
    ['cannot be reached', (): Promise<Response> => Promise.reject(new TypeError('offline')), 0]
  ])(
    'reports the failed rotation, not a refused session, when auth/refresh %s',
    async (_name, refreshAnswer, status) => {
      // Arrange
      const { auth, store } = setup(PAIR)
      fetchSpy.mockResolvedValueOnce(json(401)).mockImplementationOnce(refreshAnswer)

      // Act
      const read = auth.getMe()

      // Assert
      await expect(read).rejects.toMatchObject({ status })
      expect(store.get()).toEqual(PAIR)
    }
  )

  it('keeps the 401 and clears the store when auth/refresh refuses the refresh token', async () => {
    // Arrange
    const { auth, store } = setup(PAIR)
    fetchSpy.mockResolvedValueOnce(json(401)).mockResolvedValueOnce(json(401))

    // Act
    const read = auth.getMe()

    // Assert
    await expect(read).rejects.toMatchObject({ status: 401 })
    await expect(read).rejects.not.toThrow('Refresh failed')
    expect(store.get()).toBeNull()
  })

  it.each([
    ['answers 500', (): Promise<Response> => Promise.resolve(json(500)), { status: 500 }],
    [
      'fails with an error that is not an AuthClientError',
      (): Promise<Response> => Promise.reject(Object.assign(new Error('boom'), { status: 401 })),
      { message: 'boom' }
    ]
  ])(
    'keeps the failure of a read that overlapped another read whose rotation failed, when it %s',
    async (_name, answer, expected) => {
      // Arrange
      const { auth } = setup(PAIR)
      let settle = (): void => undefined
      const held = new Promise<Response>((resolve, reject) => {
        settle = (): void => {
          answer().then(resolve, reject)
        }
      })
      fetchSpy
        .mockReturnValueOnce(held)
        .mockResolvedValueOnce(json(401))
        .mockResolvedValueOnce(json(503))
      const overlapped = auth.getMe()

      // Act
      await expect(auth.getMe()).rejects.toMatchObject({ status: 503 })
      settle()

      // Assert
      await expect(overlapped).rejects.toMatchObject(expected)
    }
  )

  it('reports the failed rotation to a read of a second client that joined the rotation the first started', async () => {
    // Arrange
    const { auth: first, store } = setup(PAIR)
    const second = createBearerAuthClient({ baseUrl: BASE, tokenStore: store })
    fetchSpy.mockImplementation((input) =>
      Promise.resolve(String(input).endsWith('/auth/refresh') ? json(503) : json(401))
    )

    // Act
    const reads = Promise.allSettled([first.getMe(), second.getMe()])

    // Assert
    const [firstRead, secondRead] = await reads
    expect(firstRead).toMatchObject({ status: 'rejected', reason: { status: 503 } })
    expect(secondRead).toMatchObject({ status: 'rejected', reason: { status: 503 } })
    expect(
      fetchSpy.mock.calls.filter(([input]) => String(input).endsWith('/auth/refresh'))
    ).toHaveLength(1)
    expect(store.get()).toEqual(PAIR)
  })

  it("keeps the refusal of a read whose own rotation was rejected after another call's rotation failed meanwhile", async () => {
    // Arrange
    const { auth, store } = setup(PAIR)
    let releaseMe: (response: Response) => void = () => undefined
    let refreshes = 0
    fetchSpy.mockImplementation((input) => {
      if (String(input).endsWith('/auth/refresh')) {
        refreshes += 1
        return Promise.resolve(
          refreshes === 1 ? json(503) : json(401, { code: 'auth.refresh_token_invalid' })
        )
      }
      return new Promise<Response>((resolve) => {
        releaseMe = resolve
      })
    })
    const read = auth.getMe()
    await expect(auth.refresh()).rejects.toMatchObject({ status: 503 })

    // Act
    releaseMe(json(401))

    // Assert
    await expect(read).rejects.toMatchObject({ status: 401 })
    expect(store.get()).toBeNull()
  })

  it('keeps the 401 of a read that no failed rotation preceded, after an earlier read whose rotation failed', async () => {
    // Arrange
    const { auth } = setup(PAIR)
    fetchSpy
      .mockResolvedValueOnce(json(401))
      .mockResolvedValueOnce(json(503))
      .mockResolvedValueOnce(json(401, { code: 'auth.invalid_credentials' }))
    await expect(auth.getMe()).rejects.toMatchObject({ status: 503 })

    // Act
    const read = auth.getMe()

    // Assert
    await expect(read).rejects.toMatchObject({ status: 401 })
    expect(fetchSpy).toHaveBeenCalledTimes(3)
  })

  it.each([
    [403, 0],
    [404, 0],
    [400, 0],
    [429, 429],
    [500, 500],
    [503, 503]
  ])(
    'reports a read whose rotation answered %i as status %i and keeps the session',
    async (answered, reported) => {
      /* A 403 without a terminal code or a 404 can come from a proxy or a wrong route prefix. */
      // Arrange
      const { auth, store } = setup(PAIR)
      fetchSpy.mockResolvedValueOnce(json(401)).mockResolvedValueOnce(json(answered))

      // Act
      const read = auth.getMe()

      // Assert
      await expect(read).rejects.toMatchObject({
        message: 'Refresh failed: unavailable',
        status: reported
      })
      expect(store.get()).toEqual(PAIR)
    }
  )

  it('keeps the explicit refresh() status for a 403 or a 404 as 0 too', async () => {
    // Arrange
    const { auth } = setup(PAIR)
    fetchSpy.mockResolvedValueOnce(json(404))

    // Act
    const refreshed = auth.refresh()

    // Assert
    await expect(refreshed).rejects.toMatchObject({ status: 0 })
  })

  it('clears the store and reports the expiry when an explicit refresh() meets an unverified email', async () => {
    /* The refresh token is spent and the server refused it, even though the access token is valid. */
    // Arrange
    const store = createMemoryTokenStore(PAIR)
    const onSessionExpired = jest.fn()
    const auth = createBearerAuthClient({ baseUrl: BASE, tokenStore: store, onSessionExpired })
    fetchSpy.mockResolvedValueOnce(json(403, { error: { code: 'auth.email_not_verified' } }))

    // Act
    const refreshed = auth.refresh()

    // Assert
    await expect(refreshed).rejects.toMatchObject({ status: 403 })
    expect(store.get()).toBeNull()
    expect(onSessionExpired).toHaveBeenCalledTimes(1)
  })

  it("keeps the 401 of a read whose session was refused while another call's rotation failed", async () => {
    /* The read never awaited a rotation, so no failure is its own. */
    // Arrange
    const { auth } = setup(PAIR)
    let releaseMe: (response: Response) => void = () => undefined
    fetchSpy.mockImplementation((input) => {
      if (String(input).endsWith('/auth/refresh')) return Promise.resolve(json(503))
      return new Promise<Response>((resolve) => {
        releaseMe = resolve
      })
    })
    const read = auth.getMe()
    await expect(auth.refresh()).rejects.toMatchObject({ status: 503 })

    // Act
    releaseMe(json(401, { code: 'auth.token_revoked' }))

    // Assert
    await expect(read).rejects.toMatchObject({ status: 401 })
  })

  it('keeps the 401 of a read whose own rotation was refused, not a transient failure', async () => {
    // Arrange
    const { auth, store } = setup(PAIR)
    fetchSpy
      .mockResolvedValueOnce(json(401, { code: 'auth.token_invalid' }))
      .mockResolvedValueOnce(json(401))

    // Act
    const read = auth.getMe()

    // Assert
    await expect(read).rejects.toMatchObject({ status: 401 })
    await expect(read).rejects.not.toMatchObject({
      message: expect.stringContaining('Refresh failed')
    })
    expect(store.get()).toBeNull()
  })

  it('reads the signed-in user with a GET that carries the access token', async () => {
    // Arrange
    const { auth } = setup(PAIR)
    fetchSpy.mockResolvedValueOnce(json(200, {}))

    // Act
    await auth.getMe()

    // Assert
    const init = fetchSpy.mock.calls[0]?.[1]
    expect(init?.method).toBe('GET')
    expect(new Headers(init?.headers).get('authorization')).toBe(`Bearer ${PAIR.accessToken}`)
  })

  it('leaves no unread body behind on the 401 it replaces with the rotation failure', async () => {
    // Arrange
    const { auth } = setup(PAIR)
    const expired = json(401, { code: 'auth.token_invalid' })
    fetchSpy.mockResolvedValueOnce(expired).mockResolvedValueOnce(json(503))

    // Act
    await expect(auth.getMe()).rejects.toMatchObject({ status: 503 })

    // Assert
    expect(expired.bodyUsed).toBe(true)
  })
})
