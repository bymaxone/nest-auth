/**
 * The timer that bounds a bearer request is released when the request ends.
 *
 * A timer left behind keeps a process alive and fires into a call that already ended. The first
 * send and the rotation each attach their own; `jest.getTimerCount()` is what tells a released one
 * from a pending one. `globalThis.fetch` is a jest mock.
 */

import { createBearerAuthFetch } from '../createBearerAuthFetch'
import { createMemoryTokenStore, type AuthTokens } from '../tokenStore'

const BASE = 'https://api.example.com'
const PAIR: AuthTokens = { accessToken: 'access-1', refreshToken: 'refresh-1' }
const ROTATED = { user: { id: 'u1' }, accessToken: 'access-2', refreshToken: 'refresh-2' }

let fetchSpy: jest.Mock<Promise<Response>, [RequestInfo | URL, RequestInit?]>

beforeEach(() => {
  jest.useFakeTimers()
  fetchSpy = jest.fn()
  globalThis.fetch = fetchSpy
})

afterEach(() => {
  jest.useRealTimers()
  jest.restoreAllMocks()
})

/** A JSON response. */
function json(status: number, body?: unknown): Response {
  return new Response(body === undefined ? null : JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' }
  })
}

describe('createBearerAuthFetch — the timeout timer', () => {
  it('leaves no timer pending once a request was answered', async () => {
    /* The send releases its timer in a `finally`, whatever the answer. */
    // Arrange
    fetchSpy.mockResolvedValueOnce(json(200, {}))
    const authFetch = createBearerAuthFetch({
      baseUrl: BASE,
      tokenStore: createMemoryTokenStore(PAIR),
      timeout: 30_000
    })

    // Act
    await authFetch('/api/projects')

    // Assert
    expect(jest.getTimerCount()).toBe(0)
  })

  it('leaves no timer pending once a rotation and the retry that followed it ended', async () => {
    /* The rotation attaches a timer of its own; with the sends released, only it can remain. */
    // Arrange
    fetchSpy
      .mockResolvedValueOnce(json(401, { error: { code: 'auth.token_invalid' } }))
      .mockResolvedValueOnce(json(200, ROTATED))
      .mockResolvedValueOnce(json(200, {}))
    const authFetch = createBearerAuthFetch({
      baseUrl: BASE,
      tokenStore: createMemoryTokenStore(PAIR),
      timeout: 30_000
    })

    // Act
    await authFetch('/api/projects')

    // Assert
    expect(fetchSpy).toHaveBeenCalledTimes(3)
    expect(jest.getTimerCount()).toBe(0)
  })
})
