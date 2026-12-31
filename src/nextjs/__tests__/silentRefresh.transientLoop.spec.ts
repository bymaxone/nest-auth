/**
 * @fileoverview A transient refresh failure must end the redirect chain: the real proxy and the
 * real silent-refresh handler are driven by a browser that follows redirects and keeps a cookie
 * jar, with only `fetch` stubbed. Every navigation must settle within a hop cap, cost at most one
 * upstream refresh, and leave the session cookies in place.
 * @layer nextjs
 */

import { stubOf } from '../../server/__tests__/stub-of'
import { createAuthProxy, createSilentRefreshHandler } from '..'
import type { AuthProxyConfig } from '../createAuthProxy'
import { DEFAULT_PROXY_CONFIG, makeMockRequest, signHs256Token } from './_testHelpers'

const ORIGIN = 'https://app.example.com'
const HOP_CAP = 12
const SPENT = String(Number.MAX_SAFE_INTEGER)

type Jar = Map<string, string>

interface Settled {
  readonly outcome: 'rendered' | 'looped'
  readonly finalUrl: URL
  readonly hops: number
}

function upstream(status: number, setCookies: readonly string[] = []): Response {
  return stubOf<Response>({
    ok: status >= 200 && status < 300,
    status,
    type: 'default',
    headers: stubOf<Headers>({ get: () => null, getSetCookie: () => [...setCookies] })
  })
}

function applyCookies(jar: Jar, response: Response): void {
  for (const line of response.headers.getSetCookie()) {
    const [pair = '', ...attributes] = line.split(';')
    const eq = pair.indexOf('=')
    const name = pair.slice(0, eq).trim()
    const cleared = attributes.some((a) => /^\s*max-age=0\s*$/i.test(a))
    if (cleared) jar.delete(name)
    else jar.set(name, pair.slice(eq + 1).trim())
  }
}

async function freshAccessCookie(): Promise<string> {
  return signHs256Token(
    { type: 'dashboard', sub: 'u', role: 'admin', exp: Math.floor(Date.now() / 1000) + 600 },
    DEFAULT_PROXY_CONFIG.jwtSecret ?? ''
  )
}

