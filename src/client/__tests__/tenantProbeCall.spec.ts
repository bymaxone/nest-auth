/**
 * `probeTenant`: the public question "does a tenant own this host", on the cookie client and on the
 * bearer client built over the same methods.
 */

import { AuthClientError } from '@bymax-one/nest-auth/shared'

import { createAuthClient } from '../createAuthClient'
import { createBearerAuthClient } from '../createBearerAuthClient'
import { createMemoryTokenStore } from '../tokenStore'

const JSON_HEADERS = { 'content-type': 'application/json' }

function clients(
  timeout?: number
): (readonly [string, () => ReturnType<typeof createAuthClient>])[] {
  const bound = timeout === undefined ? {} : { timeout }
  return [
    ['cookie', () => createAuthClient({ baseUrl: 'https://api.example.com', ...bound })],
    [
      'bearer',
      () =>
        createBearerAuthClient({
          baseUrl: 'https://api.example.com',
          ...bound,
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

    // Scenario: the caller aborts while the request is in flight. Expected: the signal the request
    // carries aborts with it, and the call rejects.
    it('cancels the request when the caller aborts', async () => {
      const fetchMock = answer(() => json({ exists: false }))
      const controller = new AbortController()

      await make().probeTenant('acme.example.com', { signal: controller.signal })

      const [, init] = fetchMock.mock.calls[0] as [string, RequestInit]
      const sent = init.signal as AbortSignal
      expect(sent.aborted).toBe(false)
      controller.abort()
      expect(sent.aborted).toBe(true)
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
      expect((failure as AuthClientError).message).toMatch(
        /is not a tenant probe answer \(exists must be a boolean\)$/
      )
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

/** A fetch that never answers and ends with the abort of the signal it was given. */
function stalledFetch(): jest.Mock {
  const mock = jest.fn(
    (_input: RequestInfo | URL, init?: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(new Error('aborted')))
      })
  )
  globalThis.fetch = mock
  return mock
}

describe('probeTenant timeout', () => {
  const realFetch = globalThis.fetch

  beforeEach(() => {
    jest.useFakeTimers()
  })

  afterEach(() => {
    jest.useRealTimers()
    globalThis.fetch = realFetch
  })

  describe.each(clients(1_000))('on the %s client with timeout 1000', (_name, make) => {
    // Scenario: the server never answers. Expected: the request is aborted at the configured
    // timeout, not left to hang.
    it('aborts a request that is not answered in time', async () => {
      const fetchMock = stalledFetch()
      const failure = make()
        .probeTenant('acme.example.com')
        .catch((error: unknown) => error)

      await jest.advanceTimersByTimeAsync(999)
      const [, init] = fetchMock.mock.calls[0] as [string, RequestInit]
      expect((init.signal as AbortSignal).aborted).toBe(false)

      await jest.advanceTimersByTimeAsync(1)
      expect((init.signal as AbortSignal).aborted).toBe(true)
      expect(await failure).toBeInstanceOf(Error)
    })

    // Scenario: the answer starts but its body never ends. Expected: the timeout still applies,
    // because the body is read inside the bound.
    it('aborts an answer whose body never ends', async () => {
      globalThis.fetch = jest.fn(
        async (_input: RequestInfo | URL, init?: RequestInit) =>
          new Response(
            new ReadableStream({
              start(controller) {
                init?.signal?.addEventListener('abort', () =>
                  controller.error(new Error('aborted'))
                )
              }
            }),
            { status: 200, headers: JSON_HEADERS }
          )
      )
      const failure = make()
        .probeTenant('acme.example.com')
        .catch((error: unknown) => error)

      await jest.advanceTimersByTimeAsync(1_000)

      expect(await failure).toBeInstanceOf(Error)
    })

    // Scenario: the caller's signal aborts before the timeout. Expected: the request ends at once.
    it('still honours the caller signal', async () => {
      const fetchMock = stalledFetch()
      const controller = new AbortController()
      const failure = make()
        .probeTenant('acme.example.com', { signal: controller.signal })
        .catch((error: unknown) => error)

      controller.abort()

      expect(await failure).toBeInstanceOf(Error)
      const [, init] = fetchMock.mock.calls[0] as [string, RequestInit]
      expect((init.signal as AbortSignal).aborted).toBe(true)
    })

    // Scenario: the answer arrives in time. Expected: no timer is left running.
    it('leaves no timer behind after an answer', async () => {
      answer(() => json({ exists: true }))

      await make().probeTenant('acme.example.com')

      expect(jest.getTimerCount()).toBe(0)
    })
  })

  describe.each(clients(0))('on the %s client with timeout 0', (_name, make) => {
    it('sets no bound', async () => {
      const fetchMock = stalledFetch()
      const pending = make().probeTenant('acme.example.com')
      pending.catch(() => undefined)

      await jest.advanceTimersByTimeAsync(3_600_000)

      const [, init] = fetchMock.mock.calls[0] as [string, RequestInit]
      expect((init.signal ?? null) === null || !(init.signal as AbortSignal).aborted).toBe(true)
    })
  })

  // Scenario: no timeout configured. Expected: the client's default of 30 seconds applies.
  describe.each(clients())('on the %s client with the default timeout', (_name, make) => {
    it('aborts after 30 seconds', async () => {
      const fetchMock = stalledFetch()
      const failure = make()
        .probeTenant('acme.example.com')
        .catch((error: unknown) => error)

      await jest.advanceTimersByTimeAsync(30_000)

      const [, init] = fetchMock.mock.calls[0] as [string, RequestInit]
      expect((init.signal as AbortSignal).aborted).toBe(true)
      expect(await failure).toBeInstanceOf(Error)
    })
  })
})
