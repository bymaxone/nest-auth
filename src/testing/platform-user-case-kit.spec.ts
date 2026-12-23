/**
 * @fileoverview The error-code reader of the platform user kit, over everything a `create` might throw.
 *
 * @layer Testing
 */

import { AUTH_ERROR_CODES } from '../server/errors/auth-error-codes'
import { AuthException } from '../server/errors/auth-exception'
import { codeOf } from './platform-user-case-kit'

describe('the error code the platform user kit reads from a refusal', () => {
  it('reads the code of an AuthException', () => {
    expect(codeOf(new AuthException(AUTH_ERROR_CODES.EMAIL_ALREADY_EXISTS))).toBe(
      'auth.email_already_exists'
    )
  })

  // Scenario: a value that is no AuthException, or one whose body does not carry a code. Expected: undefined, never a throw.
  it.each([
    ['a string', 'taken'],
    ['null', null],
    ['an Error', new Error('taken')],
    ['a getResponse that is no function', { getResponse: 1 }],
    ['a body that is a string', { getResponse: () => 'taken' }],
    ['a body without error', { getResponse: () => ({}) }],
    ['an error that is a string', { getResponse: () => ({ error: 'taken' }) }],
    ['a code that is a number', { getResponse: () => ({ error: { code: 1 } }) }]
  ])('answers undefined for %s', (_name, thrown) => {
    expect(codeOf(thrown)).toBeUndefined()
  })
})
