/**
 * @fileoverview Validation of what a platform administrator read takes.
 *
 * @layer Test
 */

import { AUTH_ERROR_CODES, AuthException } from '@bymax-one/nest-auth'

import { readPlatformPage } from './platform-admin-input'

function codeOf(call: () => unknown): unknown {
  try {
    call()
  } catch (error) {
    return error instanceof AuthException
      ? (error.getResponse() as { error: { code: string } }).error.code
      : error
  }
  return undefined
}

describe('readPlatformPage statuses', () => {
  // Scenario: a list whose last entry is a hole, which `map` skips. Expected: it is refused.
  it('refuses a list with a hole', () => {
    const statuses: string[] = new Array(2)
    statuses[0] = 'active'
    expect(codeOf(() => readPlatformPage({ statuses }))).toBe(AUTH_ERROR_CODES.VALIDATION)
  })

  // Scenario: a plain list. Expected: it reaches the port as written.
  it('passes a list on', () => {
    expect(readPlatformPage({ statuses: ['active'] })).toEqual({ statuses: ['active'], limit: 25 })
  })
})
