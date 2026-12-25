/**
 * @fileoverview The platform's second-factor rules, in one place, so the guard, the token verifier
 * and the WebSocket ticket read the same answer.
 *
 * Two rules, applied in this order after the account has passed its status check:
 * an administrator who enrolled must have verified this session (`mfa_required`), and under
 * `platform.mfa: 'required'` one who never enrolled may only reach the enrolment routes
 * (`mfa_enrollment_required`). The policy is read from the options on every call and travels in
 * no token, so a change of the option takes effect on the next request. Whether the administrator
 * enrolled is the caller's `mfaEnabled` claim, which a change of the account reaches with the next
 * token: a refresh restamps it.
 *
 * @layer Utility
 */

import type { ResolvedPlatformOptions } from '../config/platform-delivery'
import { AUTH_ERROR_CODES } from '../errors/auth-error-codes'
import { AuthException } from '../errors/auth-exception'

/** The resolved `platform.mfa`. */
type PlatformPolicy = ResolvedPlatformOptions['mfa']

/**
 * Requires the second-factor claims of a platform token to be well formed and, for an
 * administrator who has enrolled, requires the session to have verified.
 *
 * @param claims - The `mfaEnabled` and `mfaVerified` claims as the token carries them.
 * @throws {AuthException} `TOKEN_INVALID` when `mfaEnabled` is not a boolean; `MFA_REQUIRED` when
 * the administrator enrolled and this session has not verified.
 */
export function assertPlatformSecondFactor(claims: {
  readonly mfaEnabled: unknown
  readonly mfaVerified?: unknown
}): void {
  if (typeof claims.mfaEnabled !== 'boolean') {
    throw new AuthException(AUTH_ERROR_CODES.TOKEN_INVALID)
  }
  if (claims.mfaEnabled && claims.mfaVerified !== true) {
    throw new AuthException(AUTH_ERROR_CODES.MFA_REQUIRED)
  }
}

/**
 * Refuses an administrator who has not enrolled while the policy requires MFA, unless the route
 * is one that enrols.
 *
 * @param policy - The resolved `platform.mfa`.
 * @param mfaEnabled - Whether the administrator has MFA enabled, as the caller read it.
 * @param allowEnrollment - Whether the route is one an unenrolled administrator may reach.
 * @throws {AuthException} `MFA_ENROLLMENT_REQUIRED`.
 */
export function assertPlatformMfaPolicy(
  policy: PlatformPolicy,
  mfaEnabled: boolean,
  allowEnrollment: boolean
): void {
  if (policy === 'required' && !mfaEnabled && !allowEnrollment) {
    throw new AuthException(AUTH_ERROR_CODES.MFA_ENROLLMENT_REQUIRED)
  }
}

/**
 * Whether an administrator must enrol before the platform lets them do anything else: the policy
 * requires a second factor and they have none. Computed on every answer that reports it, from the
 * current option and the current account; it is never stored in a token.
 *
 * @param policy - The resolved `platform.mfa`.
 * @param mfaEnabled - Whether the administrator has MFA enabled.
 */
export function isMfaEnrollmentRequired(policy: PlatformPolicy, mfaEnabled: boolean): boolean {
  return policy === 'required' && !mfaEnabled
}
