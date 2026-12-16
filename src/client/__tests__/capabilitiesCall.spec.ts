/**
 * `getCapabilities` and `getCapabilitiesIfChanged`: the public read of what a deployment offers, on
 * the cookie client and on the bearer client built over the same methods.
 */

import contract from '../../../conformance/wire-contract.json'
import { createAuthClient } from '../createAuthClient'
import { createBearerAuthClient } from '../createBearerAuthClient'
import { createMemoryTokenStore } from '../tokenStore'

const ETAG = 'a'.repeat(64)
const BODY = { schemaVersion: 1, etag: ETAG, tokenDelivery: 'cookie' }
const JSON_HEADERS = { 'content-type': 'application/json' }

function clients(): (readonly [string, () => ReturnType<typeof createAuthClient>])[] {
  return [
    ['cookie', () => createAuthClient({ baseUrl: 'https://api.example.com' })],
    [
      'bearer',
      () =>
        createBearerAuthClient({
          baseUrl: 'https://api.example.com',
          tokenStore: createMemoryTokenStore()
        })
    ]
  ]
}

function answer(response: () => Response) {
  const mock = jest.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => response())
  globalThis.fetch = mock
  return mock
}

function sentHeaders(mock: jest.Mock, call = 0): Headers {
  return new Headers((mock.mock.calls[call] as [unknown, RequestInit])[1].headers)
}

describe('capabilities calls', () => {
  const realFetch = globalThis.fetch

  afterEach(() => {
    globalThis.fetch = realFetch
  })

  it('names the route the wire contract declares', () => {
    expect(contract.responseBodies.capabilities.route).toBe('GET capabilities')
  })

  describe.each(clients())('on the %s client', (_name, make) => {
    it('GETs the capabilities route without a tag and returns the value', async () => {
      const fetchMock = answer(
        () => new Response(JSON.stringify(BODY), { status: 200, headers: JSON_HEADERS })
      )
      await expect(make().getCapabilities()).resolves.toEqual(BODY)
      const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit]
      expect(url).toBe('https://api.example.com/auth/capabilities')
      expect(init.method).toBe('GET')
      expect(sentHeaders(fetchMock).has('if-none-match')).toBe(false)
    })

    it('sends the tag it was given as a quoted If-None-Match', async () => {
      const fetchMock = answer(
        () => new Response(JSON.stringify(BODY), { status: 200, headers: JSON_HEADERS })
      )
      await expect(make().getCapabilitiesIfChanged('b'.repeat(64))).resolves.toEqual(BODY)
      expect(sentHeaders(fetchMock).get('if-none-match')).toBe(`"${'b'.repeat(64)}"`)
    })

    it('resolves null when the server answers 304 to a tag', async () => {
      answer(() => new Response(null, { status: 304 }))
      await expect(make().getCapabilitiesIfChanged(ETAG)).resolves.toBeNull()
    })

    it('refuses a 304 nobody asked for', async () => {
      answer(() => new Response(null, { status: 304 }))
      await expect(make().getCapabilities()).rejects.toMatchObject({
        status: 502,
        message: expect.stringMatching(/was 304 though no tag was sent$/)
      })
    })

    it('refuses a schemaVersion it does not read', async () => {
      answer(
        () =>
          new Response(JSON.stringify({ ...BODY, schemaVersion: 2 }), {
            status: 200,
            headers: JSON_HEADERS
          })
      )
      await expect(make().getCapabilities()).rejects.toMatchObject({
        status: 502,
        message: expect.stringMatching(/has a schemaVersion 2 which this client does not read$/)
      })
    })

    it('refuses a body that is not an object', async () => {
      answer(() => new Response('null', { status: 200, headers: JSON_HEADERS }))
      await expect(make().getCapabilities()).rejects.toMatchObject({
        status: 502,
        message: expect.stringMatching(/has a schemaVersion which this client does not read$/)
      })
    })

    it('does not print a schemaVersion that is not a number', async () => {
      answer(
        () =>
          new Response(JSON.stringify({ ...BODY, schemaVersion: '<script>' }), {
            status: 200,
            headers: JSON_HEADERS
          })
      )
      await expect(make().getCapabilities()).rejects.toMatchObject({
        status: 502,
        message: expect.stringMatching(/has a schemaVersion which this client does not read$/)
      })
    })

    it('throws the error of a refused answer', async () => {
      answer(
        () =>
          new Response(JSON.stringify({ message: 'nope' }), { status: 429, headers: JSON_HEADERS })
      )
      await expect(make().getCapabilities()).rejects.toMatchObject({ status: 429 })
    })

    it.each(['', 'A'.repeat(64), 'a'.repeat(63), 'a'.repeat(64) + '"', '*', 'z' + 'a'.repeat(64)])(
      'refuses the tag %j before sending anything',
      async (tag) => {
        const fetchMock = answer(() => new Response(null, { status: 304 }))
        await expect(make().getCapabilitiesIfChanged(tag)).rejects.toThrow(
          new TypeError('etag must be the 64 lowercase hexadecimal characters the server issued')
        )
        expect(fetchMock).not.toHaveBeenCalled()
      }
    )

    it('cancels the request when the signal aborts', async () => {
      globalThis.fetch = jest.fn(
        (_input: RequestInfo | URL, init?: RequestInit) =>
          new Promise<Response>((_resolve, reject) => {
            const signal = init?.signal
            if (signal?.aborted === true) return reject(signal.reason)
            signal?.addEventListener('abort', () => reject(signal.reason))
          })
      )
      const controller = new AbortController()
      const pending = make().getCapabilities({ signal: controller.signal })
      controller.abort(new Error('stop'))
      await expect(pending).rejects.toThrow()
    })
  })
})
