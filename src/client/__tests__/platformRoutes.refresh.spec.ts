/**
 * What the real client wrappers do on the platform routes, one case per route of the tables.
 *
 * A tenant wrapper must send no token to a platform route and must not start a refresh on its 401,
 * because a dashboard refresh cannot repair a platform credential and can end the dashboard session.
 * The platform client is the opposite on the routes its own token authorizes.
 */

import { AUTH_PLATFORM_MFA_ROUTES, AUTH_PLATFORM_ROUTES } from '@bymax-one/nest-auth/shared'

import { createAuthFetch, shouldSkipRefreshOnUrl } from '../createAuthFetch'
import { createBearerAuthFetch } from '../createBearerAuthFetch'
import { createPlatformAuthClient } from '../createPlatformAuthClient'
import { platformSkipSuffixes } from '../platformSkipSuffixes'
import { type AuthTokens, createMemoryTokenStore } from '../tokenStore'

type FetchSpy = jest.Mock<Promise<Response>, [RequestInfo | URL, RequestInit?]>

const BASE = 'https://api.example.com'
const PAIR: AuthTokens = { accessToken: 'access-1', refreshToken: 'refresh-1' }
const PLATFORM_ROUTES: readonly string[] = [
  ...Object.values(AUTH_PLATFORM_ROUTES),
  ...Object.values(AUTH_PLATFORM_MFA_ROUTES)
]

let fetchSpy: FetchSpy

beforeEach(() => {
  fetchSpy = jest.fn()
  globalThis.fetch = fetchSpy
})

/** A JSON response. */
function json(status: number, body?: unknown): Response {
  return new Response(body === undefined ? null : JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' }
  })
}

/** The 401 the server answers for an expired access token, whatever the plane. */
function expired(): Response {
  return json(401, { error: { code: 'auth.token_invalid' } })
}

/** The Authorization header a captured call carried, `null` when it carried none. */
function authorizationOf(call: number): string | null {
  return new Headers(fetchSpy.mock.calls[call]?.[1]?.headers).get('authorization')
}

describe('a tenant wrapper on the platform routes', () => {
  it.each(PLATFORM_ROUTES)(
    'sends no token to %s and starts no refresh on its auth.token_invalid 401',
    async (route) => {
      // Arrange
      const onRefreshFailed = jest.fn()
      const authFetch = createBearerAuthFetch({
        baseUrl: BASE,
        tokenStore: createMemoryTokenStore(PAIR),
        onRefreshFailed
      })
      fetchSpy.mockResolvedValue(expired())

      // Act
      const response = await authFetch(`/auth/${route}`, { method: 'POST' })

      // Assert
      expect(response.status).toBe(401)
      expect(authorizationOf(0)).toBeNull()
      expect(fetchSpy).toHaveBeenCalledTimes(1)
      expect(onRefreshFailed).not.toHaveBeenCalled()
    }
  )

  it.each(PLATFORM_ROUTES)(
    'does not refresh the cookie wrapper on the auth.token_invalid 401 of %s',
    async (route) => {
      // Arrange
      const onSessionExpired = jest.fn()
      fetchSpy.mockResolvedValue(expired())

      // Act
      const response = await createAuthFetch({ onSessionExpired })(`/auth/${route}`, {
        method: 'POST'
      })

      // Assert
      expect(response.status).toBe(401)
      expect(fetchSpy).toHaveBeenCalledTimes(1)
      expect(onSessionExpired).not.toHaveBeenCalled()
    }
  )
})

describe('the platform client on its WebSocket ticket route', () => {
  /** A client over a store holding `PAIR`. */
  function signedIn(): ReturnType<typeof createPlatformAuthClient> {
    return createPlatformAuthClient({ baseUrl: BASE, tokenStore: createMemoryTokenStore(PAIR) })
  }

  it('sends its own access token to the ticket route', async () => {
    // Arrange
    const platform = signedIn()
    fetchSpy.mockResolvedValueOnce(json(200, { ticket: 't', expiresIn: 30 }))

    // Act
    const ticket = await platform.getWsTicket()

    // Assert
    expect(ticket).toEqual({ ticket: 't', expiresIn: 30 })
    expect(String(fetchSpy.mock.calls[0]?.[0])).toBe(`${BASE}/auth/platform/ws-ticket`)
    expect(authorizationOf(0)).toBe('Bearer access-1')
  })

  it('rotates through platform/refresh on an expired-token 401 and retries the ticket once', async () => {
    // Arrange
    const platform = signedIn()
    fetchSpy
      .mockResolvedValueOnce(expired())
      .mockResolvedValueOnce(
        json(200, {
          admin: { id: 'a1', email: 'r@e.com', name: 'R', role: 'admin', status: 'active' },
          accessToken: 'access-2',
          refreshToken: 'refresh-2'
        })
      )
      .mockResolvedValueOnce(json(200, { ticket: 't2', expiresIn: 30 }))

    // Act
    const ticket = await platform.getWsTicket()

    // Assert
    expect(ticket).toEqual({ ticket: 't2', expiresIn: 30 })
    expect(fetchSpy.mock.calls.map(([input]) => String(input))).toEqual([
      `${BASE}/auth/platform/ws-ticket`,
      `${BASE}/auth/platform/refresh`,
      `${BASE}/auth/platform/ws-ticket`
    ])
    expect(authorizationOf(2)).toBe('Bearer access-2')
  })
})

describe('a platform route written with a trailing slash', () => {
  // The server's router treats `/auth/platform/login/` as `/auth/platform/login`, so the client's
  // skip decision must too: the same route, the same answer.
  it.each(PLATFORM_ROUTES)('keeps the tenant bearer wrapper off %s/', async (route) => {
    // Arrange
    const onRefreshFailed = jest.fn()
    const authFetch = createBearerAuthFetch({
      baseUrl: BASE,
      tokenStore: createMemoryTokenStore(PAIR),
      onRefreshFailed
    })
    fetchSpy.mockResolvedValue(expired())

    // Act
    const response = await authFetch(`/auth/${route}/`, { method: 'POST' })

    // Assert
    expect(response.status).toBe(401)
    expect(authorizationOf(0)).toBeNull()
    expect(fetchSpy).toHaveBeenCalledTimes(1)
    expect(onRefreshFailed).not.toHaveBeenCalled()
  })

  it.each(PLATFORM_ROUTES)('keeps the cookie wrapper from refreshing on %s/', async (route) => {
    // Arrange
    const onSessionExpired = jest.fn()
    fetchSpy.mockResolvedValue(expired())

    // Act
    const response = await createAuthFetch({ onSessionExpired })(`/auth/${route}/`, {
      method: 'POST'
    })

    // Assert
    expect(response.status).toBe(401)
    expect(fetchSpy).toHaveBeenCalledTimes(1)
    expect(onSessionExpired).not.toHaveBeenCalled()
  })

  it.each(['login', 'refresh', 'logout'])(
    'makes the platform wrapper skip /auth/platform/%s/ and still serve /auth/platform/me/',
    (route) => {
      const skip = platformSkipSuffixes()
      expect(shouldSkipRefreshOnUrl(`${BASE}/auth/platform/${route}/`, skip)).toBe(true)
      expect(shouldSkipRefreshOnUrl(`${BASE}/auth/platform/me/`, skip)).toBe(false)
    }
  )
})
