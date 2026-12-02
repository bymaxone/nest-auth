/**
 * The destination a bearer request is checked against is the destination it is sent to.
 *
 * A `URL` the caller passes can be changed while the wrapper awaits the token store, or the
 * rotation a retry waits for. `globalThis.fetch` is a jest mock, so what each send was given is
 * captured and compared with `baseUrl`.
 */

import { createBearerAuthFetch } from '../createBearerAuthFetch'
import { createMemoryTokenStore, type AuthTokens, type AuthTokenStore } from '../tokenStore'

type FetchSpy = jest.Mock<Promise<Response>, [RequestInfo | URL, RequestInit?]>

const BASE = 'https://api.example.com'
const PAIR: AuthTokens = { accessToken: 'access-1', refreshToken: 'refresh-1' }

let fetchSpy: FetchSpy
let sends: { host: string; token: boolean }[]

beforeEach(() => {
  fetchSpy = jest.fn()
  sends = []
  // The destination is read when `fetch` is called, as the network would, not afterwards.
  globalThis.fetch = (input, init) => {
    sends.push({
      host: new URL(input instanceof Request ? input.url : String(input)).host,
      token: new Headers(init?.headers).has('authorization')
    })
    return fetchSpy(input, init)
  }
})

afterEach(() => {
  jest.restoreAllMocks()
})

/** A JSON response. */
function json(status: number, body?: unknown): Response {
  return new Response(body === undefined ? null : JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' }
  })
}

/** A promise settled from outside. */
function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void } {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((done) => {
    resolve = done
  })
  return { promise, resolve }
}

/** Lets every promise already settled run its continuation. */
async function settle(): Promise<void> {
  for (let turn = 0; turn < 10; turn += 1) await Promise.resolve()
}

/** The hosts that received an `Authorization` header, in the order of the sends. */
function hostsWithToken(): string[] {
  return sends.filter((send) => send.token).map((send) => send.host)
}

describe('createBearerAuthFetch — a URL changed while the wrapper waits', () => {
  it('sends the token only to the destination it checked, when the store read is pending', async () => {
    /* The scope check reads the URL once; the send must not read it again after the await. */
    // Arrange
    const read = deferred<AuthTokens>()
    const store: AuthTokenStore = {
      get: () => read.promise,
      set: () => undefined,
      clear: () => undefined
    }
    fetchSpy.mockResolvedValue(json(200, {}))
    const authFetch = createBearerAuthFetch({ baseUrl: BASE, tokenStore: store, timeout: 0 })
    const url = new URL(`${BASE}/projects`)

    // Act
    const pending = authFetch(url)
    await settle()
    url.hostname = 'other.example.com'
    read.resolve(PAIR)
    await pending

    // Assert
    expect(hostsWithToken()).toEqual(['api.example.com'])
  })

  it('retries to the destination it checked, when the rotation is pending', async () => {
    /* The retry waits for a rotation; a change made meanwhile must not redirect the new token. */
    // Arrange
    const refreshed = deferred<Response>()
    fetchSpy
      .mockResolvedValueOnce(json(401, { error: { code: 'auth.token_invalid' } }))
      .mockReturnValueOnce(refreshed.promise)
      .mockResolvedValueOnce(json(200, {}))
    const authFetch = createBearerAuthFetch({
      baseUrl: BASE,
      tokenStore: createMemoryTokenStore(PAIR),
      timeout: 0
    })
    const url = new URL(`${BASE}/projects`)

    // Act
    const pending = authFetch(url)
    await settle()
    url.hostname = 'other.example.com'
    refreshed.resolve(
      json(200, { user: { id: 'u1' }, accessToken: 'access-2', refreshToken: 'refresh-2' })
    )
    await pending

    // Assert
    // Two entries: the first send, which the 401 answered, and the retry that carries the new token.
    expect(hostsWithToken()).toEqual(['api.example.com', 'api.example.com'])
  })

  it('leaves a Request input as it was given, since its destination cannot change', async () => {
    /* A `Request` has no setter for its url, so the object itself is still what was checked. */
    // Arrange
    fetchSpy.mockResolvedValue(json(200, {}))
    const authFetch = createBearerAuthFetch({
      baseUrl: BASE,
      tokenStore: createMemoryTokenStore(PAIR),
      timeout: 0
    })
    const request = new Request(`${BASE}/projects`)

    // Act
    await authFetch(request)

    // Assert
    expect(fetchSpy.mock.calls[0]?.[0]).toBe(request)
  })
})
