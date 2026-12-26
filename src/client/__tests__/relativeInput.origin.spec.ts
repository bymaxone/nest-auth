/**
 * A relative request input always stays on the host of `baseUrl`, in the cookie client and in the
 * bearer client: a string that would move the host (`@other.test/x` after `https://api.example.com`
 * reads as userinfo and a host) is refused before anything is sent.
 */

import { createAuthFetch } from '../createAuthFetch'
import { createBearerAuthFetch } from '../createBearerAuthFetch'
import { createMemoryTokenStore } from '../tokenStore'

const PAIR = { accessToken: 'access-1', refreshToken: 'refresh-1' }

const API = 'https://api.example.com'

type Fetch = jest.Mock<Promise<Response>, [RequestInfo | URL, RequestInit?]>

let fetchSpy: Fetch
const original = globalThis.fetch

beforeEach(() => {
  fetchSpy = jest.fn<Promise<Response>, [RequestInfo | URL, RequestInit?]>(() =>
    Promise.resolve(new Response('{}', { status: 200 }))
  )
  globalThis.fetch = fetchSpy
})

afterEach(() => {
  globalThis.fetch = original
})

/** The bearer client takes an absolute https base only; the cookie client takes any of them. */
const REFUSED_ON_ANY_BASE: ReadonlyArray<readonly [string, string]> = [
  [API, '@other.test/x'],
  [API, ':80@other.test/x'],
  [API, '.other.test/x'],
  ['https://api.example.com:8443', '0/x'],
  [API, 'x']
]
const REFUSED_ON_A_COOKIE_BASE: ReadonlyArray<readonly [string, string]> = [
  ['/', '/other.test/x'],
  ['', '//other.test/x'],
  // Only http(s):// is absolute, so this joins to ftp://_placeholder/x; the base resolves to http://_placeholder: only the protocol differs.
  ['', 'ftp://_placeholder/x'],
  ['capacitor://localhost', '.other.test/x'],
  ['capacitor://localhost', '@other.test/x'],
  /* With an empty base the input resolves against the document, so a scheme in it is checked against both an http: and an https: document. */
  ['', 'http:evil.test'],
  ['', 'http:/evil.test'],
  ['', 'HTTP:evil.test'],
  ['', 'ht\ttp:evil.test'],
  ['', 'https:evil.test'],
  ['', 'https:/evil.test'],
  ['', 'HTTPS:evil.test'],
  ['', 'ht\ttps:evil.test'],
  ['', 'data:,x'],
  ['', ' https://other.test/x']
]

async function refusal(promise: Promise<unknown>): Promise<Error> {
  try {
    await promise
  } catch (error) {
    return error as Error
  }
  throw new Error('the request was not refused')
}

describe('a relative input stays on the host of baseUrl — cookie client', () => {
  it.each([...REFUSED_ON_ANY_BASE, ...REFUSED_ON_A_COOKIE_BASE])(
    'refuses %s + %s without sending anything',
    async (baseUrl, input) => {
      /* The joined URL leaves the base host: a rejected promise, no fetch, and the input is not echoed. */
      // Arrange
      const authFetch = createAuthFetch({ baseUrl })

      // Act
      const call = authFetch(input)
      const error = await refusal(call)

      // Assert
      expect(error).toBeInstanceOf(TypeError)
      expect(error.message).toBe('A relative request input must stay on the host of baseUrl.')
      expect(fetchSpy).not.toHaveBeenCalled()
    }
  )

  it.each([
    [API, '/x', 'https://api.example.com/x'],
    [API, '?a=1', 'https://api.example.com?a=1'],
    ['https://api.example.com/auth', '/x', 'https://api.example.com/auth/x'],
    ['https://api.example.com/auth', '@other.test/x', 'https://api.example.com/auth@other.test/x'],
    ['/api', '/x', '/api/x'],
    [API, '//other.test/x', 'https://api.example.com//other.test/x'],
    ['capacitor://localhost', '/x', 'capacitor://localhost/x'],
    ['', '/x', '/x'],
    ['', '?q', '?q'],
    ['', '#h', '#h'],
    ['', '', ''],
    ['/', '?q', '/?q'],
    ['/', '#h', '/#h'],
    ['/', '', '/'],
    ['/api', '/x', '/api/x'],
    ['/api', '?q', '/api?q'],
    ['/api', '#h', '/api#h'],
    ['/api', '', '/api'],
    [API, '#h', 'https://api.example.com#h'],
    [API, '', 'https://api.example.com']
  ])('sends %s + %s as %s', async (baseUrl, input, sent) => {
    /* A join that stays on the host of the base is sent as the concatenation. */
    // Arrange
    const authFetch = createAuthFetch({ baseUrl })

    // Act
    await authFetch(input)

    // Assert
    expect(fetchSpy).toHaveBeenCalledTimes(1)
    expect(fetchSpy.mock.calls[0]?.[0]).toBe(sent)
  })
})

describe('a relative input stays on the host of baseUrl — bearer client', () => {
  it.each(REFUSED_ON_ANY_BASE)(
    'refuses %s + %s without sending anything',
    async (baseUrl, input) => {
      /* The joined URL leaves the base host: a rejected promise, no fetch, and the input is not echoed. */
      // Arrange
      const authFetch = createBearerAuthFetch({
        baseUrl,
        tokenStore: createMemoryTokenStore(PAIR)
      })

      // Act
      const call = authFetch(input)
      const error = await refusal(call)

      // Assert
      expect(error).toBeInstanceOf(TypeError)
      expect(error.message).toBe('A relative request input must stay on the host of baseUrl.')
      expect(fetchSpy).not.toHaveBeenCalled()
    }
  )

  it('sends a path on the base with the token', async () => {
    /* A path on the base host carries the access token. */
    // Arrange
    const authFetch = createBearerAuthFetch({
      baseUrl: API,
      tokenStore: createMemoryTokenStore(PAIR)
    })

    // Act
    await authFetch('/x')

    // Assert
    expect(fetchSpy).toHaveBeenCalledTimes(1)
    expect(fetchSpy.mock.calls[0]?.[0]).toBe('https://api.example.com/x')
    expect(new Headers(fetchSpy.mock.calls[0]?.[1]?.headers).get('authorization')).toBe(
      'Bearer access-1'
    )
  })

  it('sends the platform ticket route without the token, whatever the letter case', async () => {
    /* The skip match ignores letter case, so a relative platform route carries no Authorization header. */
    // Arrange
    const authFetch = createBearerAuthFetch({
      baseUrl: API,
      tokenStore: createMemoryTokenStore(PAIR)
    })

    // Act
    await authFetch('/auth/Platform/ws-ticket')

    // Assert
    expect(fetchSpy).toHaveBeenCalledTimes(1)
    expect(fetchSpy.mock.calls[0]?.[0]).toBe('https://api.example.com/auth/Platform/ws-ticket')
    expect(new Headers(fetchSpy.mock.calls[0]?.[1]?.headers).get('authorization')).toBeNull()
  })
})
