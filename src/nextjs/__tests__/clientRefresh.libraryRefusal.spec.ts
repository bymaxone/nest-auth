/**
 * @fileoverview How the client-refresh route answers a refresh the library refused: a refusal that
 * says nothing about the credential goes on with its status and only its code, a session-ending
 * code or an answer without a library code is the empty 401. Only `fetch` is faked.
 * @layer nextjs
 */

import { AUTH_ERROR_CODES } from '@bymax-one/nest-auth/shared'

import { createClientRefreshHandler } from '..'
import { SESSION_ENDING_CODES } from '../helpers/refreshRefusal'
import { makeMockRequest } from './_testHelpers'

const handler = createClientRefreshHandler({ apiBase: 'https://api.example.com' })

const post = (): Promise<Response> =>
  handler(
    makeMockRequest({
      method: 'POST',
      url: 'https://app.example.com/api/auth/client-refresh',
      headers: { 'sec-fetch-site': 'same-origin', cookie: 'refresh_token=r1' }
    }) as never
  )

const upstream = (status: number, body: string, headers: Record<string, string> = {}): Response =>
  new Response(body, { status, headers })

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

describe('createClientRefreshHandler — a library refusal', () => {
  let fetchSpy: jest.SpyInstance

  beforeEach(() => {
    fetchSpy = jest.spyOn(globalThis, 'fetch' as never) as jest.SpyInstance
  })

  // (a), (e): a code that says nothing about the credential goes on with its status.
  it.each([
    [403, AUTH_ERROR_CODES.UNTRUSTED_ORIGIN],
    [403, AUTH_ERROR_CODES.TENANT_SUSPENDED],
    [404, AUTH_ERROR_CODES.TENANT_NOT_FOUND],
    [403, AUTH_ERROR_CODES.INVALID_CREDENTIALS]
  ])('%i %s: the status and a body with only the code, no cookie', async (status, code) => {
    fetchSpy.mockResolvedValue(upstream(status, JSON.stringify({ error: { code } })) as never)

    const response = await post()

    expect(response.status).toBe(status)
    expect(await response.json()).toEqual({ error: { code } })
    expect(response.headers.get('cache-control')).toBe('no-store, no-cache')
    expect(response.headers.get('content-type')).toContain('application/json')
    expect(response.headers.getSetCookie()).toEqual([])
  })

  // (b), (c): no library code, a refusal.
  it.each([
    ['a 403 with an empty body', 403, ''],
    ['a 403 with a non-JSON body', 403, 'Forbidden'],
    ['a 404 without a code', 404, '{"message":"not found"}'],
    ['a 404 with an HTML page', 404, '<html>404</html>'],
    ['a 403 with a code the library does not define', 403, '{"error":{"code":"x.other"}}']
  ])('%s: the empty 401', async (_label, status, body) => {
    fetchSpy.mockResolvedValue(upstream(status, body) as never)

    const response = await post()

    expect(response.status).toBe(401)
    expect(await response.text()).toBe('')
  })

  // (d): a session-ending code is a refusal.
  it.each([...SESSION_ENDING_CODES])('403 %s: the empty 401', async (code) => {
    fetchSpy.mockResolvedValue(upstream(403, JSON.stringify({ error: { code } })) as never)

    const response = await post()

    expect(response.status).toBe(401)
    expect(await response.text()).toBe('')
  })

  // (f): nothing of the upstream but the code reaches the browser.
  it('passes on neither the upstream body, nor its headers, nor another field', async () => {
    const body = JSON.stringify({
      error: { code: AUTH_ERROR_CODES.TENANT_SUSPENDED, message: 'secret', details: [1] },
      extra: 'x'
    })
    fetchSpy.mockResolvedValue(
      upstream(403, body, { 'x-internal': 'yes', 'set-cookie': 'a=b', 'retry-after': '9' }) as never
    )

    const response = await post()

    expect(await response.text()).toBe('{"error":{"code":"auth.tenant_suspended"}}')
    expect(response.headers.get('x-internal')).toBeNull()
    expect(response.headers.get('retry-after')).toBeNull()
    expect(response.headers.getSetCookie()).toEqual([])
  })

  // Only a 403 or a 404 can keep the session, so the body of any other refusal is never read.
  it.each([400, 401, 410, 422])('does not read the body of a %i', async (status) => {
    const { response, pulled } = unreadBody(status)
    fetchSpy.mockResolvedValue(response as never)

    const answer = await post()

    expect(answer.status).toBe(401)
    expect(pulled).not.toHaveBeenCalled()
  })

  it.each([500, 503])('does not read the body of a %i', async (status) => {
    const { response, pulled } = unreadBody(status)
    fetchSpy.mockResolvedValue(response as never)

    const answer = await post()

    expect(answer.status).toBe(status)
    expect(pulled).not.toHaveBeenCalled()
  })

  it.each([403, 404])('reads the body of a %i', async (status) => {
    const { response, pulled } = unreadBody(status)
    fetchSpy.mockResolvedValue(response as never)

    await post()

    expect(pulled).toHaveBeenCalled()
  })
})
