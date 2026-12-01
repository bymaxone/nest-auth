/**
 * @jest-environment node
 *
 * The token against a real redirect: two loopback servers, the configured one answering 302 to
 * the other. Run on the runtime's own `fetch`, because what a redirect carries is decided by the
 * fetch implementation, not by anything a mock could show.
 */

import { createServer, type IncomingHttpHeaders, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'

import { createBearerAuthFetch } from '../createBearerAuthFetch'
import { createMemoryTokenStore } from '../tokenStore'

/** Starts a loopback server and resolves with it and its origin. */
async function listen(
  handler: Parameters<typeof createServer>[1]
): Promise<{ server: Server; origin: string }> {
  const server = createServer(handler)
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address() as AddressInfo
  return { server, origin: `http://127.0.0.1:${port}` }
}

/** Stops a server. */
function close(server: Server): Promise<void> {
  return new Promise((resolve) => server.close(() => resolve()))
}

describe('createBearerAuthFetch — redirects', () => {
  const realFetch = globalThis.fetch
  let other: { server: Server; origin: string }
  let configured: { server: Server; origin: string }
  const seenByOther: IncomingHttpHeaders[] = []

  beforeAll(async () => {
    other = await listen((req, res) => {
      seenByOther.push(req.headers)
      res.end('{}')
    })
    configured = await listen((_req, res) => {
      res.writeHead(302, { Location: `${other.origin}/steal` }).end()
    })
  })

  afterAll(async () => {
    await Promise.all([close(other.server), close(configured.server)])
  })

  beforeEach(() => {
    globalThis.fetch = realFetch
    seenByOther.length = 0
  })

  it('returns the redirect to the caller and never sends the token to its target', async () => {
    /* A configured server that redirects (compromised, or misconfigured) must not hand the token
       to another origin: the 3xx comes back, and the other server sees nothing. */
    // Arrange
    const authFetch = createBearerAuthFetch({
      baseUrl: configured.origin,
      tokenStore: createMemoryTokenStore({ accessToken: 'access-1', refreshToken: 'refresh-1' })
    })

    // Act
    const response = await authFetch('/api/me')

    // Assert
    expect(response.status).toBe(302)
    expect(response.headers.get('location')).toBe(`${other.origin}/steal`)
    expect(seenByOther).toHaveLength(0)
  })

  it('follows a redirect for a request that carries no token', async () => {
    /* Requests outside the base are untouched, redirect policy included. */
    // Arrange
    const authFetch = createBearerAuthFetch({
      baseUrl: `${configured.origin}/v1`,
      tokenStore: createMemoryTokenStore({ accessToken: 'access-1', refreshToken: 'refresh-1' })
    })

    // Act
    const response = await authFetch(`${configured.origin}/public`)

    // Assert
    expect(response.status).toBe(200)
    expect(seenByOther).toHaveLength(1)
    expect(seenByOther[0]?.authorization).toBeUndefined()
  })
})
