/**
 * `createAuthFetch` measured against a real HTTP server: what reaches the wire is the assertion,
 * so `fetch` is not mocked.
 */
import { createServer, type IncomingHttpHeaders, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { setFlagsFromString } from 'node:v8'
import { runInNewContext } from 'node:vm'

import { createAuthFetch, type AuthFetch, type AuthFetchConfig } from '../createAuthFetch'

setFlagsFromString('--expose-gc')
const collectGarbage = runInNewContext('gc') as () => void

interface Seen {
  method: string | undefined
  headers: IncomingHttpHeaders
  body: string
}

/** What the server does with the requests it receives. */
interface Script {
  unauthorized: number
  refreshStatus: number
  hang: boolean
  onRequest?: () => void
  /** Takes over the answer of the refresh route, to time it against something else. */
  onRefresh?: (answer: () => void) => void
}

describe('createAuthFetch, Request input and non-string bodies', () => {
  let server: Server
  let origin: string
  let seen: Seen[]
  let refreshes: number
  let script: Script

  beforeEach(async () => {
    seen = []
    refreshes = 0
    script = { unauthorized: 0, refreshStatus: 200, hang: false }
    server = createServer((req, res) => {
      const chunks: Buffer[] = []
      req.on('data', (chunk: Buffer) => chunks.push(chunk))
      req.on('end', () => {
        if (req.url === '/refresh') {
          refreshes += 1
          const answer = (): void => void res.writeHead(script.refreshStatus).end()
          if (script.onRefresh === undefined) answer()
          else script.onRefresh(answer)
          return
        }
        seen.push({
          method: req.method,
          headers: req.headers,
          body: Buffer.concat(chunks).toString('utf8')
        })
        script.onRequest?.()
        if (script.unauthorized > 0) {
          script.unauthorized -= 1
          res.writeHead(401, { 'content-type': 'application/json' })
          res.end(JSON.stringify({ error: { code: 'auth.token_invalid' } }))
          return
        }
        if (!script.hang) res.writeHead(200).end()
      })
    })
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
    origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  })

  afterEach(async () => {
    jest.restoreAllMocks()
    server.closeAllConnections()
    await new Promise((done) => server.close(done))
  })

  const wrapper = (config: AuthFetchConfig = {}): AuthFetch =>
    createAuthFetch({ refreshEndpoint: `${origin}/refresh`, ...config })
  const url = (): string => `${origin}/resource`
  const contentTypes = (): (string | undefined)[] => seen.map((s) => s.headers['content-type'])
  const stream = (text: string): ReadableStream<Uint8Array> =>
    new Blob([text]).stream() as ReadableStream<Uint8Array>
  const form = (): FormData => {
    const data = new FormData()
    data.set('field', 'value')
    return data
  }

  describe('headers', () => {
    it('copies the configured headers when the wrapper is built', async () => {
      const configured = { 'x-tenant': 'a' }
      const authFetch = wrapper({ defaultHeaders: configured })
      configured['x-tenant'] = 'b'

      await authFetch(url())

      expect(seen[0]?.headers['x-tenant']).toBe('a')
    })

    it('refuses an invalid configured header name when the wrapper is built', () => {
      expect(() => wrapper({ defaultHeaders: { 'bad name': 'v' } })).toThrow('invalid header name')
    })

    it('keeps the headers of a Request, on the first send and on the retry', async () => {
      script.unauthorized = 1
      const request = new Request(url(), {
        method: 'POST',
        headers: { 'content-type': 'text/csv', 'x-custom': 'kept' },
        body: 'a,b'
      })

      const response = await wrapper()(request)

      expect(response.status).toBe(200)
      expect(seen.map((s) => [s.headers['content-type'], s.headers['x-custom']])).toEqual([
        ['text/csv', 'kept'],
        ['text/csv', 'kept']
      ])
    })

    it('merges defaults, then the Request, then init, each replacing the one before', async () => {
      const authFetch = wrapper({ defaultHeaders: { 'x-a': 'default', 'x-b': 'default' } })
      const request = new Request(url(), { headers: { 'x-b': 'request', 'x-c': 'request' } })

      await authFetch(request, { headers: { 'x-c': 'init' } })

      expect(seen[0]?.headers).toMatchObject({ 'x-a': 'default', 'x-b': 'request', 'x-c': 'init' })
    })
  })

  describe('method and body', () => {
    it.each(['DELETE', 'PUT', 'PATCH'])('sends the %s method of a Request', async (method) => {
      await wrapper()(new Request(url(), { method }))

      expect(seen[0]?.method).toBe(method)
    })

    it('retries a Request with the same body after a refresh', async () => {
      script.unauthorized = 1

      const response = await wrapper()(new Request(url(), { method: 'POST', body: 'a,b é' }))

      expect(response.status).toBe(200)
      expect(seen.map((s) => s.body)).toEqual(['a,b é', 'a,b é'])
    })

    it('sends a consumed Request whose body init replaces, and retries it', async () => {
      script.unauthorized = 1
      const request = new Request(url(), { method: 'POST', body: 'consumed' })
      await request.text()

      const response = await wrapper()(request, { body: 'replacement' })

      expect(response.status).toBe(200)
      expect(seen.map((s) => s.body)).toEqual(['replacement', 'replacement'])
    })

    it('retries the Request body when init.body is null', async () => {
      script.unauthorized = 1

      await wrapper()(new Request(url(), { method: 'POST', body: 'original' }), { body: null })

      expect(seen.map((s) => s.body)).toEqual(['original', 'original'])
    })

    it('returns the 401 of a stream init.body after the refresh, without sending it again', async () => {
      script.unauthorized = 1

      const response = await wrapper()(url(), {
        method: 'POST',
        body: stream('once'),
        duplex: 'half'
      } as RequestInit)

      expect(response.status).toBe(401)
      await expect(response.json()).resolves.toEqual({ error: { code: 'auth.token_invalid' } })
      expect(refreshes).toBe(1)
      expect(seen.map((s) => s.body)).toEqual(['once'])
    })

    it('ends the session when the refresh of a stream request is refused', async () => {
      script = { unauthorized: 1, refreshStatus: 401, hang: false }
      const onSessionExpired = jest.fn()

      const response = await wrapper({ onSessionExpired })(url(), {
        method: 'POST',
        body: stream('once'),
        duplex: 'half'
      } as RequestInit)

      expect(response.status).toBe(401)
      expect(onSessionExpired).toHaveBeenCalledTimes(1)
    })

    // A stream from an imported implementation still arrives where the global is not defined.
    it('does not send a stream again without the ReadableStream global', async () => {
      script.unauthorized = 1
      const body = new Blob(['once']).stream() as ReadableStream<Uint8Array>
      const original = Object.getOwnPropertyDescriptor(globalThis, 'ReadableStream')
      const authFetch = wrapper()
      Reflect.deleteProperty(globalThis, 'ReadableStream')

      try {
        const response = await authFetch(url(), {
          method: 'POST',
          body,
          duplex: 'half'
        } as RequestInit)

        expect(response.status).toBe(401)
        expect(seen.map((s) => s.body)).toEqual(['once'])
      } finally {
        Object.defineProperty(globalThis, 'ReadableStream', original as PropertyDescriptor)
      }
    })
  })

  describe('the default JSON content type', () => {
    it.each<[string, RequestInit]>([
      ['a string body', { method: 'POST', body: '{}' }],
      ['an empty string body', { method: 'POST', body: '' }],
      ['no body', {}],
      ['a null body', { method: 'POST', body: null }]
    ])('applies to %s', async (_name, init) => {
      await wrapper()(url(), init)

      expect(contentTypes()).toEqual(['application/json'])
    })

    it.each<[string, () => BodyInit, RegExp | undefined]>([
      ['FormData', form, /^multipart\/form-data; boundary=/],
      ['URLSearchParams', () => new URLSearchParams({ a: 'b' }), /^application\/x-www-form-/],
      ['a typed Blob', () => new Blob(['x'], { type: 'text/csv' }), /^text\/csv$/],
      ['an untyped Blob', () => new Blob(['x']), undefined],
      ['bytes', () => new Uint8Array([1, 2]), undefined],
      ['a stream', () => stream('x'), undefined]
    ])('leaves the content type of %s to the platform', async (_name, body, expected) => {
      await wrapper()(url(), { method: 'POST', body: body(), duplex: 'half' } as RequestInit)

      if (expected === undefined) expect(contentTypes()).toEqual([undefined])
      else expect(contentTypes()[0]).toMatch(expected)
    })

    it('is not added to a Request that carries a body of no declared type', async () => {
      await wrapper()(new Request(url(), { method: 'POST', body: new Uint8Array([1]) }))

      expect(contentTypes()).toEqual([undefined])
    })

    // A POST or DELETE may carry a body, so only `Request.body` being `null` says this one has none.
    it.each(['GET', 'POST', 'DELETE'])(
      'is added to a %s Request that carries no body',
      async (method) => {
        await wrapper()(new Request(url(), { method }))

        expect(contentTypes()).toEqual(['application/json'])
      }
    )

    // Firefox ships `Request.body` only in preview, so the property reads `undefined` there.
    it.each([
      ['GET', 'application/json'],
      ['HEAD', 'application/json'],
      ['POST', undefined]
    ])('without Request.body, labels a bodiless %s as %s', async (method, expected) => {
      jest.spyOn(Request.prototype, 'body', 'get').mockReturnValue(undefined as never)

      await wrapper()(new Request(url(), { method }))

      expect(contentTypes()).toEqual([expected])
    })

    it('keeps a content type the caller configured, whatever the body', async () => {
      await wrapper({ defaultHeaders: { 'content-type': 'text/plain' } })(url(), {
        method: 'POST',
        body: new Uint8Array([1])
      })

      expect(contentTypes()).toEqual(['text/plain'])
    })
  })

  // A DOM emulation or a mobile runtime can offer `fetch` without these globals.
  describe('a runtime without an optional global', () => {
    it.each(['Request', 'ReadableStream'] as const)('sends without %s', async (name) => {
      const sent = jest.spyOn(globalThis, 'fetch').mockResolvedValue({ status: 200 } as Response)
      const authFetch = wrapper()
      const original = Object.getOwnPropertyDescriptor(globalThis, name) as PropertyDescriptor
      // Deleted rather than set to undefined, so that a bare reference to the name throws.
      Reflect.deleteProperty(globalThis, name)

      try {
        const response = await authFetch(url(), { method: 'POST', body: '{}' })

        expect(response.status).toBe(200)
      } finally {
        Object.defineProperty(globalThis, name, original)
      }
      expect(sent).toHaveBeenCalledTimes(1)
    })
  })

  describe('the signal of a Request', () => {
    const outcome = (response: Promise<Response>): Promise<string> =>
      response.then(
        (r) => `answered ${r.status}`,
        (error: Error) => `rejected ${error.name}`
      )
    const later = (run: () => void): void => {
      setTimeout(() => {
        collectGarbage()
        setTimeout(run, 20)
      }, 20)
    }
    // Built here so that nothing but the wrapper holds the Request.
    const start = (config: AuthFetchConfig): [AbortController, Promise<string>] => {
      const controller = new AbortController()
      const request = new Request(url(), { signal: controller.signal })
      return [controller, outcome(wrapper(config)(request))]
    }

    it.each([30_000, 0])(
      'aborts the request, with a timeout of %d',
      async (timeout) => {
        script.hang = true
        const [controller, result] = start({ timeout })
        script.onRequest = () => later(() => controller.abort())

        await expect(result).resolves.toBe('rejected AbortError')
      },
      5_000
    )

    it.each([30_000, 0])(
      'aborts the retry, with a timeout of %d',
      async (timeout) => {
        script = { unauthorized: 1, refreshStatus: 200, hang: true }
        const [controller, result] = start({ timeout })
        script.onRequest = () => {
          if (seen.length === 2) later(() => controller.abort())
        }

        await expect(result).resolves.toBe('rejected AbortError')
      },
      5_000
    )

    it('does not send the retry when aborted during the refresh', async () => {
      script.unauthorized = 1
      const [controller, result] = start({})
      // The refresh is answered only once the caller has aborted, after a collection.
      script.onRefresh = (answer) =>
        later(() => {
          controller.abort()
          answer()
        })

      await expect(result).resolves.toBe('rejected AbortError')
      expect(seen).toHaveLength(1)
    }, 5_000)

    it('gives way to init.signal, and is removed by a null one', async () => {
      const aborted = AbortSignal.abort()
      const request = (): Request => new Request(url(), { signal: aborted })
      const live = new AbortController().signal

      await expect(outcome(wrapper()(request(), { signal: live }))).resolves.toBe('answered 200')
      await expect(outcome(wrapper()(request(), { signal: null }))).resolves.toBe('answered 200')
      await expect(outcome(wrapper()(request()))).resolves.toBe('rejected AbortError')
    })
  })
})
