/**
 * Unit tests for `createPlatformAuthClient`: the platform flows write the pair to the store, the
 * MFA temp token never reaches it, the rotation goes through `platform/refresh`, the routes that
 * issue or end a session never trigger a refresh, and a store belongs to one plane.
 */

import { AuthClientError } from '@bymax-one/nest-auth/shared'

import { createBearerAuthClient } from '../createBearerAuthClient'
import { createBearerAuthFetch } from '../createBearerAuthFetch'
import { createPlatformAuthClient } from '../createPlatformAuthClient'
import { AuthTokenStorePlaneError } from '../storePlane'
import { type AuthTokens, type AuthTokenStore, createMemoryTokenStore } from '../tokenStore'

type FetchSpy = jest.Mock<Promise<Response>, [RequestInfo | URL, RequestInit?]>

const BASE = 'https://api.example.com'
const PAIR: AuthTokens = { accessToken: 'access-1', refreshToken: 'refresh-1' }
const ADMIN = { id: 'a1', email: 'root@example.com', name: 'Root', role: 'admin', status: 'active' }
const SESSION = { admin: ADMIN, accessToken: 'access-2', refreshToken: 'refresh-2' }
const LOGIN = { email: 'root@example.com', password: 'pw' }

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
  platform: ReturnType<typeof createPlatformAuthClient>
  store: AuthTokenStore
} {
  const store = createMemoryTokenStore(initial)
  return { platform: createPlatformAuthClient({ baseUrl: BASE, tokenStore: store }), store }
}

/** The URLs the fetch spy was called with, in order. */
function urls(): string[] {
  return fetchSpy.mock.calls.map(([input]) => String(input))
}

/** The Authorization header of a call, or `null`. */
function authorizationOf(call: number): string | null {
  return new Headers(fetchSpy.mock.calls[call]?.[1]?.headers).get('authorization')
}

describe('createPlatformAuthClient — flows that start a session', () => {
  it('stores the pair a login returns and sends no token to the login route', async () => {
    // Arrange
    const { platform, store } = setup(PAIR)
    fetchSpy.mockResolvedValueOnce(json(200, SESSION))

    // Act
    const result = await platform.login(LOGIN)

    // Assert
    expect(result).toEqual(SESSION)
    expect(store.get()).toEqual({ accessToken: 'access-2', refreshToken: 'refresh-2' })
    expect(urls()).toEqual([`${BASE}/auth/platform/login`])
    expect(fetchSpy.mock.calls[0]?.[1]?.method).toBe('POST')
    expect(JSON.parse(String(fetchSpy.mock.calls[0]?.[1]?.body))).toEqual(LOGIN)
    expect(authorizationOf(0)).toBeNull()
  })

  it('leaves the store empty after a login that asks for MFA, then stores the challenge answer', async () => {
    // Arrange
    const { platform, store } = setup()
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined)
    const log = jest.spyOn(console, 'log').mockImplementation(() => undefined)
    fetchSpy
      .mockResolvedValueOnce(json(200, { mfaRequired: true, mfaTempToken: 'temp-secret' }))
      .mockResolvedValueOnce(json(200, SESSION))

    // Act
    const challenge = await platform.login(LOGIN)
    const heldAfterLogin = store.get()
    const result = await platform.mfaChallenge('temp-secret', '123456')

    // Assert
    expect(challenge).toEqual({ mfaRequired: true, mfaTempToken: 'temp-secret' })
    expect(heldAfterLogin).toBeNull()
    expect(result).toEqual(SESSION)
    expect(store.get()).toEqual({ accessToken: 'access-2', refreshToken: 'refresh-2' })
    expect(urls()[1]).toBe(`${BASE}/auth/platform/mfa/challenge`)
    expect(fetchSpy.mock.calls[1]?.[1]?.method).toBe('POST')
    expect(JSON.parse(String(fetchSpy.mock.calls[1]?.[1]?.body))).toEqual({
      mfaTempToken: 'temp-secret',
      code: '123456'
    })
    expect(JSON.stringify([warn.mock.calls, log.mock.calls])).not.toContain('temp-secret')
    warn.mockRestore()
    log.mockRestore()
  })

  it('leaves the store as it was when the login is refused', async () => {
    // Arrange
    const { platform, store } = setup(PAIR)
    fetchSpy.mockResolvedValueOnce(json(401, { code: 'auth.invalid_credentials' }))

    // Act
    const failure = platform.login(LOGIN)

    // Assert
    await expect(failure).rejects.toMatchObject({ status: 401 })
    expect(store.get()).toEqual(PAIR)
  })
})

