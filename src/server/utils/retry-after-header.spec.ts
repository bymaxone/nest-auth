/**
 * @fileoverview The `Retry-After` header a route sets for a `429` its own service raised.
 *
 * @layer Test
 */

import type { Response } from 'express'

import { AUTH_ERROR_CODES } from '../errors/auth-error-codes'
import { AuthException } from '../errors/auth-exception'
import { setRetryAfterHeader } from './retry-after-header'

function responseSpy(): { res: Response; setHeader: jest.Mock } {
  const setHeader = jest.fn()
  return { res: { setHeader } as Partial<Response> as Response, setHeader }
}

describe('setRetryAfterHeader', () => {
  // Scenario: a 429 that names the seconds to wait. Expected: the header, rounded up.
  it('sets the header from the seconds a 429 names, rounded up', () => {
    const { res, setHeader } = responseSpy()

    setRetryAfterHeader(
      res,
      new AuthException(AUTH_ERROR_CODES.TOO_MANY_REQUESTS, { retryAfterSeconds: 4.2 })
    )

    expect(setHeader).toHaveBeenCalledWith('Retry-After', '5')
  })

  // Scenario: an exception that is not a 429 carries the same detail. Expected: no header; the
  // header means "wait", and that exception does not ask the caller to.
  it('leaves a refusal that is not a 429 alone, whatever its details say', () => {
    const { res, setHeader } = responseSpy()

    setRetryAfterHeader(
      res,
      new AuthException(AUTH_ERROR_CODES.EMAIL_ALREADY_EXISTS, { retryAfterSeconds: 5 })
    )

    expect(setHeader).not.toHaveBeenCalled()
  })

  // Scenario: a 429 with nothing usable to wait for, and errors that are not exceptions.
  it.each([
    ['no details', new AuthException(AUTH_ERROR_CODES.TOO_MANY_REQUESTS)],
    [
      'zero seconds',
      new AuthException(AUTH_ERROR_CODES.TOO_MANY_REQUESTS, { retryAfterSeconds: 0 })
    ],
    [
      'a non-number',
      new AuthException(AUTH_ERROR_CODES.TOO_MANY_REQUESTS, { retryAfterSeconds: '5' })
    ],
    [
      'infinity',
      new AuthException(AUTH_ERROR_CODES.TOO_MANY_REQUESTS, { retryAfterSeconds: Infinity })
    ],
    ['a plain error', new Error('boom')]
  ])('sets nothing for %s', (_label, error) => {
    const { res, setHeader } = responseSpy()

    setRetryAfterHeader(res, error)

    expect(setHeader).not.toHaveBeenCalled()
  })
})
