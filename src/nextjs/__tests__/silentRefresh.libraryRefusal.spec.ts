/**
 * @fileoverview How the silent-refresh handler answers a refresh the library refused for a reason
 * that says nothing about the credential: a tenant refusal or a refused origin keeps the session,
 * a session-ending code or an answer with no library code ends it. Only `fetch` is faked.
 * @layer nextjs
 */

import { AUTH_ERROR_CODES } from '@bymax-one/nest-auth/shared'

import { createAuthProxy } from '../createAuthProxy'
import { createSilentRefreshHandler } from '..'
import { TERMINAL_REFRESH_CODES } from '../../client/refreshOutcome'
import { SESSION_ENDING_CODES } from '../helpers/refreshRefusal'
import { DEFAULT_PROXY_CONFIG, makeMockRequest } from './_testHelpers'

const CONFIG = {
  apiBase: 'https://api.example.com',
  loginPath: '/auth/login',
  cookieNames: { access: 'access_token', refresh: 'refresh_token', hasSession: 'has_session' }
} as const
const BASE = 'https://app.example.com'
const SPENT = String(Number.MAX_SAFE_INTEGER)

const KEPT: ReadonlyArray<readonly [string, number]> = [
  [AUTH_ERROR_CODES.TENANT_SUSPENDED, 403],
  [AUTH_ERROR_CODES.TENANT_NOT_FOUND, 404],
  [AUTH_ERROR_CODES.UNTRUSTED_ORIGIN, 403]
]
const ENDING: ReadonlyArray<readonly [string, number]> = [...SESSION_ENDING_CODES].map((code) => [
  code,
  403
])

const refusal = (status: number, code: string): Response =>
  new Response(JSON.stringify({ error: { code, message: 'x' } }), {
    status,
    headers: { 'content-type': 'application/json' }
  })

/** An answer whose body is never read unless the handler asks for a chunk. */
function unreadBody(status: number): { response: Response; pulled: jest.Mock } {
  const pulled = jest.fn()
  const body = new ReadableStream<Uint8Array>(
    {
      pull(controller) {
        pulled()
        controller.close()
      }
    },
    { highWaterMark: 0 }
  )
  return { response: new Response(body, { status }), pulled }
}

