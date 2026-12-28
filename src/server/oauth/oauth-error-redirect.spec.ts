/**
 * The `error` query parameter an OAuth failure carries to the error redirect, and which code it carries.
 *
 * @layer Test
 */

import { AUTH_ERROR_CODES } from '../errors/auth-error-codes'
import { AuthException } from '../errors/auth-exception'
import { withErrorParam } from './oauth-error-redirect'

describe('withErrorParam', () => {
  it('carries the code without the auth. prefix', () => {
    const exception = new AuthException(AUTH_ERROR_CODES.OAUTH_FAILED)

    expect(withErrorParam('https://app.example.com/login', exception)).toBe(
      'https://app.example.com/login?error=oauth_failed'
    )
  })

  it('keeps the query a relative path already has, and its hash', () => {
    const exception = new AuthException(AUTH_ERROR_CODES.OAUTH_FAILED)

    expect(withErrorParam('/login?next=%2Fa#top', exception)).toBe(
      '/login?next=%2Fa&error=oauth_failed#top'
    )
  })

  it('keeps the query an absolute address already has', () => {
    const exception = new AuthException(AUTH_ERROR_CODES.OAUTH_FAILED)

    expect(withErrorParam('https://app.example.com/login?a=1', exception)).toBe(
      'https://app.example.com/login?a=1&error=oauth_failed'
    )
  })

  it('keeps a code with no dot as it is', () => {
    const exception = new AuthException('plain' as never)

    expect(withErrorParam('/login', exception)).toBe('/login?error=plain')
  })

  it('keeps the part after the first dot', () => {
    const exception = new AuthException('auth.oauth_origin_not_allowed' as never)

    expect(withErrorParam('/login', exception)).toBe('/login?error=oauth_origin_not_allowed')
  })

  it('falls back to oauth_failed when the exception answers a text', () => {
    const exception = new AuthException(AUTH_ERROR_CODES.OAUTH_FAILED)
    jest.spyOn(exception, 'getResponse').mockReturnValue('boom')

    expect(withErrorParam('/login', exception)).toBe('/login?error=oauth_failed')
  })

  // Scenario: the answer is a function that carries an error code as a property. Expected: oauth_failed. Why: only a
  // plain object is an envelope, and a code a callable carries is not one the library issued.
  it('falls back to oauth_failed when the answer is a function carrying a code', () => {
    const exception = new AuthException(AUTH_ERROR_CODES.OAUTH_FAILED)
    const callable = Object.assign(() => undefined, { error: { code: 'auth.smuggled' } })
    jest.spyOn(exception, 'getResponse').mockReturnValue(callable as never)

    expect(withErrorParam('/login', exception)).toBe('/login?error=oauth_failed')
  })

  it('falls back to oauth_failed when the exception answers nothing', () => {
    const exception = new AuthException(AUTH_ERROR_CODES.OAUTH_FAILED)
    jest.spyOn(exception, 'getResponse').mockReturnValue(null as never)

    expect(withErrorParam('/login', exception)).toBe('/login?error=oauth_failed')
  })

  it.each([[undefined], [''], [7]])('falls back to oauth_failed when the code is %p', (code) => {
    const exception = new AuthException(AUTH_ERROR_CODES.OAUTH_FAILED)
    jest.spyOn(exception, 'getResponse').mockReturnValue({ error: { code } })

    expect(withErrorParam('/login', exception)).toBe('/login?error=oauth_failed')
  })

  it('falls back to oauth_failed when the answer has no error at all', () => {
    const exception = new AuthException(AUTH_ERROR_CODES.OAUTH_FAILED)
    jest.spyOn(exception, 'getResponse').mockReturnValue({})

    expect(withErrorParam('/login', exception)).toBe('/login?error=oauth_failed')
  })

  it('treats an address that does not start with a slash as an absolute one', () => {
    const exception = new AuthException(AUTH_ERROR_CODES.OAUTH_FAILED)

    expect(() => withErrorParam('login', exception)).toThrow(
      expect.objectContaining({ code: 'ERR_INVALID_URL' })
    )
  })
})
