/**
 * The central callback sends the browser to `/auth/oauth/handoff`. A 401 from it is final: a refresh
 * would replay a code the first request already spent, so the client neither refreshes nor retries.
 * The provider callback is reached the same way and keeps the refresh handling every other route has.
 *
 * @layer Test
 */

import { createAuthFetch } from '../createAuthFetch'

/** How many requests one 401 from `url` costs: the call itself, plus a refresh and a retry if it refreshes. */
async function requestsAfter401(url: string, routePrefix?: string): Promise<number> {
  const spy = jest.fn<Promise<Response>, [RequestInfo | URL, RequestInit?]>()
  spy.mockImplementation(async () => new Response('', { status: 401 }))
  globalThis.fetch = spy
  await createAuthFetch(routePrefix === undefined ? undefined : { routePrefix })(url)
  return spy.mock.calls.length
}

describe('createAuthFetch — the OAuth navigation routes', () => {
  const original = globalThis.fetch
  afterEach(() => {
    globalThis.fetch = original
  })

  it('does not refresh after a 401 from the handoff route', async () => {
    expect(await requestsAfter401('/auth/oauth/handoff')).toBe(1)
  })

  it('does not refresh after a 401 from the handoff route under a custom route prefix', async () => {
    expect(await requestsAfter401('/v2/oauth/handoff', '/v2')).toBe(1)
  })

  it('still refreshes after a 401 from the provider callback', async () => {
    expect(await requestsAfter401('/auth/oauth/google/callback')).toBeGreaterThan(1)
  })
})
