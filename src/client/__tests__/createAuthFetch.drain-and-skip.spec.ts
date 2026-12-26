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

  // The server's router ignores one trailing slash (Express's default, strict routing off), so
  // `/auth/platform/ws-ticket/` reaches the same handler as `/auth/platform/ws-ticket`. A match that
  // read the slash as part of the name would send the token to a route the list withholds it from,
  // and start a refresh on its 401.
  it('skips a listed suffix followed by one slash', () => {
    expect(shouldSkipRefreshOnUrl('https://api.example.com/v1/auth/login/', ['/auth/login'])).toBe(
      true
    )
  })

  // One slash is trimmed, never searched for. Two slashes are a path the server answers with a 404
  // (Express 5, default routing), the same name in the middle of a longer path is another route,
  // and a name that merely ends in a listed word is another route too.
  it.each(['/v1/auth/login//', '/v1/auth/login/extra', '/v1/auth/login-help/', '/v1/xauth/login/'])(
    'does not skip %s',
    (path) => {
      expect(shouldSkipRefreshOnUrl(`https://api.example.com${path}`, ['/auth/login'])).toBe(false)
    }
  )

  // The server's router ignores letter case too (Express's default, case-sensitive routing off), so
  // `/auth/Platform/ws-ticket` is served by the handler `/auth/platform/ws-ticket` names. A match
  // that compared case would send the token to a route the list withholds it from.
  it.each(['/v1/Auth/Login', '/v1/AUTH/LOGIN/', '/v1/auth/loGin'])('skips %s', (path) => {
    expect(shouldSkipRefreshOnUrl(`https://api.example.com${path}`, ['/auth/login'])).toBe(true)
  })

  // A suffix a consumer wrote in capitals matches the lower-case path the same way.
  it('skips when the listed suffix is written in another case', () => {
    expect(shouldSkipRefreshOnUrl('https://api.example.com/v1/auth/login', ['/Auth/Login'])).toBe(
      true
    )
  })

  // Case never makes a different name the same name.
  it('does not skip a name that only ends in a listed word in another case', () => {
    expect(shouldSkipRefreshOnUrl('https://api.example.com/v1/XAuth/Login', ['/auth/login'])).toBe(
      false
    )
  })
})
