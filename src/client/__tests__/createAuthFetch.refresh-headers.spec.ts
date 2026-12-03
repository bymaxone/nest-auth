/**
 * The refresh request of both fetch wrappers carries the configured `defaultHeaders`, and a default
 * cannot replace its `Content-Type`.
 *
 * `globalThis.fetch` is a jest mock, so the refresh request each wrapper sends is captured.
 */

import { createAuthFetch } from '../createAuthFetch'
import { createBearerAuthFetch } from '../createBearerAuthFetch'
import { createMemoryTokenStore } from '../tokenStore'

type FetchSpy = jest.Mock<Promise<Response>, [RequestInfo | URL, RequestInit?]>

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

/** The headers the refresh request, the second call, carried. */
function refreshHeadersSent(): Headers {
  return new Headers(fetchSpy.mock.calls[1]?.[1]?.headers)
}

/** Answers a 401, the refresh, then the retry, in the order the wrapper sends them. */
function answerRefresh(rotated: unknown): void {
  fetchSpy
    .mockResolvedValueOnce(json(401, { error: { code: 'auth.token_invalid' } }))
    .mockResolvedValueOnce(json(200, rotated))
    .mockResolvedValueOnce(json(200, {}))
}

describe.each([
  [
    'createAuthFetch',
    (defaultHeaders: Record<string, string>) =>
      createAuthFetch({ defaultHeaders, refreshEndpoint: '/auth/refresh' }),
    {}
  ],
  [
    'createBearerAuthFetch',
    (defaultHeaders: Record<string, string>) =>
      createBearerAuthFetch({
        baseUrl: 'https://api.example.com',
        tokenStore: createMemoryTokenStore({ accessToken: 'access-1', refreshToken: 'refresh-1' }),
        defaultHeaders,
        timeout: 0
      }),
    { user: { id: 'u1' }, accessToken: 'access-2', refreshToken: 'refresh-2' }
  ]
] as const)('%s — the refresh request', (_name, make, rotated) => {
  it('sends the configured defaultHeaders', async () => {
    /* A host that needs an API key or a routing header on every request needs it on the refresh. */
    // Arrange
    const authFetch = make({ 'X-App': 'native' })
    answerRefresh(rotated)

    // Act
    await authFetch('/api/me')

    // Assert
    expect(refreshHeadersSent().get('x-app')).toBe('native')
  })

  it('keeps Content-Type application/json whatever a default says, in any letter case', async () => {
    /* The refresh body is JSON; a default content type cannot turn it into something else. */
    // Arrange
    const authFetch = make({ 'content-type': 'text/plain' })
    answerRefresh(rotated)

    // Act
    await authFetch('/api/me')

    // Assert
    expect(refreshHeadersSent().get('content-type')).toBe('application/json')
  })
})