describe('createPlatformAuthClient — refresh and sign-out', () => {
  it('rotates through platform/refresh with the stored token in the body and stores the new pair', async () => {
    // Arrange
    const { platform, store } = setup(PAIR)
    fetchSpy.mockResolvedValueOnce(json(200, SESSION))

    // Act
    const result = await platform.refresh()

    // Assert
    expect(result).toEqual(SESSION)
    expect(urls()).toEqual([`${BASE}/auth/platform/refresh`])
    expect(JSON.parse(String(fetchSpy.mock.calls[0]?.[1]?.body))).toEqual({
      refreshToken: 'refresh-1'
    })
    expect(store.get()).toEqual({ accessToken: 'access-2', refreshToken: 'refresh-2' })
  })

  it('answers 401 without a request when the store is empty', async () => {
    // Arrange
    const { platform } = setup()

    // Act
    const failure = platform.refresh()

    // Assert
    await expect(failure).rejects.toMatchObject({
      name: 'AuthClientError',
      status: 401,
      message: 'No platform session to refresh'
    })
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it('clears the store when the server refuses the refresh token', async () => {
    // Arrange
    const { platform, store } = setup(PAIR)
    fetchSpy.mockResolvedValueOnce(json(401, { code: 'auth.refresh_token_invalid' }))

    // Act
    const failure = platform.refresh()

    // Assert
    await expect(failure).rejects.toBeInstanceOf(AuthClientError)
    expect(store.get()).toBeNull()
  })

  it('keeps the store when the server answers a 503, and reports the status', async () => {
    // Arrange
    const { platform, store } = setup(PAIR)
    fetchSpy.mockResolvedValueOnce(json(503))

    // Act
    const failure = platform.refresh()

    // Assert
    await expect(failure).rejects.toMatchObject({ status: 503 })
    expect(store.get()).toEqual(PAIR)
  })

  it('sends both tokens to platform/logout and clears the store', async () => {
    // Arrange
    const { platform, store } = setup(PAIR)
    fetchSpy.mockResolvedValueOnce(json(204))

    // Act
    await platform.logout()

    // Assert
    expect(urls()).toEqual([`${BASE}/auth/platform/logout`])
    expect(authorizationOf(0)).toBe('Bearer access-1')
    expect(JSON.parse(String(fetchSpy.mock.calls[0]?.[1]?.body))).toEqual({
      refreshToken: 'refresh-1'
    })
    expect(store.get()).toBeNull()
  })

  it('clears the store and still rejects when the server answers a 500 to the logout', async () => {
    // Arrange
    const { platform, store } = setup(PAIR)
    fetchSpy.mockResolvedValueOnce(json(500))

    // Act
    const failure = platform.logout()

    // Assert
    await expect(failure).rejects.toMatchObject({ status: 500 })
    expect(store.get()).toBeNull()
  })
})

describe('createPlatformAuthClient — getMe and the automatic rotation', () => {
  it('reads the administrator with the stored access token', async () => {
    // Arrange
    const { platform } = setup(PAIR)
    fetchSpy.mockResolvedValueOnce(json(200, ADMIN))

    // Act
    const admin = await platform.getMe()

    // Assert
    expect(admin).toEqual(ADMIN)
    expect(urls()).toEqual([`${BASE}/auth/platform/me`])
    expect(authorizationOf(0)).toBe('Bearer access-1')
    expect(fetchSpy.mock.calls[0]?.[1]?.method).toBe('GET')
  })

  it('aborts the read when the caller aborts the signal it passed', async () => {
    // Arrange
    const { platform } = setup(PAIR)
    const controller = new AbortController()
    fetchSpy.mockImplementation(
      (_input, init) =>
        new Promise<Response>((_resolve, reject) => {
          const signal = init?.signal
          if (signal?.aborted === true) reject(new Error('aborted'))
          signal?.addEventListener('abort', () => reject(new Error('aborted')))
        })
    )

    // Act
    const read = platform.getMe({ signal: controller.signal })
    controller.abort()

    // Assert
    await expect(read).rejects.toThrow('aborted')
  })

  it('rotates through platform/refresh on an expired-token 401 and retries once with the new token', async () => {
    // Arrange
    const { platform, store } = setup(PAIR)
    fetchSpy
      .mockResolvedValueOnce(json(401))
      .mockResolvedValueOnce(json(200, SESSION))
      .mockResolvedValueOnce(json(200, ADMIN))

    // Act
    const admin = await platform.getMe()

    // Assert
    expect(admin).toEqual(ADMIN)
    expect(urls()).toEqual([
      `${BASE}/auth/platform/me`,
      `${BASE}/auth/platform/refresh`,
      `${BASE}/auth/platform/me`
    ])
    expect(authorizationOf(2)).toBe('Bearer access-2')
    expect(store.get()).toEqual({ accessToken: 'access-2', refreshToken: 'refresh-2' })
  })

  it.each([
    ['answers 503', (): Promise<Response> => Promise.resolve(json(503)), 503],
    ['answers 429', (): Promise<Response> => Promise.resolve(json(429)), 429],
    ['cannot be reached', (): Promise<Response> => Promise.reject(new TypeError('offline')), 0]
  ])(
    'reports the failed rotation, not a refused session, when platform/refresh %s',
    async (_name, refreshAnswer, status) => {
      // Arrange
      const { platform, store } = setup(PAIR)
      fetchSpy.mockResolvedValueOnce(json(401)).mockImplementationOnce(refreshAnswer)

      // Act
      const read = platform.getMe()

      // Assert
      await expect(read).rejects.toMatchObject({ status })
      expect(store.get()).toEqual(PAIR)
    }
  )

  it('keeps the 401 and clears the store when platform/refresh refuses the refresh token', async () => {
    // Arrange
    const { platform, store } = setup(PAIR)
    fetchSpy.mockResolvedValueOnce(json(401)).mockResolvedValueOnce(json(401))

    // Act
    const read = platform.getMe()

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
      const { platform } = setup(PAIR)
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
      const overlapped = platform.getMe()

      // Act
      await expect(platform.getMe()).rejects.toMatchObject({ status: 503 })
      settle()

      // Assert
      await expect(overlapped).rejects.toMatchObject(expected)
    }
  )

  it('reports the failed rotation to a read of a second client that joined the rotation the first started', async () => {
    // Arrange
    const { platform: first, store } = setup(PAIR)
    const second = createPlatformAuthClient({ baseUrl: BASE, tokenStore: store })
    fetchSpy.mockImplementation((input) =>
      Promise.resolve(String(input).endsWith('/auth/platform/refresh') ? json(503) : json(401))
    )

    // Act
    const reads = Promise.allSettled([first.getMe(), second.getMe()])

    // Assert
    const [firstRead, secondRead] = await reads
    expect(firstRead).toMatchObject({ status: 'rejected', reason: { status: 503 } })
    expect(secondRead).toMatchObject({ status: 'rejected', reason: { status: 503 } })
    expect(
      fetchSpy.mock.calls.filter(([input]) => String(input).endsWith('/auth/platform/refresh'))
    ).toHaveLength(1)
    expect(store.get()).toEqual(PAIR)
  })

  it("keeps the refusal of a read whose own rotation was rejected after another call's rotation failed meanwhile", async () => {
    // Arrange
    const { platform, store } = setup(PAIR)
    let releaseMe: (response: Response) => void = () => undefined
    let refreshes = 0
    fetchSpy.mockImplementation((input) => {
      if (String(input).endsWith('/platform/refresh')) {
        refreshes += 1
        return Promise.resolve(
          refreshes === 1 ? json(503) : json(401, { code: 'auth.refresh_token_invalid' })
        )
      }
      return new Promise<Response>((resolve) => {
        releaseMe = resolve
      })
    })
    const read = platform.getMe()
    await expect(platform.refresh()).rejects.toMatchObject({ status: 503 })

    // Act
    releaseMe(json(401))

    // Assert
    await expect(read).rejects.toMatchObject({ status: 401 })
    expect(store.get()).toBeNull()
  })

  it('keeps the 401 of a read that no failed rotation preceded, after an earlier read whose rotation failed', async () => {
    // Arrange
    const { platform } = setup(PAIR)
    fetchSpy
      .mockResolvedValueOnce(json(401))
      .mockResolvedValueOnce(json(503))
      .mockResolvedValueOnce(json(401, { code: 'auth.invalid_credentials' }))
    await expect(platform.getMe()).rejects.toMatchObject({ status: 503 })

    // Act
    const read = platform.getMe()

    // Assert
    await expect(read).rejects.toMatchObject({ status: 401 })
    expect(urls()).toHaveLength(3)
  })

  it.each([
    ['platform/login', (p: ReturnType<typeof setup>['platform']) => p.login(LOGIN)],
    ['platform/logout', (p: ReturnType<typeof setup>['platform']) => p.logout()],
    [
      'platform/refresh',
      (p: ReturnType<typeof setup>['platform']) => p.authFetch(`${BASE}/auth/platform/refresh`)
    ]
  ])('makes no refresh request when %s answers 401', async (route, call) => {
    // Arrange
    const { platform } = setup(PAIR)
    fetchSpy.mockResolvedValue(json(401))

    // Act
    await Promise.allSettled([call(platform)])

    // Assert
    expect(urls()).toEqual([`${BASE}/auth/${route}`])
  })
})

describe('createPlatformAuthClient — a store belongs to one plane', () => {
  it('refuses a store a tenant bearer client was built over, with a typed code', () => {
    // Arrange
    const store = createMemoryTokenStore()
    createBearerAuthClient({ baseUrl: BASE, tokenStore: store })

    // Act
    const build = (): unknown => createPlatformAuthClient({ baseUrl: BASE, tokenStore: store })

    // Assert
    expect(build).toThrow(AuthTokenStorePlaneError)
    expect(build).toThrow(expect.objectContaining({ code: 'token_store_plane_mismatch' }))
    expect(build).toThrow(expect.objectContaining({ plane: 'platform', claimedBy: 'tenant' }))
    expect(build).toThrow(
      'This token store already holds tenant sessions, so a platform client cannot use it; give each plane its own store'
    )
  })

  it.each([
    [
      'createBearerAuthClient',
      (store: AuthTokenStore) => createBearerAuthClient({ baseUrl: BASE, tokenStore: store })
    ],
    [
      'createBearerAuthFetch',
      (store: AuthTokenStore) => createBearerAuthFetch({ baseUrl: BASE, tokenStore: store })
    ]
  ])(
    'refuses a store a platform client was built over when %s is built over it',
    (_name, build) => {
      // Arrange
      const store = createMemoryTokenStore()
      createPlatformAuthClient({ baseUrl: BASE, tokenStore: store })

      // Act
      const attempt = (): unknown => build(store)

      // Assert
      expect(attempt).toThrow(
        expect.objectContaining({
          name: 'AuthTokenStorePlaneError',
          code: 'token_store_plane_mismatch',
          plane: 'tenant',
          claimedBy: 'platform'
        })
      )
    }
  )

  it('accepts a second client of the same plane over the same store', () => {
    // Arrange
    const store = createMemoryTokenStore()
    createPlatformAuthClient({ baseUrl: BASE, tokenStore: store })

    // Act
    const second = (): unknown => createPlatformAuthClient({ baseUrl: BASE, tokenStore: store })

    // Assert
    expect(second).not.toThrow()
  })

  it('does not claim the store for a client whose configuration was refused', () => {
    // Arrange
    const store = createMemoryTokenStore()

    // Act
    const invalid = (): unknown =>
      createPlatformAuthClient({ baseUrl: 'not a url', tokenStore: store })
    const tenant = (): unknown => createBearerAuthClient({ baseUrl: BASE, tokenStore: store })

    // Assert
    expect(invalid).toThrow(TypeError)
    expect(tenant).not.toThrow()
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
      const { platform, store } = setup(PAIR)
      fetchSpy.mockResolvedValueOnce(json(401)).mockResolvedValueOnce(json(answered))

      // Act
      const read = platform.getMe()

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
    const { platform } = setup(PAIR)
    fetchSpy.mockResolvedValueOnce(json(404))

    // Act
    const refreshed = platform.refresh()

    // Assert
    await expect(refreshed).rejects.toMatchObject({ status: 0 })
  })

  it("keeps the 401 of a read whose session was refused while another call's rotation failed", async () => {
    /* The read never awaited a rotation, so no failure is its own. */
    // Arrange
    const { platform } = setup(PAIR)
    let releaseMe: (response: Response) => void = () => undefined
    fetchSpy.mockImplementation((input) => {
      if (String(input).endsWith('/platform/refresh')) return Promise.resolve(json(503))
      return new Promise<Response>((resolve) => {
        releaseMe = resolve
      })
    })
    const read = platform.getMe()
    await expect(platform.refresh()).rejects.toMatchObject({ status: 503 })

    // Act
    releaseMe(json(401, { code: 'auth.token_revoked' }))

    // Assert
    await expect(read).rejects.toMatchObject({ status: 401 })
  })

  it('keeps the 401 of a read whose own rotation was refused, not a transient failure', async () => {
    // Arrange
    const { platform: auth, store } = setup(PAIR)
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
    const { platform: auth } = setup(PAIR)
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
    const { platform } = setup(PAIR)
    const expired = json(401, { code: 'auth.token_invalid' })
    fetchSpy.mockResolvedValueOnce(expired).mockResolvedValueOnce(json(503))

    // Act
    await expect(platform.getMe()).rejects.toMatchObject({ status: 503 })

    // Assert
    expect(expired.bodyUsed).toBe(true)
  })
})
