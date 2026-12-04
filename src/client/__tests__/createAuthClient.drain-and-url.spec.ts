/**
 * What `createAuthClient` does with a drain that rejects, an envelope that carries no `details`, and
 * a path that is already absolute. Each is a branch the client specs reach only by accident.
 */

import { AuthClientError } from '../../shared'
import { createAuthClient, resolveTransport } from '../createAuthClient'
import type { AuthFetch } from '../createAuthFetch'

describe('createAuthClient — draining a body whose cancel rejects', () => {
  // A drain that REJECTS (a locked body, or a source whose `cancel()` throws) must not surface:
  // the drain is fire-and-forget, so an unhandled rejection would crash a Node consumer that
  // runs with `--unhandled-rejections=throw`, and nothing downstream is waiting to catch it.
  it('resolves, with no unhandled rejection, when the drain promise rejects', async () => {
    const unhandled = jest.fn()
    process.on('unhandledRejection', unhandled)
    try {
      const response = new Response(null, { status: 204 })
      Object.defineProperty(response, 'body', {
        value: { cancel: () => Promise.reject(new Error('cancel failed')) }
      })
      const authFetch = jest.fn(async () => response) as unknown as AuthFetch
      const client = createAuthClient({ baseUrl: 'https://api.example.com', authFetch })

      await expect(client.logout()).resolves.toBeUndefined()
      await new Promise<void>((resolve) => setImmediate(resolve))
      expect(unhandled).not.toHaveBeenCalled()
    } finally {
      process.off('unhandledRejection', unhandled)
    }
  })
})

describe('createAuthClient — an error envelope with no details key', () => {
  // An envelope that omits `details` altogether is read as `details: null`, never as an absent
  // key: the type promises a record-or-null, and a consumer testing `=== null` must be able to
  // rely on it. Pins the absent-key case apart from the explicit-null one.
  it('reads the envelope as details null', async () => {
    const authFetch = jest.fn(
      async () =>
        new Response(
          JSON.stringify({ error: { code: 'auth.invalid_credentials', message: 'Invalid' } }),
          { status: 401, headers: { 'Content-Type': 'application/json' } }
        )
    ) as unknown as AuthFetch
    const client = createAuthClient({ baseUrl: 'https://api.example.com', authFetch })

    let caught: unknown
    await client.refresh().catch((err: unknown) => {
      caught = err
    })

    expect(caught).toBeInstanceOf(AuthClientError)
    if (caught instanceof AuthClientError) {
      expect(caught.body).toEqual({
        message: 'Invalid',
        error: 'Error',
        statusCode: 401,
        code: 'auth.invalid_credentials',
        details: null
      })
    }
  })
})

describe('resolveTransport — URL composition', () => {
  // A path that already starts with `/` is a route mounted outside the prefix (the proxy's
  // `/api/auth/client-refresh`): it is appended to the base as it is, with no prefix inserted.
  // Pins the branch apart from the relative one, which every client method exercises.
  it('appends an absolute path to the base without the route prefix', () => {
    const { url } = resolveTransport({ baseUrl: 'https://api.example.com/', routePrefix: 'auth' })

    expect(url('/api/auth/client-refresh')).toBe('https://api.example.com/api/auth/client-refresh')
  })

  it('places a relative path under the route prefix', () => {
    const { url } = resolveTransport({ baseUrl: 'https://api.example.com', routePrefix: 'auth' })

    expect(url('login')).toBe('https://api.example.com/auth/login')
  })
})
