/**
 * What `createClientRefreshHandler` answers when the upstream refresh does not succeed.
 *
 * Only a refusal of the credential is a 401. A throttle, an outage and a failed request decided
 * nothing about the session, so the handler passes the status on (or answers 502) and the client
 * keeps the user signed in.
 */

import { createClientRefreshHandler } from '..'
import { stubOf } from '../../server/__tests__/stub-of'
import { makeMockRequest } from './_testHelpers'

// Built in a hook, not when the module loads: a handler that throws on construction must fail the
// tests that use it rather than the collection of the whole file.
let handler: ReturnType<typeof createClientRefreshHandler>
beforeAll(() => {
  handler = createClientRefreshHandler({ apiBase: 'https://api.example.com' })
})

/** An upstream answer that carries a body AND a cookie, so a handler that leaks either shows. */
const upstream = (status: number, headers: Record<string, string> = {}): Response => {
  const answer = new Response('upstream body must not leak', { status, headers })
  answer.headers.append('set-cookie', 'access_token=leaked; Path=/')
  return answer
}

async function answerFor(step: Response | Error): Promise<Response> {
  const spy = jest.spyOn(globalThis, 'fetch' as never)
  if (step instanceof Error) spy.mockRejectedValueOnce(step as never)
  else spy.mockResolvedValueOnce(step as never)
  try {
    return await handler(
      makeMockRequest({
        url: 'https://app.example.com/api/auth/client-refresh',
        method: 'POST'
      }) as never
    )
  } finally {
    spy.mockRestore()
  }
}

describe('createClientRefreshHandler — an upstream that did not decide the session', () => {
  it.each([
    [429, '7'],
    [500, null],
    [502, null],
    [503, '120'],
    [504, null],
    [599, null]
  ] as const)(
    'passes a %i on, empty and not storable, keeping Retry-After %s',
    async (status, after) => {
      const response = await answerFor(
        upstream(status, after === null ? {} : { 'retry-after': after })
      )

      expect(response.status).toBe(status)
      expect(await response.text()).toBe('')
      expect(response.headers.get('cache-control')).toBe('no-store, no-cache')
      expect(response.headers.get('set-cookie')).toBeNull()
      expect(response.headers.get('retry-after')).toBe(after)
    }
  )

  it('answers a 429 with no Retry-After without inventing one', async () => {
    const response = await answerFor(upstream(429))

    expect(response.status).toBe(429)
    expect(response.headers.has('retry-after')).toBe(false)
  })

  // `fetch` hands back a status above 599, but `new Response` refuses to carry one, so the upstream
  // is a stand-in with the shape the handler reads.
  it.each([600, 999])(
    'answers 502 for an upstream status of %i instead of throwing',
    async (status) => {
      const stub = stubOf<Response>({
        ok: false,
        status,
        type: 'basic',
        headers: new Headers({ 'retry-after': '5' })
      })

      const response = await answerFor(stub)

      expect(response.status).toBe(502)
      expect(await response.text()).toBe('')
      expect(response.headers.get('cache-control')).toBe('no-store, no-cache')
      expect(response.headers.has('retry-after')).toBe(false)
    }
  )

  it('answers 502, empty and not storable, when the request to the upstream fails', async () => {
    const response = await answerFor(new TypeError('fetch failed'))

    expect(response.status).toBe(502)
    expect(await response.text()).toBe('')
    expect(response.headers.get('cache-control')).toBe('no-store, no-cache')
  })
})

describe('createClientRefreshHandler — an upstream that refused or could not succeed', () => {
  it.each([400, 401, 403, 404, 409, 410, 422, 302])(
    'answers an empty 401 for an upstream %i, and drops a Retry-After it carried',
    async (status) => {
      const response = await answerFor(upstream(status, { 'retry-after': '9' }))

      expect(response.status).toBe(401)
      expect(await response.text()).toBe('')
      expect(response.headers.get('cache-control')).toBe('no-store, no-cache')
      expect(response.headers.has('retry-after')).toBe(false)
    }
  )

  it('answers an empty 401 for a 2xx that sets no cookie', async () => {
    const response = await answerFor(new Response(null, { status: 200 }))

    expect(response.status).toBe(401)
    expect(await response.text()).toBe('')
  })
})
