/**
 * The proxy helpers and the platform plane's cookies.
 *
 * The helpers serve the dashboard plane. When the platform plane delivers its session in cookies,
 * the same browser can hold both sets: the helpers must forward the whole `Cookie` header upstream
 * and must clear only the three cookies they were configured with, so a platform cookie is neither
 * stripped nor cleared unless the host names it.
 */

import { createLogoutHandler } from '..'
import { makeMockRequest } from './_testHelpers'

const PLATFORM_COOKIES =
  'platform_access_token=pa; platform_refresh_token=pr; platform_mfa_temp_token=pm'

describe('the proxy helpers — platform cookies', () => {
  let fetchSpy: jest.SpyInstance

  beforeEach(() => {
    fetchSpy = jest.spyOn(globalThis, 'fetch' as never) as jest.SpyInstance
  })

  afterEach(() => {
    fetchSpy.mockRestore()
  })

  // Scenario: a dashboard logout from a browser that also holds the platform cookies.
  // Expected: the upstream call carries the whole Cookie header, and the answer clears exactly the
  // three configured cookies and none of the platform ones.
  it('forwards every cookie on logout and clears only the configured three', async () => {
    fetchSpy.mockResolvedValue(new Response(null, { status: 204 }))
    const handler = createLogoutHandler({
      apiBase: 'https://api.example.com',
      cookieNames: { access: 'access_token', refresh: 'refresh_token', hasSession: 'has_session' },
      mode: 'status'
    })
    const cookie = `refresh_token=rt; access_token=at; has_session=1; ${PLATFORM_COOKIES}`
    const request = makeMockRequest({
      url: 'https://app.example.com/api/auth/logout',
      method: 'POST',
      headers: { cookie }
    })

    const response = await handler(request as never)

    const sent = (fetchSpy.mock.calls[0]?.[1] as { headers: Record<string, string> }).headers
    expect(sent['cookie']).toBe(cookie)
    const cleared: string[] = []
    response.headers.forEach((value, name) => {
      if (name.toLowerCase() === 'set-cookie') cleared.push(value.split('=')[0] ?? '')
    })
    expect(cleared.sort()).toEqual(['access_token', 'has_session', 'refresh_token'])
  })
})
