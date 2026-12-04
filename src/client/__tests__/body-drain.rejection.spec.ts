/**
 * Layer: client. Pins the drain of a response body that fails to cancel.
 *
 * Goal: both drain call sites — `expectNoContent` in `createAuthClient` and the refresh drain in
 * `createAuthFetch` — start `body.cancel()` without awaiting it, so a rejection of that promise
 * has no caller to reach. Each must swallow it: an unhandled rejection terminates a Node process
 * by default, and this code runs on every logout and every token rotation.
 *
 * Mocks: `globalThis.fetch` is replaced where the fetch wrapper is under test, and the response
 * body is replaced by an object whose `cancel` rejects.
 */

import { createAuthClient } from '../createAuthClient'
import { createAuthFetch } from '../createAuthFetch'

/** A response whose body drain rejects, as a stream that errors while being cancelled would. */
function responseWithFailingDrain(status: number, json?: unknown): Response {
  const response = new Response(json === undefined ? null : JSON.stringify(json), {
    status,
    headers: { 'Content-Type': 'application/json' }
  })
  Object.defineProperty(response, 'body', {
    value: { cancel: () => Promise.reject(new Error('stream failed while cancelling')) }
  })
  return response
}

/** Lets the runtime report any rejection nobody handled: it does so after the microtask queue drains. */
async function untilRejectionsAreReported(): Promise<void> {
  await new Promise<void>((resolve) => setImmediate(resolve))
  await new Promise<void>((resolve) => setImmediate(resolve))
}

describe('response body drain that rejects', () => {
  const unhandled: unknown[] = []
  const record = (reason: unknown): void => {
    unhandled.push(reason)
  }

  beforeEach(() => {
    unhandled.length = 0
    process.on('unhandledRejection', record)
  })

  afterEach(() => {
    process.off('unhandledRejection', record)
    jest.restoreAllMocks()
  })

  it('leaves no unhandled rejection when the body of a no-content answer fails to cancel', async () => {
    const client = createAuthClient({
      baseUrl: 'https://api.example.com',
      authFetch: () => Promise.resolve(responseWithFailingDrain(204))
    })

    await expect(client.logout()).resolves.toBeUndefined()
    await untilRejectionsAreReported()

    expect(unhandled).toStrictEqual([])
  })

  it('leaves no unhandled rejection when the refresh answer fails to cancel', async () => {
    const answers = [
      new Response(null, { status: 401 }),
      responseWithFailingDrain(200, { accessToken: 'rotated' }),
      new Response(JSON.stringify({ ok: true }), { status: 200 })
    ]
    jest.spyOn(globalThis, 'fetch').mockImplementation(() => {
      const next = answers.shift()
      return next ? Promise.resolve(next) : Promise.reject(new Error('no answer left'))
    })

    const response = await createAuthFetch()('/api/users')
    await untilRejectionsAreReported()

    expect(response.status).toBe(200)
    expect(unhandled).toStrictEqual([])
  })
})