describe('createSilentRefreshHandler — a library refusal that is not about the credential', () => {
  let fetchSpy: jest.SpyInstance

  beforeEach(() => {
    fetchSpy = jest.spyOn(globalThis, 'fetch' as never) as jest.SpyInstance
  })

  const run = async (redirect: string): Promise<Response> =>
    createSilentRefreshHandler(CONFIG)(
      makeMockRequest({
        url: `${BASE}/api/auth/silent-refresh?redirect=${encodeURIComponent(redirect)}`,
        cookies: { refresh_token: 'r1', has_session: '1' },
        headers: { cookie: 'refresh_token=r1; has_session=1' }
      }) as never
    )

  const locationOf = (response: Response): URL =>
    new URL(response.headers.get('location') ?? '', BASE)

  it('reads the session-ending set the client reads', () => {
    expect([...SESSION_ENDING_CODES].sort()).toEqual([...TERMINAL_REFRESH_CODES].sort())
  })

  // Scenario: the destination carries a counter. Expected: back to it with the counter spent, and
  // no cookie written, so the user keeps the session.
  it.each(KEPT)(
    '%s on %i with a counter: the destination, counter spent, no cookie',
    async (code, status) => {
      fetchSpy.mockResolvedValue(refusal(status, code) as never)

      const response = await run('/about?_r=1')

      expect(locationOf(response).pathname).toBe('/about')
      expect(locationOf(response).searchParams.get('_r')).toBe(SPENT)
      expect(response.headers.getSetCookie()).toEqual([])
    }
  )

  // Scenario: no counter on the destination. Expected: the login page with `reason=expired` and
  // the cookies untouched.
  it.each(KEPT)(
    '%s on %i without a counter: login with reason=expired, no cookie',
    async (code, status) => {
      fetchSpy.mockResolvedValue(refusal(status, code) as never)

      const response = await run('/about')

      expect(locationOf(response).pathname).toBe('/auth/login')
      expect(locationOf(response).searchParams.get('reason')).toBe('expired')
      expect(response.headers.getSetCookie()).toEqual([])
    }
  )

  // Scenario: the answer ends the session. Expected: the three cookies cleared.
  it.each(ENDING)('%s on %i: the cookies are cleared', async (code, status) => {
    fetchSpy.mockResolvedValue(refusal(status, code) as never)

    const response = await run('/about?_r=1')

    expect(response.headers.getSetCookie()).toHaveLength(3)
    expect(response.headers.getSetCookie().every((c) => c.includes('Max-Age=0'))).toBe(true)
  })

  // Scenario: a 403 or 404 that carries no library code. Expected: a refusal, the cookies cleared.
  it.each([
    ['a 403 with an empty body', 403, ''],
    ['a 404 with an HTML page', 404, '<html>not found</html>'],
    ['a 404 with a JSON body that has no code', 404, '{"message":"nope"}'],
    ['a 403 with a code the library does not define', 403, '{"error":{"code":"x.other"}}']
  ])('%s: the cookies are cleared', async (_label, status, body) => {
    fetchSpy.mockResolvedValue(new Response(body, { status }) as never)

    const response = await run('/about?_r=1')

    expect(response.headers.getSetCookie()).toHaveLength(3)
  })

  // Scenario: a body larger than the reader allows. Expected: read no further than the bound, and
  // answer as a refusal.
  it('does not read a body past its bound', async () => {
    const huge = `{"error":{"code":"auth.tenant_suspended"},"pad":"${'a'.repeat(200_000)}"}`
    fetchSpy.mockResolvedValue(new Response(huge, { status: 403 }) as never)

    const response = await run('/about?_r=1')

    expect(response.headers.getSetCookie()).toHaveLength(3)
  })

  // Scenario: the page after a kept-session answer. Expected: served, and the refresh route is not
  // asked again, because the counter is spent.
  it('serves the public page that follows, without another refresh', async () => {
    fetchSpy.mockResolvedValue(refusal(403, AUTH_ERROR_CODES.TENANT_SUSPENDED) as never)
    const back = locationOf(await run('/about?_r=1'))
    fetchSpy.mockClear()

    const { proxy } = createAuthProxy(DEFAULT_PROXY_CONFIG)
    const served = await proxy(
      makeMockRequest({
        url: `${BASE}${back.pathname}${back.search}`,
        cookies: { has_session: '1' }
      }) as never
    )

    expect(served.headers.get('location')).toBeNull()
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  // Scenario: the tenant resumes. Expected: the same refresh cookie is forwarded and the refresh
  // succeeds.
  it('forwards the same refresh cookie once the tenant is usable again', async () => {
    fetchSpy.mockResolvedValueOnce(refusal(403, AUTH_ERROR_CODES.TENANT_SUSPENDED) as never)
    await run('/about?_r=1')
    const headers = new Headers({ 'set-cookie': 'access_token=new; Path=/' })
    fetchSpy.mockResolvedValueOnce(new Response(null, { status: 200, headers }) as never)

    const response = await run('/about?_r=1')

    const sent = fetchSpy.mock.calls.map((call) => (call[1] as RequestInit).headers)
    expect(sent).toHaveLength(2)
    expect(sent[1]).toEqual(sent[0])
    expect(String((sent[1] as Record<string, string>).cookie)).toContain('refresh_token=r1')
    expect(response.headers.getSetCookie().join(';')).toContain('access_token=new')
  })

  // Only a 403 or a 404 can keep the session, so the body of any other refusal is never read.
  it.each([400, 401, 410, 422, 500, 503])('does not read the body of a %i', async (status) => {
    const { response, pulled } = unreadBody(status)
    fetchSpy.mockResolvedValue(response as never)

    await run('/about?_r=1')

    expect(pulled).not.toHaveBeenCalled()
  })

  it.each([403, 404])('reads the body of a %i', async (status) => {
    const { response, pulled } = unreadBody(status)
    fetchSpy.mockResolvedValue(response as never)

    await run('/about?_r=1')

    expect(pulled).toHaveBeenCalled()
  })
})
