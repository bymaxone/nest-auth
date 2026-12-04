/**
 * Two branches of `createAuthFetch` the main spec does not reach: a refresh response whose drain
 * rejects, and `shouldSkipRefreshOnUrl` on a URL the platform cannot parse.
 */

import { createAuthFetch, shouldSkipRefreshOnUrl } from '../createAuthFetch'

describe('createAuthFetch — the refresh response drain rejects', () => {
  const original = globalThis.fetch
  afterEach(() => {
    globalThis.fetch = original
  })

  // The refresh response's drain is fire-and-forget, so a drain that REJECTS (a locked body, or a
  // source whose `cancel()` throws) would be an unhandled rejection nobody can catch. The refresh
  // itself already succeeded; the failed drain must change nothing.
  it('completes the refresh, with no unhandled rejection', async () => {
    const unhandled = jest.fn()
    process.on('unhandledRejection', unhandled)
    try {
      const refreshResponse = new Response(JSON.stringify({ accessToken: 'rotated' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' }
      })
      Object.defineProperty(refreshResponse, 'body', {
        value: { cancel: () => Promise.reject(new Error('cancel failed')) }
      })
      const spy = jest.fn<Promise<Response>, [RequestInfo | URL, RequestInit?]>()
      spy.mockResolvedValueOnce(new Response('', { status: 401 })) // original
      spy.mockResolvedValueOnce(refreshResponse) // refresh — its drain rejects
      spy.mockResolvedValueOnce(new Response('{}', { status: 200 })) // retry
      globalThis.fetch = spy

      const res = await createAuthFetch()('/api/users')

      expect(res.status).toBe(200)
      expect(spy).toHaveBeenCalledTimes(3)
      await new Promise<void>((resolve) => setImmediate(resolve))
      expect(unhandled).not.toHaveBeenCalled()
    } finally {
      process.off('unhandledRejection', unhandled)
    }
  })
})

describe('shouldSkipRefreshOnUrl', () => {
  // The function is exported and the bearer wrapper calls it before any fetch, so a URL the
  // platform rejects (`http://` has no host) reaches it. It is then NOT a skip-listed endpoint:
  // refresh handling stays on and `fetch` produces its own, clearer error.
  it.each(['http://', 'https://:80', '//'])(
    'treats the unparseable URL %s as not skipped',
    (url) => {
      expect(shouldSkipRefreshOnUrl(url, ['/login'])).toBe(false)
    }
  )

  it('skips a URL whose pathname ends with a listed suffix', () => {
    expect(shouldSkipRefreshOnUrl('https://api.example.com/v1/auth/login', ['/auth/login'])).toBe(
      true
    )
  })
})
