/**
 * @fileoverview A transient outage met by the served script of the silent-refresh route: the page's
 * own refresh fails, the tab replaces its document with the plain route, and the plain route must
 * answer the exit that keeps the session. The page's refresh goes through the real client refresh
 * route and the plain request through the real silent-refresh handler, each with only `fetch`
 * faked.
 * @layer nextjs
 */

import { createSilentRefreshHandler } from '..'
import { LOCK_SCRIPT } from '../internal/refreshLockPage'
import { Origin } from './_lockHarness'
import { makeMockRequest } from './_testHelpers'

const DONE = '@bymax-one/nest-auth:refreshed:https://app.example.com/api/auth/client-refresh'
const SPENT = String(Number.MAX_SAFE_INTEGER)
const NAV = { 'sec-fetch-site': 'same-origin' }

// Built in a hook, not when the module loads: a handler that throws on construction must fail the
// tests that use it rather than the collection of the whole file.
let handler: ReturnType<typeof createSilentRefreshHandler>
beforeAll(() => {
  handler = createSilentRefreshHandler({
    apiBase: 'https://api.example.com',
    loginPath: '/auth/login',
    cookieNames: { access: 'access_token', refresh: 'refresh_token', hasSession: 'has_session' },
    serializeTabRefresh: { graceWindowSeconds: 30 }
  })
})

describe('the served script and the plain route during an upstream outage', () => {
  beforeEach(() => jest.useFakeTimers())
  afterEach(() => jest.useRealTimers())

  it.each([
    ['a public destination', '/about?_r=1'],
    ['a protected destination', '/dashboard?_r=1']
  ])(
    'ends on the spent exit for %s, with two upstream refreshes and no cookie written',
    async (_label, destination) => {
      const origin = new Origin()
      origin.viaHandler = true
      origin.script = [{ delay: 100, status: 503 }]
      const tab = origin.tab({ script: LOCK_SCRIPT, destination, navigationMs: 1_000 })
      tab.run()
      await jest.advanceTimersByTimeAsync(500)
      const [plain] = tab.replaced
      expect(tab.replaced).toHaveLength(1)
      expect(origin.refreshes).toBe(1)
      expect(origin.storage.has(DONE)).toBe(false)

      const fetchSpy = jest.spyOn(globalThis, 'fetch' as never) as jest.SpyInstance
      fetchSpy.mockResolvedValue(new Response(null, { status: 503 }) as never)
      const response = await handler(
        makeMockRequest({
          method: 'GET',
          url: `https://app.example.com${plain}`,
          headers: NAV
        }) as never
      )

      const location = new URL(response.headers.get('location') ?? '', 'https://app.example.com')
      expect(fetchSpy).toHaveBeenCalledTimes(1)
      expect(`${location.pathname}${location.search.replace(SPENT, '<spent>')}`).toBe(
        destination.replace('_r=1', '_r=<spent>')
      )
      expect(response.headers.getSetCookie()).toEqual([])
    }
  )
})
