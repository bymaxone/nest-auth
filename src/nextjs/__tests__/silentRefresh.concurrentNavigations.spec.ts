/**
 * @fileoverview Tabs restored together are redirected to the silent-refresh route by the proxy with
 * no script running, so no Web Lock orders them: three navigations that present one refresh cookie
 * at once reach the server as one rotation, one grace recovery and one replay.
 */

import { makeServer } from '../../client/__tests__/fakeBrowser'
import type { Jar, ServerLog } from '../../client/__tests__/fakeBrowser'
import { createSilentRefreshHandler } from '..'
import { makeMockRequest } from './_testHelpers'

describe('createSilentRefreshHandler — navigations that present one cookie together', () => {
  let fetchSpy: jest.SpyInstance
  let log: ServerLog

  beforeEach(() => {
    const jar: Jar = { access: 'expired', refresh: 'rt0' }
    const server = makeServer(jar)
    log = server.log
    fetchSpy = jest
      .spyOn(globalThis, 'fetch')
      .mockImplementation((input: RequestInfo | URL) => server.fetchImpl(input))
  })

  afterEach(() => {
    fetchSpy.mockRestore()
  })

  it('reaches the server as a replay for the third navigation', async () => {
    const handler = createSilentRefreshHandler({
      apiBase: 'https://api.example.com',
      loginPath: '/login',
      cookieNames: { access: 'access_token', refresh: 'refresh_token', hasSession: 'has_session' }
    })
    const navigate = (): ReturnType<typeof handler> =>
      handler(
        makeMockRequest({
          method: 'GET',
          url: 'https://app.example.com/api/auth/silent-refresh?redirect=/dashboard',
          headers: { 'sec-fetch-site': 'same-origin' },
          cookies: { refresh_token: 'rt0' }
        }) as never
      )

    await Promise.all([navigate(), navigate(), navigate()])

    expect({ rotations: log.rotations, graces: log.graces, reuses: log.reuses }).toEqual({
      rotations: 1,
      graces: 1,
      reuses: 1
    })
  })

  it('answers three document navigations with a page that calls no upstream and sets no cookie when the option is on', async () => {
    const handler = createSilentRefreshHandler({
      apiBase: 'https://api.example.com',
      loginPath: '/login',
      cookieNames: { access: 'access_token', refresh: 'refresh_token', hasSession: 'has_session' },
      serializeTabRefresh: { graceWindowSeconds: 30 }
    })
    const navigate = (): ReturnType<typeof handler> =>
      handler(
        makeMockRequest({
          method: 'GET',
          url: 'https://app.example.com/api/auth/silent-refresh?redirect=/dashboard',
          headers: {
            'sec-fetch-site': 'same-origin',
            'sec-fetch-dest': 'document',
            'sec-fetch-mode': 'navigate'
          },
          cookies: { refresh_token: 'rt0' }
        }) as never
      )

    const responses = await Promise.all([navigate(), navigate(), navigate()])

    expect(responses.map((r) => r.status)).toEqual([200, 200, 200])
    expect(responses.map((r) => r.headers.get('content-type'))).toEqual(
      Array(3).fill('text/html; charset=utf-8')
    )
    expect(responses.map((r) => r.headers.getSetCookie())).toEqual([[], [], []])
    expect(fetchSpy).not.toHaveBeenCalled()
    expect({ rotations: log.rotations, graces: log.graces, reuses: log.reuses }).toEqual({
      rotations: 0,
      graces: 0,
      reuses: 0
    })
  })
})
