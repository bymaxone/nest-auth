import { SetMetadata } from '@nestjs/common'

/**
 * Metadata key read by {@link JwtPlatformGuard} to find the routes an administrator who has not
 * enrolled in MFA may still reach while `platform.mfa` is `'required'`.
 *
 * A `Symbol` key prevents collisions with metadata other code sets; read it with
 * `Reflector.getAllAndOverride(ALLOW_MFA_ENROLLMENT_KEY, [handler, class])`.
 *
 * @remarks
 * The same duplicate-bundle caveat as `SKIP_MFA_KEY` applies: a guard that imports the key from
 * another copy of the library will not see the metadata, and the route stays refused.
 */
export const ALLOW_MFA_ENROLLMENT_KEY = Symbol('allowMfaEnrollment')

/**
 * Marks a platform route as reachable by an administrator who must enrol in MFA and has not yet.
 *
 * Under `platform.mfa: 'required'`, `JwtPlatformGuard` answers `403 auth.mfa_enrollment_required`
 * on every route without this mark once the administrator's account has passed the status check.
 * The library marks exactly the routes enrolment needs: `GET me`, `POST mfa/setup` and
 * `POST mfa/verify-enable`. Under `'optional'` the mark changes nothing.
 *
 * @remarks
 * Takes effect only under `JwtPlatformGuard`. The mark does not lift the MFA challenge: an
 * administrator who has enrolled and not verified still gets `403 auth.mfa_required`.
 *
 * @example
 * ```typescript
 * @AllowMfaEnrollment()
 * @Post('platform/mfa/setup')
 * setup() { ... }
 * ```
 */
export const AllowMfaEnrollment = (): MethodDecorator & ClassDecorator =>
  SetMetadata(ALLOW_MFA_ENROLLMENT_KEY, true)
