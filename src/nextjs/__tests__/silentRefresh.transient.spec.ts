/**
 * @fileoverview How the silent-refresh handler classifies an upstream failure: a transient one
 * keeps the session, a refusal ends it.
 * @layer nextjs
 */

import { stubOf } from '../../server/__tests__/stub-of'
import { createSilentRefreshHandler } from '..'
import { makeMockRequest } from './_testHelpers'

const CONFIG = {
  apiBase: 'https://api.example.com',
  loginPath: '/auth/login',
  cookieNames: { access: 'access_token', refresh: 'refresh_token', hasSession: 'has_session' }
} as const

const SPENT = String(Number.MAX_SAFE_INTEGER)
const BASE = 'https://app.example.com'

function upstream(status: number, opaqueRedirect = false): Response {
  return stubOf<Response>({
    ok: status >= 200 && status < 300,
    status,
    type: opaqueRedirect ? 'opaqueredirect' : 'default',
    headers: stubOf<Headers>({ get: () => null, getSetCookie: () => [] })
  })
}

function silentRefreshUrl(redirect: string): string {
  return `${BASE}/api/auth/silent-refresh?redirect=${encodeURIComponent(redirect)}`
}

describe('createSilentRefreshHandler — a transient upstream failure keeps the session', () => {
  let fetchSpy: jest.SpyInstance

  beforeEach(() => {
    fetchSpy = jest.spyOn(globalThis, 'fetch' as never) as jest.SpyInstance
  })

  async function run(redirect: string): Promise<Response> {
    const handler = createSilentRefreshHandler(CONFIG)
    return handler(makeMockRequest({ url: silentRefreshUrl(redirect) }) as never)
  }

  function locationOf(response: Response): URL {
    return new URL(response.headers.get('location') ?? '', BASE)
  }

  function spendsTheCounter(): void {
    it('redirects to the same destination with the counter spent and writes no cookie', async () => {
      const response = await run('/dashboard?tab=2&_r=1#top')

      const location = locationOf(response)
      expect(response.status).toBe(307)
      expect(location.pathname).toBe('/dashboard')
      expect(location.searchParams.get('tab')).toBe('2')
      expect(location.searchParams.get('_r')).toBe(SPENT)
      expect(location.hash).toBe('#top')
      expect(response.headers.getSetCookie()).toEqual([])
      expect(response.headers.get('cache-control')).toBe('no-store, no-cache')
    })

    it('spends a counter whatever its value', async () => {
      const response = await run('/dashboard?_r=abc')

      expect(locationOf(response).searchParams.get('_r')).toBe(SPENT)
      expect(response.headers.getSetCookie()).toEqual([])
    })

    it.each([['_r='], ['_r=-1'], ['_r=foo'], ['_r=1&_r=2']])(
      'spends a counter written as %s',
      async (counter) => {
        const response = await run(`/dashboard?${counter}`)

        expect(locationOf(response).searchParams.getAll('_r')).toEqual([SPENT])
        expect(response.headers.getSetCookie()).toEqual([])
      }
    )
  }

  function exitsWithoutCookies(): void {
    it('carries nothing of the upstream answer', async () => {
      const response = await run('/dashboard?_r=1')

      expect(response.status).toBe(307)
      expect(response.body).toBeNull()
      expect([...response.headers.keys()].sort()).toEqual(['cache-control', 'location'])
    })

    it('goes to the login page with no cookie write when the destination has no counter', async () => {
      const response = await run('/dashboard')

      const location = locationOf(response)
      expect(location.pathname).toBe('/auth/login')
      expect(location.searchParams.get('reason')).toBe('expired')
      expect(response.headers.getSetCookie()).toEqual([])
    })

    it('takes the login exit for a destination that does not vet', async () => {
      const response = await run('//evil.example/x?_r=1')

      const location = locationOf(response)
      expect(location.origin).toBe(BASE)
      expect(location.pathname).toBe('/auth/login')
      expect(location.searchParams.get('reason')).toBe('expired')
      expect(response.headers.getSetCookie()).toEqual([])
    })
  }

  function transient(label: string, arrange: () => void): void {
    describe(label, () => {
      beforeEach(arrange)
      spendsTheCounter()
      exitsWithoutCookies()
    })
  }

  transient('a 503', () => fetchSpy.mockResolvedValue(upstream(503)))
  transient('a 500', () => fetchSpy.mockResolvedValue(upstream(500)))
  transient('a 429', () => fetchSpy.mockResolvedValue(upstream(429)))
  transient('a 502', () => fetchSpy.mockResolvedValue(upstream(502)))
  transient('a 599', () => fetchSpy.mockResolvedValue(upstream(599)))
  transient('a 600', () => fetchSpy.mockResolvedValue(upstream(600)))
  transient('a 999', () => fetchSpy.mockResolvedValue(upstream(999)))
  transient('a 700', () => fetchSpy.mockResolvedValue(upstream(700)))
  transient('a fetch that throws', () => fetchSpy.mockRejectedValue(new Error('connection reset')))

  describe.each([[400], [401], [403], [404], [409], [410], [422], [428], [430], [499]])(
    'a %i refusal',
    (status) => {
      it('ends the session: login page and the three cookies cleared', async () => {
        fetchSpy.mockResolvedValue(upstream(status))

        const response = await run('/dashboard?_r=1')

        const location = locationOf(response)
        expect(location.pathname).toBe('/auth/login')
        expect(location.searchParams.get('reason')).toBe('expired')
        expect(response.headers.getSetCookie().filter((c) => /Max-Age=0/i.test(c))).toHaveLength(3)
      })
    }
  )

  it.each([
    ['an opaque redirect', upstream(302, true)],
    ['a 2xx without cookies', upstream(200)]
  ])('ends the session on %s', async (_label, answer) => {
    fetchSpy.mockResolvedValue(answer)

    const response = await run('/dashboard?_r=1')

    expect(locationOf(response).searchParams.get('reason')).toBe('expired')
    expect(response.headers.getSetCookie().filter((c) => /Max-Age=0/i.test(c))).toHaveLength(3)
  })
})