describe('a transient refresh failure ends the redirect chain', () => {
  let fetchSpy: jest.SpyInstance
  let jar: Jar

  beforeEach(() => {
    fetchSpy = jest.spyOn(globalThis, 'fetch' as never) as jest.SpyInstance
    jar = new Map([
      ['has_session', '1'],
      ['refresh_token', 'rt0']
    ])
  })

  function browser(config: Partial<AuthProxyConfig> = {}): (url: string) => Promise<Settled> {
    const { proxy } = createAuthProxy({ ...DEFAULT_PROXY_CONFIG, ...config })
    const silentRefresh = createSilentRefreshHandler({
      apiBase: 'https://api.example.com',
      loginPath: '/auth/login',
      cookieNames: { access: 'access_token', refresh: 'refresh_token', hasSession: 'has_session' }
    })
    return async (start: string): Promise<Settled> => {
      let current = new URL(start, ORIGIN)
      for (let hops = 0; hops < HOP_CAP; hops += 1) {
        const request = makeMockRequest({
          url: current.href,
          headers: { 'sec-fetch-site': 'same-origin' },
          cookies: Object.fromEntries(jar)
        })
        const response =
          current.pathname === '/api/auth/silent-refresh'
            ? await silentRefresh(request as never)
            : await proxy(request as never)
        applyCookies(jar, response)
        const location = response.headers.get('location')
        if (location === null) return { outcome: 'rendered', finalUrl: current, hops }
        current = new URL(location, current)
      }
      return { outcome: 'looped', finalUrl: current, hops: HOP_CAP }
    }
  }

  const DESTINATIONS = [
    // Where the user lands: a public page is served as it is, a protected one goes to login.
    ['a public page', '/about', '/about', null],
    ['an unmatched page', '/somewhere-else', '/somewhere-else', null],
    ['the login page without a reason', '/auth/login', '/auth/login', null],
    ['a protected page', '/dashboard', '/auth/login', 'expired']
  ] as const

  describe.each(DESTINATIONS)('%s during an outage', (_label, path, landing, reason) => {
    const landsRight = (settled: Settled): void => {
      expect(settled.outcome).toBe('rendered')
      expect(settled.finalUrl.pathname).toBe(landing)
      expect(settled.finalUrl.searchParams.get('reason')).toBe(reason)
    }

    it.each([[503], [500], [429], [700]])(
      'settles after one upstream call with the cookies kept on a %i, twice in a row',
      async (status) => {
        fetchSpy.mockResolvedValue(upstream(status))
        const navigate = browser()

        for (let navigation = 0; navigation < 2; navigation += 1) {
          fetchSpy.mockClear()
          landsRight(await navigate(path))

          expect(fetchSpy).toHaveBeenCalledTimes(1)
          expect([...jar.keys()].sort()).toEqual(['has_session', 'refresh_token'])
        }
      }
    )

    it('settles after one upstream call with the cookies kept when fetch throws', async () => {
      fetchSpy.mockRejectedValue(new Error('connection reset'))

      landsRight(await browser()(path))

      expect(fetchSpy).toHaveBeenCalledTimes(1)
      expect([...jar.keys()].sort()).toEqual(['has_session', 'refresh_token'])
    })

    it('refreshes on the next navigation once the upstream recovers', async () => {
      const navigate = browser()
      fetchSpy.mockResolvedValueOnce(upstream(503))
      await navigate(path)
      expect(jar.has('has_session')).toBe(true)

      const access = await freshAccessCookie()
      fetchSpy.mockResolvedValueOnce(
        upstream(200, [
          `access_token=${access}; Path=/; HttpOnly`,
          'refresh_token=rt1; Path=/api/auth; HttpOnly',
          'has_session=1; Path=/'
        ])
      )
      const settled = await navigate(path)

      expect(settled.outcome).toBe('rendered')
      expect(jar.get('refresh_token')).toBe('rt1')
      expect(jar.get('access_token')).toBe(access)
    })
  })

  it('settles from a start URL that carries a duplicated counter', async () => {
    fetchSpy.mockResolvedValue(upstream(503))

    const settled = await browser()(`/about?_r=0&_r=${SPENT}`)

    expect(settled.outcome).toBe('rendered')
    expect(settled.finalUrl.pathname).toBe('/about')
    expect(fetchSpy.mock.calls.length).toBeLessThanOrEqual(1)
  })

  it('does not refresh again when a public URL left with a spent counter is reloaded', async () => {
    fetchSpy.mockResolvedValue(upstream(503))
    const navigate = browser()
    const first = await navigate('/about')
    expect(first.finalUrl.searchParams.get('_r')).toBe(SPENT)
    fetchSpy.mockClear()

    const reload = await navigate(first.finalUrl.href)

    expect(reload.outcome).toBe('rendered')
    expect(fetchSpy).not.toHaveBeenCalled()
    expect(jar.has('has_session')).toBe(true)
  })

  describe.each([
    ['a public page', '/about'],
    ['a protected page', '/dashboard']
  ])('maxRefreshAttempts against %s', (_label, path) => {
    // The second column is the exact number of upstream calls: a cap of 0 or below never
    // refreshes, and every other setting refreshes once and then stops.
    it.each([
      [0, 0],
      [1, 1],
      [2, 1],
      [3, 1],
      [100, 1],
      [Number.MAX_SAFE_INTEGER, 1],
      [1e300, 1],
      [Infinity, 1],
      [NaN, 1],
      [-1, 0],
      [1.5, 1]
    ])('settles with %p and costs %p upstream calls', async (maxRefreshAttempts, calls) => {
      fetchSpy.mockResolvedValue(upstream(503))

      const settled = await browser({ maxRefreshAttempts })(path)

      expect(settled.outcome).toBe('rendered')
      expect(fetchSpy).toHaveBeenCalledTimes(calls)
      expect(jar.has('has_session')).toBe(true)
    })
  })
})
