/**
 * The cookie client against the REAL `createClientRefreshHandler`: only `fetch` is faked, and it
 * serves the same-origin refresh route by calling the shipped handler, whose own upstream call goes
 * to a scripted API.
 *
 * What the client concludes must follow from what the API said: an outage or a throttle keeps the
 * session (`getMe` throws a non-terminal error and `onSessionExpired` is not called), a refusal
 * ends it.
 */

import { createClientRefreshHandler } from '../../nextjs'
import { makeMockRequest } from '../../nextjs/__tests__/_testHelpers'
import { stubOf } from '../../server/__tests__/stub-of'
import { createAuthClient } from '../createAuthClient'

const API = 'https://api.test'
const ROUTE = 'https://app.test/api/auth/client-refresh'

/** The upstream refresh the handler calls: what the API answers, or a failed request. */
type UpstreamRefresh = Response | Error

function build(upstream: UpstreamRefresh): {
  client: ReturnType<typeof createAuthClient>
  expired: jest.Mock
  seen: string[]
} {
  const handler = createClientRefreshHandler({ apiBase: API })
  const seen: string[] = []
  const fake = jest.fn(async (input: RequestInfo | URL) => {
    const url = String(input)
    seen.push(url)
    if (url === `${API}/auth/refresh`) {
      if (upstream instanceof Error) throw upstream
      return upstream
    }
    if (url.endsWith('/client-refresh')) {
      return handler(makeMockRequest({ url: ROUTE, method: 'POST' }) as never)
    }
    return new Response(JSON.stringify({ error: { code: 'auth.token_invalid' } }), {
      status: 401,
      headers: { 'content-type': 'application/json' }
    })
  })
  jest.spyOn(globalThis, 'fetch' as never).mockImplementation(fake as never)
  const expired = jest.fn()
  const client = createAuthClient({ baseUrl: API, onSessionExpired: expired })
  return { client, expired, seen }
}

afterEach(() => jest.restoreAllMocks())

describe('createAuthClient through the real client-refresh handler', () => {
  it.each([
    ['a 503', new Response(null, { status: 503 }), 503],
    ['a 429', new Response(null, { status: 429, headers: { 'retry-after': '3' } }), 429],
    ['a failed request', new TypeError('fetch failed'), 502],
    [
      'a status above 599',
      stubOf<Response>({ ok: false, status: 999, type: 'basic', headers: new Headers() }),
      502
    ]
  ] as const)('keeps the session when the API answers %s', async (_label, upstream, status) => {
    const { client, expired, seen } = build(upstream)

    await expect(client.getMe()).rejects.toMatchObject({ name: 'AuthClientError', status })

    expect(expired).not.toHaveBeenCalled()
    expect(seen.filter((u) => u === `${API}/auth/refresh`)).toHaveLength(1)
  })

  it('ends the session when the API refuses the refresh credential', async () => {
    const { client, expired, seen } = build(new Response(null, { status: 401 }))

    await expect(client.getMe()).rejects.toMatchObject({ status: 401 })

    expect(expired).toHaveBeenCalledTimes(1)
    expect(seen.filter((u) => u === `${API}/auth/refresh`)).toHaveLength(1)
  })
})
