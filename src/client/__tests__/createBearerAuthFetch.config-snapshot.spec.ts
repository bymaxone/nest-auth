/**
 * The configuration of a bearer wrapper is read once, when the wrapper is built.
 *
 * A host can keep the object it passed and change it later. The request path and the rotation must
 * not disagree about it, so every field the wrapper uses is read at construction, as the cookie
 * wrapper reads its own. `globalThis.fetch` is a jest mock; what each send was given is captured.
 */

import { createBearerAuthClient, createBearerAuthFetch } from '../index'
import { createMemoryTokenStore, type AuthTokens } from '../tokenStore'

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
  return new Response(body === undefined ? null : JSON.stringify(body), { status })
}

/** The value of a header on each call to a URL suffix, in the order of the calls. */
function headerSentTo(suffix: string, name: string): Array<string | null> {
  return fetchSpy.mock.calls
    .filter(([input]) => String(input).endsWith(suffix))
    .map(([, init]) => new Headers(init?.headers).get(name))
}

describe('createBearerAuthFetch — a configuration changed after the wrapper was built', () => {
  it('sends the default headers it was built with on a request, not the ones set since', async () => {
    /* The headers are copied once, when the wrapper is built, so a later change to the record does not reach a request. */
    // Arrange
    const defaultHeaders: Record<string, string> = { 'X-Tenant': 'built-with' }
    const authFetch = createBearerAuthFetch({
      baseUrl: BASE,
      tokenStore: createMemoryTokenStore(PAIR),
      defaultHeaders
    })
    fetchSpy.mockResolvedValue(json(200, {}))

    // Act
    defaultHeaders['X-Tenant'] = 'set-since'
    await authFetch('/api/projects')

    // Assert
    expect(headerSentTo('/api/projects', 'x-tenant')).toEqual(['built-with'])
  })

  it('sends the default headers it was built with on the refresh, not the ones set since', async () => {
    /* A guard, not a regression: the refresh already used a copy. This pins that it keeps the snapshot. */
    // Arrange
    const defaultHeaders: Record<string, string> = { 'X-Tenant': 'built-with' }
    const client = createBearerAuthClient({
      baseUrl: BASE,
      tokenStore: createMemoryTokenStore(PAIR),
      defaultHeaders
    })
    fetchSpy.mockResolvedValue(json(200, ROTATED))

    // Act
    defaultHeaders['X-Tenant'] = 'set-since'
    await client.refresh()

    // Assert
    expect(headerSentTo('/auth/refresh', 'x-tenant')).toEqual(['built-with'])
  })

  it('keeps a header added to the record after construction off both transports', async () => {
    /* A key that did not exist at construction is not sent by either path. */
    // Arrange
    const defaultHeaders: Record<string, string> = {}
    const client = createBearerAuthClient({
      baseUrl: BASE,
      tokenStore: createMemoryTokenStore(PAIR),
      defaultHeaders
    })
    fetchSpy.mockResolvedValue(json(200, ROTATED))

    // Act
    defaultHeaders['X-Added'] = 'later'
    await client.refresh()
    await client.authFetch('/api/projects')

    // Assert
    expect(headerSentTo('/auth/refresh', 'x-added')).toEqual([null])
    expect(headerSentTo('/api/projects', 'x-added')).toEqual([null])
  })

  it('calls the failure callbacks it was built with, not the ones set since', async () => {
    /* The callbacks are taken once, when the wrapper is built, as the cookie wrapper takes them. */
    // Arrange
    const built = { onRefreshFailed: jest.fn(), onSessionExpired: jest.fn() }
    const later = { onRefreshFailed: jest.fn(), onSessionExpired: jest.fn() }
    const config = { baseUrl: BASE, tokenStore: createMemoryTokenStore(PAIR), ...built }
    const client = createBearerAuthClient(config)
    fetchSpy.mockResolvedValue(json(401, { error: { code: 'auth.token_invalid' } }))

    // Act
    config.onRefreshFailed = later.onRefreshFailed
    config.onSessionExpired = later.onSessionExpired
    await client.refresh().catch(() => undefined)

    // Assert
    expect(built.onRefreshFailed).toHaveBeenCalledTimes(1)
    expect(built.onSessionExpired).toHaveBeenCalledTimes(1)
    expect(later.onRefreshFailed).not.toHaveBeenCalled()
    expect(later.onSessionExpired).not.toHaveBeenCalled()
  })

  it('sends to the origin, with the credentials mode, it was built with', async () => {
    /* These were already read once at construction; this pins that, so a later read cannot return. */
    // Arrange
    const config = {
      baseUrl: BASE,
      tokenStore: createMemoryTokenStore(PAIR),
      credentials: 'same-origin' as RequestCredentials
    }
    const authFetch = createBearerAuthFetch(config)
    fetchSpy.mockResolvedValue(json(200, {}))

    // Act
    config.baseUrl = 'https://other.example.com'
    config.credentials = 'include'
    await authFetch('/api/projects')

    // Assert
    expect(String(fetchSpy.mock.calls[0]?.[0])).toBe(`${BASE}/api/projects`)
    expect(fetchSpy.mock.calls[0]?.[1]?.credentials).toBe('same-origin')
  })
})
