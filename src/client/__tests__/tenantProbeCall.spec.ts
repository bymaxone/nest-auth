/**
 * `probeTenant`: the public question "does a tenant own this host", on the cookie client and on the
 * bearer client built over the same methods.
 */

import { AuthClientError } from '@bymax-one/nest-auth/shared'

import { createAuthClient } from '../createAuthClient'
import { createBearerAuthClient } from '../createBearerAuthClient'
import { createMemoryTokenStore } from '../tokenStore'

const JSON_HEADERS = { 'content-type': 'application/json' }

function clients(): (readonly [string, () => ReturnType<typeof createAuthClient>])[] {
  return [
    ['cookie', () => createAuthClient({ baseUrl: 'https://api.example.com' })],
    [
      'bearer',
      () =>
        createBearerAuthClient({
          baseUrl: 'https://api.example.com',
          tokenStore: createMemoryTokenStore({
            accessToken: 'held-access',
            refreshToken: 'held-refresh'
          })
        })
    ]
  ]
}

function answer(response: () => Response) {
  const mock = jest.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => response())
  globalThis.fetch = mock
  return mock
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: JSON_HEADERS })
}

describe('probeTenant', () => {
  const realFetch = globalThis.fetch

  afterEach(() => {
    globalThis.fetch = realFetch
  })

  describe.each(clients())('on the %s client', (_name, make) => {
    // Scenario: a host the registry owns. Expected: `{ exists: true }`, asked as a plain GET with
    // the host encoded in the query, no credentials and no Authorization header.
    it('asks for the host with no credential and reads the answer', async () => {
      const fetchMock = answer(() => json({ exists: true }))

      await expect(make().probeTenant('acme.example.com')).resolves.toEqual({ exists: true })

      const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit]
      expect(url).toBe('https://api.example.com/auth/tenants/probe?host=acme.example.com')
      expect(init.method).toBe('GET')
      expect(init.credentials).toBe('omit')
      expect(new Headers(init.headers).has('authorization')).toBe(false)
      expect(fetchMock).toHaveBeenCalledTimes(1)
    })

    it('reads a host nobody owns', async () => {
      answer(() => json({ exists: false }))

      await expect(make().probeTenant('nobody.example.com')).resolves.toEqual({ exists: false })
    })

    // Scenario: a host written with characters that end a query value. Expected: they are encoded,
    // so the server reads exactly the string the caller passed.
    it('encodes the host', async () => {
      const fetchMock = answer(() => json({ exists: false }))

      await make().probeTenant('a&b=c#d e')

      const [url] = fetchMock.mock.calls[0] as [string]
      expect(url).toBe('https://api.example.com/auth/tenants/probe?host=a%26b%3Dc%23d%20e')
    })

    it('passes the abort signal on', async () => {
      const fetchMock = answer(() => json({ exists: false }))
      const controller = new AbortController()

      await make().probeTenant('acme.example.com', { signal: controller.signal })

      const [, init] = fetchMock.mock.calls[0] as [string, RequestInit]
      expect(init.signal).toBe(controller.signal)
    })

    // Scenario: the registry cannot answer. Expected: the server's own code, as an AuthClientError,
    // never `{ exists: false }`.
    it('throws the error of a refused answer, code included', async () => {
      answer(() =>
        json(
          { error: { code: 'auth.tenant_registry_unavailable', message: 'x', status: 503 } },
          503
        )
      )

      const failure = await make()
        .probeTenant('acme.example.com')
        .catch((error: unknown) => error)

      expect(failure).toBeInstanceOf(AuthClientError)
      expect(failure).toMatchObject({ status: 503, code: 'auth.tenant_registry_unavailable' })
    })

    it.each([
      ['a body with no exists member', {}],
      ['an exists member that is not a boolean', { exists: 'yes' }],
      ['a body that is not an object', null]
    ])('refuses %s with a 502', async (_label, body) => {
      answer(() => json(body))

      const failure = await make()
        .probeTenant('acme.example.com')
        .catch((error: unknown) => error)

      expect(failure).toBeInstanceOf(AuthClientError)
      expect(failure).toMatchObject({ status: 502 })
    })

    // Scenario: a probe is asked while a refresh would be possible. Expected: a 401 is the answer,
    // not a reason to refresh: the probe never goes through the refreshing wrapper.
    it('never starts a refresh', async () => {
      const fetchMock = answer(() => new Response('', { status: 401 }))

      await make()
        .probeTenant('acme.example.com')
        .catch(() => undefined)

      expect(fetchMock).toHaveBeenCalledTimes(1)
    })
  })
})
