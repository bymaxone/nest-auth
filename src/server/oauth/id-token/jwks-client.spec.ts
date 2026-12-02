/**
 * @fileoverview The cached JWKS of one provider: one fetch shared by concurrent callers, the cache age, the refetch
 * on an unknown key id and its rate limit, and every way a fetch fails — status, size, time, shape — answering 503.
 *
 * @layer Test
 */

import { Logger } from '@nestjs/common'

import { JwksClient } from './jwks-client'
import { AUTH_ERROR_CODES } from '../../errors/auth-error-codes'
import { AuthException } from '../../errors/auth-exception'
import { createSigner, jwksResponse } from '../../__tests__/id-token-signer'

const URL = 'https://keys.example/jwks'
const signer = createSigner('k1')
const other = createSigner('k2')

/** A body streamed in the given chunks, with no declared length. */
function streamed(chunks: readonly Uint8Array[]): Response {
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(chunk)
      controller.close()
    }
  })
  return new Response(stream, { status: 200 })
}

/** The code of the exception `run` rejected with. */
async function codeOf(run: Promise<unknown>): Promise<string | undefined> {
  try {
    await run
  } catch (error: unknown) {
    if (error instanceof AuthException)
      return (error.getResponse() as { error: { code: string } }).error.code
    throw error
  }
  return undefined
}

/** The error the exception of `run` reports as its cause. */
async function causeOf(run: Promise<unknown>): Promise<unknown> {
  try {
    await run
  } catch (error: unknown) {
    if (error instanceof AuthException) return error.cause
    throw error
  }
  return undefined
}

