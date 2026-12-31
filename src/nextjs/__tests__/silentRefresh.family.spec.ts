/**
 * @fileoverview The two Next.js refresh routes agree on which upstream answers leave the session
 * alone: wherever the client route reports that the upstream did not decide (429, 5xx, a throw, a
 * status above 599) the silent-refresh route keeps the cookies, and wherever the client route
 * refuses it clears them. A status in either table below that the client route answers
 * differently fails here until the silent-refresh route follows. A 403 is not in the table: which 403 codes end the session is a
 * separate question, answered by the code and not by the status.
 * @layer nextjs
 */

import { stubOf } from '../../server/__tests__/stub-of'
import { createClientRefreshHandler, createSilentRefreshHandler } from '..'
import { makeMockRequest } from './_testHelpers'

const API_BASE = 'https://api.example.com'

function upstream(status: number, opaqueRedirect = false): Response {
  return stubOf<Response>({
    ok: status >= 200 && status < 300,
    status,
    type: opaqueRedirect ? 'opaqueredirect' : 'default',
    headers: stubOf<Headers>({ get: () => null, getSetCookie: () => [] })
  })
}

type Arrange = (fetchSpy: jest.SpyInstance) => void

const UNDECIDED: ReadonlyArray<readonly [string, Arrange]> = [
  ...[429, 500, 502, 503, 599, 600, 999].map((status): readonly [string, Arrange] => [
    `a ${status}`,
    (spy) => spy.mockResolvedValue(upstream(status))
  ]),
  ['a fetch that throws', (spy) => spy.mockRejectedValue(new Error('connection reset'))]
]

const REFUSED: ReadonlyArray<readonly [string, Arrange]> = [
  ...[400, 401, 404, 408, 409, 410, 422, 425, 428, 430, 499].map(
    (status): readonly [string, Arrange] => [
      `a ${status}`,
      (spy) => spy.mockResolvedValue(upstream(status))
    ]
  ),
  ['an opaque redirect', (spy) => spy.mockResolvedValue(upstream(302, true))],
  ['a 2xx without cookies', (spy) => spy.mockResolvedValue(upstream(200))]
]

describe('the two refresh routes agree on an upstream that did not decide the session', () => {
  let fetchSpy: jest.SpyInstance

  beforeEach(() => {
    fetchSpy = jest.spyOn(globalThis, 'fetch' as never) as jest.SpyInstance
  })

  async function viaClientRoute(): Promise<Response> {
    const handler = createClientRefreshHandler({ apiBase: API_BASE })
    return handler(
      makeMockRequest({
        method: 'POST',
        url: 'https://app.example.com/api/auth/client-refresh'
      }) as never
    )
  }

  async function viaSilentRoute(): Promise<Response> {
    const handler = createSilentRefreshHandler({
      apiBase: API_BASE,
      loginPath: '/auth/login',
      cookieNames: { access: 'access_token', refresh: 'refresh_token', hasSession: 'has_session' }
    })
    return handler(
      makeMockRequest({
        url: 'https://app.example.com/api/auth/silent-refresh?redirect=/dashboard?_r=1'
      }) as never
    )
  }

  it.each(UNDECIDED)(
    'keeps the cookies on %s, as the client route does not refuse it',
    async (_l, arrange) => {
      arrange(fetchSpy)
      const clientAnswer = await viaClientRoute()
      arrange(fetchSpy)
      const silentAnswer = await viaSilentRoute()

      expect(clientAnswer.status).not.toBe(401)
      expect(silentAnswer.headers.getSetCookie()).toEqual([])
    }
  )

  it.each(REFUSED)(
    'clears the cookies on %s, as the client route refuses it',
    async (_l, arrange) => {
      arrange(fetchSpy)
      const clientAnswer = await viaClientRoute()
      arrange(fetchSpy)
      const silentAnswer = await viaSilentRoute()

      expect(clientAnswer.status).toBe(401)
      expect(silentAnswer.headers.getSetCookie().filter((c) => /Max-Age=0/i.test(c))).toHaveLength(
        3
      )
    }
  )
})
