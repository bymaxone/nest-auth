/**
 * `getMe` takes an optional `signal`, on the cookie client and on the bearer client built over the
 * same methods: an abort cancels the request, and a call without one still sends a plain GET.
 */

import { createAuthClient } from '../createAuthClient'
import { createBearerAuthClient } from '../createBearerAuthClient'
import { createMemoryTokenStore } from '../tokenStore'

const USER = { id: 'u1', email: 'a@e.test', tenantId: 't1' }

/** A fetch that never answers, and rejects with the signal's reason once it aborts. */
function hangingFetch() {
  return jest.fn(
    (_input: RequestInfo | URL, init?: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        const signal = init?.signal
        if (signal?.aborted === true) return reject(signal.reason)
        signal?.addEventListener('abort', () => reject(signal.reason))
      })
  )
}

describe('getMe with a signal', () => {
  const realFetch = globalThis.fetch

  afterEach(() => {
    globalThis.fetch = realFetch
  })

  it.each([
    ['cookie', () => createAuthClient({ baseUrl: 'https://api.example.com' })],
    [
      'bearer',
      () =>
        createBearerAuthClient({
          baseUrl: 'https://api.example.com',
          tokenStore: createMemoryTokenStore()
        })
    ]
  ] as const)(
    'cancels the request of the %s client when the signal aborts',
    async (_name, make) => {
      const fetchMock = hangingFetch()
      globalThis.fetch = fetchMock
      const controller = new AbortController()
      const pending = make().getMe({ signal: controller.signal })
      controller.abort(new Error('stop'))
      await expect(pending).rejects.toThrow()
      expect(fetchMock).toHaveBeenCalledTimes(1)
    }
  )

  it('sends the same GET without a signal', async () => {
    const fetchMock = jest.fn(
      async (_input: RequestInfo | URL, _init?: RequestInit) =>
        new Response(JSON.stringify(USER), {
          status: 200,
          headers: { 'content-type': 'application/json' }
        })
    )
    globalThis.fetch = fetchMock
    await expect(createAuthClient({ baseUrl: 'https://api.example.com' }).getMe()).resolves.toEqual(
      USER
    )
    expect(fetchMock.mock.calls[0]?.[1]?.method).toBe('GET')
  })
})