describe('JwksClient', () => {
  let fetchSpy: jest.SpyInstance
  let errorLog: jest.SpyInstance

  beforeEach(() => {
    fetchSpy = jest.spyOn(global, 'fetch')
    errorLog = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined)
  })

  afterEach(() => {
    jest.restoreAllMocks()
  })

  // Scenario: the first lookup of a published key id. Expected: one fetch of the fixed URL, with no redirect
  // followed and a timeout signal, and the entry of that id.
  it('fetches the fixed URL once and finds the key', async () => {
    fetchSpy.mockResolvedValueOnce(jwksResponse([signer.jwk]))
    const client = new JwksClient('google', URL)
    await expect(client.findKey('k1')).resolves.toEqual(signer.jwk)
    expect(fetchSpy).toHaveBeenCalledTimes(1)
    const [url, init] = fetchSpy.mock.calls[0] as [string, RequestInit]
    expect(url).toBe(URL)
    expect(init.redirect).toBe('error')
    expect(init.signal).toBeInstanceOf(AbortSignal)
    expect(init.headers).toEqual({ accept: 'application/json' })
  })

  // Scenario: a second lookup of a cached id while the document is fresh. Expected: no second fetch.
  it('answers a cached key from the cache', async () => {
    fetchSpy.mockResolvedValueOnce(jwksResponse([signer.jwk]))
    const client = new JwksClient('google', URL)
    await client.findKey('k1')
    await expect(client.findKey('k1')).resolves.toEqual(signer.jwk)
    expect(fetchSpy).toHaveBeenCalledTimes(1)
  })

  // Scenario: concurrent lookups before the first fetch settles. Expected: one fetch shared by all of them.
  it('shares one fetch between concurrent lookups', async () => {
    fetchSpy.mockResolvedValueOnce(jwksResponse([signer.jwk, other.jwk]))
    const client = new JwksClient('google', URL)
    const answers = await Promise.all([client.findKey('k1'), client.findKey('k2')])
    expect(answers).toEqual([signer.jwk, other.jwk])
    expect(fetchSpy).toHaveBeenCalledTimes(1)
  })

  // Scenario: an id the document lacks, the last fetch older than the refetch interval. Expected: one refetch,
  // which finds the rotated key.
  it('refetches once for an unknown key id and finds a rotated key', async () => {
    fetchSpy
      .mockResolvedValueOnce(jwksResponse([signer.jwk]))
      .mockResolvedValueOnce(jwksResponse([signer.jwk, other.jwk]))
    const client = new JwksClient('google', URL, { refetchIntervalMs: 0 })
    await client.findKey('k1')
    await expect(client.findKey('k2')).resolves.toEqual(other.jwk)
    expect(fetchSpy).toHaveBeenCalledTimes(2)
  })

  // Scenario: an id the provider does not publish, even after the refetch. Expected: undefined after exactly one
  // refetch.
  it('answers no key for an id still unknown after one refetch', async () => {
    fetchSpy.mockImplementation(() => Promise.resolve(jwksResponse([signer.jwk])))
    const client = new JwksClient('google', URL, { refetchIntervalMs: 0 })
    await client.findKey('k1')
    await expect(client.findKey('missing')).resolves.toBeUndefined()
    expect(fetchSpy).toHaveBeenCalledTimes(2)
  })

  // Scenario: a stream of invented key ids within the refetch interval. Expected: no fetch beyond the first; each
  // answers no key from the fresh document.
  it('rate-limits the refetch of unknown key ids', async () => {
    let now = 1_000_000
    jest.spyOn(Date, 'now').mockImplementation(() => now)
    fetchSpy.mockImplementation(() => Promise.resolve(jwksResponse([signer.jwk])))
    const client = new JwksClient('google', URL, { refetchIntervalMs: 60_000 })
    await client.findKey('k1')
    for (const kid of ['a', 'b', 'c', 'd']) {
      await expect(client.findKey(kid)).resolves.toBeUndefined()
    }
    expect(fetchSpy).toHaveBeenCalledTimes(1)
    now += 59_999
    await expect(client.findKey('e')).resolves.toBeUndefined()
    expect(fetchSpy).toHaveBeenCalledTimes(1)
    now += 1
    await expect(client.findKey('f')).resolves.toBeUndefined()
    expect(fetchSpy).toHaveBeenCalledTimes(2)
  })

  // Scenario: a cached key once the document is older than its time to live. Expected: the document is fetched again
  // and the key read from the new one; just before that age it is still cached.
  it('fetches the document again once it is older than its time to live', async () => {
    let now = 2_000_000
    jest.spyOn(Date, 'now').mockImplementation(() => now)
    fetchSpy
      .mockResolvedValueOnce(jwksResponse([signer.jwk]))
      .mockResolvedValueOnce(jwksResponse([other.jwk]))
    const client = new JwksClient('google', URL, { ttlMs: 1_000, refetchIntervalMs: 0 })
    await client.findKey('k1')
    now += 999
    await expect(client.findKey('k1')).resolves.toEqual(signer.jwk)
    expect(fetchSpy).toHaveBeenCalledTimes(1)
    now += 1
    await expect(client.findKey('k1')).resolves.toBeUndefined()
    expect(fetchSpy).toHaveBeenCalledTimes(2)
  })

  // Scenario: a document that lists one key id twice. Expected: the first entry wins.
  it('keeps the first entry of a key id listed twice', async () => {
    fetchSpy.mockResolvedValueOnce(jwksResponse([signer.jwk, { ...other.jwk, kid: 'k1' }]))
    const client = new JwksClient('google', URL)
    await expect(client.findKey('k1')).resolves.toEqual(signer.jwk)
  })

  // Scenario: entries that are not objects or carry no usable key id. Expected: skipped, the valid entry kept.
  it('skips entries without a usable key id', async () => {
    fetchSpy.mockResolvedValueOnce(
      jwksResponse([null, 'text', { kty: 'RSA' }, { kid: '' }, { kid: 7 }, signer.jwk])
    )
    const client = new JwksClient('google', URL)
    await expect(client.findKey('k1')).resolves.toEqual(signer.jwk)
    await expect(client.findKey('')).resolves.toBeUndefined()
  })

  describe('a fetch that fails answers 503', () => {
    // Every case here: the lookup rejects with auth.service_unavailable and AUTH_OAUTH_JWKS_UNAVAILABLE is logged.
    async function expectUnavailable(client: JwksClient): Promise<void> {
      await expect(codeOf(client.findKey('k1'))).resolves.toBe(AUTH_ERROR_CODES.SERVICE_UNAVAILABLE)
      expect(errorLog).toHaveBeenCalled()
    }

    // Scenario: the network fails. Expected: 503.
    it('answers 503 when the request fails', async () => {
      fetchSpy.mockRejectedValueOnce(new TypeError('fetch failed'))
      await expectUnavailable(new JwksClient('google', URL))
    })

    // Scenario: the provider answers 500. Expected: 503.
    it('answers 503 on a status that is not ok', async () => {
      fetchSpy.mockResolvedValueOnce(new Response('down', { status: 500 }))
      await expectUnavailable(new JwksClient('google', URL))
    })

    // Scenario: the provider never answers. Expected: 503 once the timeout passes, not a hang.
    it('answers 503 when the fetch times out', async () => {
      fetchSpy.mockImplementationOnce(
        (_url: string, init: RequestInit) =>
          new Promise((_resolve, reject) => {
            init.signal?.addEventListener('abort', () => reject(new Error('aborted')))
          })
      )
      await expectUnavailable(new JwksClient('google', URL, { timeoutMs: 20 }))
    })

    // Scenario: a document that declares a small length and streams past the bound. Expected: 503. Why: the
    // bytes counted are the bound, never the length the answer claims.
    it('answers 503 for an oversized document that declares a small length', async () => {
      const chunk = new Uint8Array(40)
      const response = streamed([chunk, chunk, chunk])
      response.headers.set('content-length', '10')
      fetchSpy.mockResolvedValueOnce(response)
      await expectUnavailable(new JwksClient('google', URL, { maxBytes: 100 }))
    })

    // Scenario: a document with no declared length that streams past the bound. Expected: 503 once the bound is
    // crossed, the stream cancelled.
    it('answers 503 for an oversized document streamed without a length', async () => {
      const chunk = new Uint8Array(40)
      fetchSpy.mockResolvedValueOnce(streamed([chunk, chunk, chunk]))
      await expectUnavailable(new JwksClient('google', URL, { maxBytes: 100 }))
    })

    // Scenario: a document of exactly the bound. Expected: read; the bound is inclusive.
    it('reads a document of exactly the bound', async () => {
      const body = new TextEncoder().encode(JSON.stringify({ keys: [signer.jwk] }))
      fetchSpy.mockResolvedValueOnce(streamed([body]))
      const client = new JwksClient('google', URL, { maxBytes: body.byteLength })
      await expect(client.findKey('k1')).resolves.toEqual(signer.jwk)
    })

    // Scenario: a response with no body. Expected: 503.
    it('answers 503 for an empty response', async () => {
      fetchSpy.mockResolvedValueOnce(new Response(null, { status: 200 }))
      await expectUnavailable(new JwksClient('google', URL))
    })

    // Scenario: bodies that are not JSON, not an object, or lack a key list. Expected: 503 each.
    it.each([['not json'], ['null'], ['[]'], ['{"keys":{}}']])(
      'answers 503 for the document %p',
      async (text) => {
        fetchSpy.mockResolvedValueOnce(new Response(text, { status: 200 }))
        await expectUnavailable(new JwksClient('google', URL))
      }
    )

    // Scenario: a document listing more keys than the bound. Expected: 503; at the bound it is read.
    it('answers 503 for a document listing more keys than the bound', async () => {
      fetchSpy.mockResolvedValueOnce(jwksResponse([signer.jwk, other.jwk, { kid: 'k3' }]))
      await expectUnavailable(new JwksClient('google', URL, { maxKeys: 2 }))
      fetchSpy.mockResolvedValueOnce(jwksResponse([signer.jwk, other.jwk]))
      const atBound = new JwksClient('google', URL, { maxKeys: 2 })
      await expect(atBound.findKey('k2')).resolves.toEqual(other.jwk)
    })

    // Scenario: a lookup right after a failed fetch, within the refetch interval. Expected: 503 without another
    // fetch; once the interval passes, a fetch is tried again.
    it('does not refetch within the interval after a failure', async () => {
      let now = 3_000_000
      jest.spyOn(Date, 'now').mockImplementation(() => now)
      fetchSpy.mockRejectedValueOnce(new TypeError('fetch failed'))
      const client = new JwksClient('google', URL, { refetchIntervalMs: 1_000 })
      await expectUnavailable(client)
      await expect(codeOf(client.findKey('k1'))).resolves.toBe(AUTH_ERROR_CODES.SERVICE_UNAVAILABLE)
      expect(fetchSpy).toHaveBeenCalledTimes(1)
      now += 1_000
      fetchSpy.mockResolvedValueOnce(jwksResponse([signer.jwk]))
      await expect(client.findKey('k1')).resolves.toEqual(signer.jwk)
      expect(fetchSpy).toHaveBeenCalledTimes(2)
    })

    // Scenario: a cached document goes stale and its refetch fails. Expected: 503; stale keys are not used.
    it('does not answer from a stale document when the refetch fails', async () => {
      let now = 4_000_000
      jest.spyOn(Date, 'now').mockImplementation(() => now)
      fetchSpy
        .mockResolvedValueOnce(jwksResponse([signer.jwk]))
        .mockRejectedValueOnce(new TypeError('fetch failed'))
      const client = new JwksClient('google', URL, { ttlMs: 10, refetchIntervalMs: 0 })
      await client.findKey('k1')
      now += 10
      await expectUnavailable(client)
    })
  })

  describe('the reason a fetch failed', () => {
    const keySetBody = new TextEncoder().encode(JSON.stringify({ keys: [signer.jwk] }))

    // Scenario: each way the document is refused, with a body that would otherwise be a usable key set wherever
    // the refusal is not about the body. Expected: 503 whose cause names the reason. Why: a refusal that fell
    // through to the parser would also answer 503, so the cause is what shows which check refused it.
    it.each([
      [
        'a status that is not ok',
        () => jwksResponse([signer.jwk], { status: 500 }),
        {},
        'jwks: status 500'
      ],
      [
        'a response with no body',
        () => new Response(null, { status: 200 }),
        {},
        'jwks: empty response'
      ],
      [
        'a body that is an array',
        () => new Response('[]', { status: 200 }),
        {},
        'jwks: not a key set'
      ],
      [
        'a body that lists no key set',
        () => new Response('{"keys":{}}', { status: 200 }),
        {},
        'jwks: not a key set'
      ],
      [
        'more keys than the bound',
        () => jwksResponse([signer.jwk, other.jwk]),
        { maxKeys: 1 },
        'jwks: too many keys'
      ],
      [
        'more bytes than the bound',
        () => streamed([keySetBody.slice(0, 40), keySetBody.slice(40)]),
        { maxBytes: keySetBody.byteLength - 1 },
        'jwks: response too large'
      ]
    ])('names %s', async (_name, response, limits, message) => {
      fetchSpy.mockResolvedValueOnce(response())
      const client = new JwksClient('google', URL, limits)
      await expect(causeOf(client.findKey('k1'))).resolves.toEqual(new Error(message))
    })

    // Scenario: the provider never answers and ignores the abort signal. Expected: the deadline of the fetch
    // ends it, with its own message as the cause of the 503.
    it('names the deadline when the fetch never settles', async () => {
      fetchSpy.mockImplementationOnce(() => new Promise(() => undefined))
      const client = new JwksClient('google', URL, { timeoutMs: 20 })
      await expect(causeOf(client.findKey('k1'))).resolves.toEqual(new Error('jwks: timed out'))
    })

    // Scenario: a document that streams past the bound. Expected: the rest of the stream is not read: the
    // reader is cancelled, which the source of the stream sees.
    it('cancels the stream once it is past the bound', async () => {
      const cancel = jest.fn()
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(keySetBody)
        },
        cancel
      })
      fetchSpy.mockResolvedValueOnce(new Response(stream, { status: 200 }))
      const client = new JwksClient('google', URL, { maxBytes: keySetBody.byteLength - 1 })
      await expect(codeOf(client.findKey('k1'))).resolves.toBe(AUTH_ERROR_CODES.SERVICE_UNAVAILABLE)
      expect(cancel).toHaveBeenCalledTimes(1)
    })

    // Scenario: any fetch that fails. Expected: one error event of the logger named for the client, carrying the
    // provider and a description of the failure, and the event's own name.
    it('logs the provider and the failure under the name of the client', async () => {
      fetchSpy.mockRejectedValueOnce(new TypeError('fetch failed'))
      await codeOf(new JwksClient('apple', URL).findKey('k1'))
      expect(errorLog).toHaveBeenCalledTimes(1)
      expect(errorLog).toHaveBeenCalledWith(
        expect.objectContaining({
          event: 'AUTH_OAUTH_JWKS_UNAVAILABLE',
          via: 'apple',
          detail: expect.any(String)
        })
      )
      expect((errorLog.mock.instances[0] as { context?: string }).context).toBe('JwksClient')
    })
  })

  describe('a document whose shape comes from a planted prototype', () => {
    /** Plants `value` under `name` on `prototype` while `run` runs, and removes it after. */
    async function planted(
      prototype: object,
      name: string,
      value: unknown,
      run: () => Promise<void>
    ): Promise<void> {
      Object.defineProperty(prototype, name, { value, configurable: true })
      try {
        await run()
      } finally {
        delete (prototype as Record<string, unknown>)[name]
      }
    }

    // Scenario: the document is a number and `Number.prototype` carries a `keys` list. Expected: still refused,
    // because a document that is not an object is not read for its keys at all.
    it('does not read the keys of a document that is not an object', async () => {
      await planted(Number.prototype, 'keys', [], async () => {
        fetchSpy.mockResolvedValueOnce(new Response('5', { status: 200 }))
        const client = new JwksClient('google', URL)
        await expect(codeOf(client.findKey('k1'))).resolves.toBe(
          AUTH_ERROR_CODES.SERVICE_UNAVAILABLE
        )
      })
    })

    // Scenario: an entry that is a string and `String.prototype` carries a `kid`. Expected: the entry is skipped,
    // because an entry that is not an object is not read for its key id at all.
    it('does not read the key id of an entry that is not an object', async () => {
      await planted(String.prototype, 'kid', 'planted', async () => {
        fetchSpy.mockResolvedValueOnce(jwksResponse(['text', signer.jwk]))
        const client = new JwksClient('google', URL)
        await expect(client.findKey('planted')).resolves.toBeUndefined()
      })
    })
  })
})
