/**
 * @fileoverview Pins what the proxy does with a URL whose refresh counter is spent, for a
 * protected route reached with a session cookie and either no access token or an expired one.
 * @layer nextjs
 */

import { createAuthProxy } from '../createAuthProxy'
import { DEFAULT_PROXY_CONFIG, makeMockRequest, signHs256Token } from './_testHelpers'

describe('createAuthProxy — a protected URL left with the refresh counter at the cap', () => {
  let fetchSpy: jest.SpyInstance

  beforeEach(() => {
    fetchSpy = jest.spyOn(globalThis, 'fetch' as never) as jest.SpyInstance
  })

  async function expiredAccessToken(): Promise<string> {
    return signHs256Token(
      { type: 'dashboard', sub: 'u', role: 'admin', exp: Math.floor(Date.now() / 1000) - 600 },
      DEFAULT_PROXY_CONFIG.jwtSecret ?? ''
    )
  }

  const COUNTERS = ['2', String(Number.MAX_SAFE_INTEGER)]
  const CASES = COUNTERS.flatMap((counter) => [
    [`no access cookie, counter ${counter}`, false, counter] as const,
    [`an expired access token, counter ${counter}`, true, counter] as const
  ])

  it.each(CASES)(
    'goes to the login page and keeps the cookies with %s',
    async (_label, withExpiredToken, counter) => {
      const { proxy } = createAuthProxy(DEFAULT_PROXY_CONFIG)
      const cookies: Record<string, string> = { has_session: '1' }
      if (withExpiredToken) cookies['access_token'] = await expiredAccessToken()
      const request = makeMockRequest({
        url: `https://app.example.com/dashboard?_r=${counter}`,
        cookies
      })

      const response = await proxy(request as never)

      const location = new URL(response.headers.get('location') ?? '', 'https://app.example.com')
      expect(location.pathname).toBe('/auth/login')
      expect(location.pathname).not.toBe('/api/auth/silent-refresh')
      expect(location.searchParams.get('reason')).toBe('expired')
      expect(response.headers.getSetCookie()).toEqual([])
      expect(fetchSpy).not.toHaveBeenCalled()
    }
  )
})
