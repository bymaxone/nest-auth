/**
 * A relative request input always stays on the origin of `baseUrl`, in the cookie client and in the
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

/** Every refusal below holds for the cookie client; the bearer client takes an absolute https base only. */
const REFUSED_ON_ANY_BASE: ReadonlyArray<readonly [string, string]> = [
  [API, '@other.test/x'],
  [API, ':80@other.test/x'],
  [API, '.other.test/x'],
  ['https://api.example.com:8443', '0/x'],
  [API, 'x']
]
const REFUSED_ON_A_RELATIVE_BASE: ReadonlyArray<readonly [string, string]> = [
  ['/', '/other.test/x'],
  ['', '//other.test/x']
]

async function refusal(promise: Promise<unknown>): Promise<Error> {
  try {
    await promise
  } catch (error) {
    return error as Error
  }
  throw new Error('the request was not refused')
}

describe('a relative input stays on the origin of baseUrl — cookie client', () => {
  it.each([...REFUSED_ON_ANY_BASE, ...REFUSED_ON_A_RELATIVE_BASE])(
    'refuses %s + %s without sending anything',
    async (baseUrl, input) => {
      /* The joined URL leaves the base origin: a rejected promise, no fetch, and the input is not echoed. */
      // Arrange
      const authFetch = createAuthFetch({ baseUrl })

      // Act
      const call = authFetch(input)
      const error = await refusal(call)

      // Assert
      expect(error).toBeInstanceOf(TypeError)
      expect(error.message).not.toContain('other.test')
      expect(fetchSpy).not.toHaveBeenCalled()
    }
  )

  it.each([
    [API, '/x', 'https://api.example.com/x'],
    [API, '?a=1', 'https://api.example.com?a=1'],
    ['https://api.example.com/auth', '/x', 'https://api.example.com/auth/x'],
    ['https://api.example.com/auth', '@other.test/x', 'https://api.example.com/auth@other.test/x'],
    ['/api', '/x', '/api/x']
  ])('sends %s + %s as %s', async (baseUrl, input, sent) => {
    /* A join that stays on the origin is sent exactly as before. */
    // Arrange
    const authFetch = createAuthFetch({ baseUrl })

    // Act
    await authFetch(input)

    // Assert
    expect(fetchSpy).toHaveBeenCalledTimes(1)
    expect(fetchSpy.mock.calls[0]?.[0]).toBe(sent)
  })
})

describe('a relative input stays on the origin of baseUrl — bearer client', () => {
  it.each(REFUSED_ON_ANY_BASE)(
    'refuses %s + %s without sending anything',
    async (baseUrl, input) => {
      /* The joined URL leaves the base origin: a rejected promise, no fetch, and the input is not echoed. */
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
      expect(error.message).not.toContain('other.test')
      expect(fetchSpy).not.toHaveBeenCalled()
    }
  )

  it('sends a path on the base with the token, as before', async () => {
    /* The ordinary case is untouched. */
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
  })
})
