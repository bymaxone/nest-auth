/**
 * @fileoverview The platform's shared second-factor rules: the claim shape and the verified
 * session (`assertPlatformSecondFactor`), the enrolment rule (`assertPlatformMfaPolicy`) and the
 * flag the answers carry (`isMfaEnrollmentRequired`).
 *
 * @layer Test
 */

import { AUTH_ERROR_CODES } from '../errors/auth-error-codes'
import { AuthException } from '../errors/auth-exception'
import {
  assertPlatformMfaPolicy,
  assertPlatformSecondFactor,
  isMfaEnrollmentRequired
} from './platform-mfa-policy'

/** The error code a call throws, or `undefined` when it returns. */
function codeOf(call: () => void): string | undefined {
  try {
    call()
  } catch (error) {
    return ((error as AuthException).getResponse() as { error: { code: string } }).error.code
  }
  return undefined
}

describe('assertPlatformSecondFactor', () => {
  // Scenario: every shape of the two claims. Expected: only a non-boolean flag and an enrolled,
  // unverified session are refused, each with its own code.
  it.each([
    [{ mfaEnabled: false, mfaVerified: false }, undefined],
    [{ mfaEnabled: false }, undefined],
    [{ mfaEnabled: true, mfaVerified: true }, undefined],
    [{ mfaEnabled: true, mfaVerified: false }, AUTH_ERROR_CODES.MFA_REQUIRED],
    [{ mfaEnabled: true }, AUTH_ERROR_CODES.MFA_REQUIRED],
    [{ mfaEnabled: true, mfaVerified: 'true' }, AUTH_ERROR_CODES.MFA_REQUIRED],
    [{ mfaEnabled: 'true', mfaVerified: true }, AUTH_ERROR_CODES.TOKEN_INVALID],
    [{ mfaEnabled: undefined }, AUTH_ERROR_CODES.TOKEN_INVALID],
    [{ mfaEnabled: 1, mfaVerified: true }, AUTH_ERROR_CODES.TOKEN_INVALID]
  ])('judges %j', (claims, expected) => {
    expect(codeOf(() => assertPlatformSecondFactor(claims))).toBe(expected)
  })

  // Scenario: the refusal is an AuthException. Expected: callers' instanceof checks hold.
  it('throws an AuthException', () => {
    expect(() => assertPlatformSecondFactor({ mfaEnabled: 'x' })).toThrow(AuthException)
  })
})

describe('assertPlatformMfaPolicy', () => {
  // Scenario: the whole table of policy x enrolled x route. Expected: refused only when the policy
  // is required, the administrator has not enrolled and the route is not an enrolment route.
  it.each([
    ['optional', false, false, undefined],
    ['optional', false, true, undefined],
    ['optional', true, false, undefined],
    ['required', true, false, undefined],
    ['required', true, true, undefined],
    ['required', false, true, undefined],
    ['required', false, false, AUTH_ERROR_CODES.MFA_ENROLLMENT_REQUIRED]
  ] as const)('policy %s, enrolled %s, enrolment route %s', (policy, enrolled, route, expected) => {
    expect(codeOf(() => assertPlatformMfaPolicy(policy, enrolled, route))).toBe(expected)
  })
})

describe('isMfaEnrollmentRequired', () => {
  // Scenario: the four combinations. Expected: true only for required and not enrolled.
  it.each([
    ['required', false, true],
    ['required', true, false],
    ['optional', false, false],
    ['optional', true, false]
  ] as const)('policy %s, enrolled %s', (policy, enrolled, expected) => {
    expect(isMfaEnrollmentRequired(policy, enrolled)).toBe(expected)
  })
})
