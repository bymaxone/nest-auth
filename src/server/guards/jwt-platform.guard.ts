import { Inject, Injectable } from '@nestjs/common'
import type { CanActivate, ExecutionContext } from '@nestjs/common'
import { Reflector } from '@nestjs/core'
import { JwtService } from '@nestjs/jwt'
import type { Request } from 'express'

import { BYMAX_AUTH_OPTIONS } from '../bymax-auth.constants'
import type { ResolvedOptions } from '../config/resolved-options'
import { ALLOW_MFA_ENROLLMENT_KEY } from '../decorators/allow-mfa-enrollment.decorator'
import { IS_PUBLIC_KEY } from '../decorators/public.decorator'
import { AUTH_ERROR_CODES } from '../errors/auth-error-codes'
import { AuthException } from '../errors/auth-exception'
import type { PlatformJwtPayload } from '../interfaces/jwt-payload.interface'
import { AccountStatusService } from '../services/account-status.service'
import { AuthRevocationService } from '../services/auth-revocation.service'
import { TokenDeliveryService } from '../services/token-delivery.service'
import { assertRootIsStandard, refusedOr } from '../utils/object-prototype-guard'
import { assertPlatformMfaPolicy, assertPlatformSecondFactor } from '../utils/platform-mfa-policy'
import { attachedUser } from '../utils/request-attachments'
import { pinned, PinnedMethods } from '../utils/settle'
import { verifyWithRotation } from '../utils/verify-with-rotation'
import { isPlatformRequestTrusted } from './platform-origin.guard'
import { assertValidJti, assertValidSub } from './utils/assert-token-type'

/**
 * Authentication guard for platform administrator routes.
 *
 * Validates HS256-signed JWTs, enforces token type isolation (`type: 'platform'`),
 * and checks a Redis revocation list before granting access. Dashboard tokens and
 * MFA challenge tokens are explicitly rejected with `PLATFORM_AUTH_REQUIRED` to
 * distinguish a wrong-context token from a structurally invalid one.
 *
 * @remarks
 * Algorithm is pinned to the value configured in `options.jwt.algorithm` to prevent
 * algorithm-confusion attacks (CVE-2015-9235). An attacker cannot substitute
 * `alg: none` or an asymmetric algorithm to bypass signature verification.
 *
 * Unlike `JwtAuthGuard`, a wrong token type throws `PLATFORM_AUTH_REQUIRED` (HTTP 401)
 * rather than `TOKEN_INVALID`, giving the consuming application a distinct signal that
 * the caller is authenticated but used the wrong token class for this endpoint.
 *
 * Routes decorated with `@Public()` skip all JWT validation.
 *
 * @example
 * ```typescript
 * @UseGuards(JwtPlatformGuard)
 * @Get('/platform/tenants')
 * listTenants(@CurrentUser() admin: PlatformJwtPayload) { ... }
 * ```
 *
 * @layer Guard
 */
@Injectable()
@PinnedMethods('canActivate')
export class JwtPlatformGuard implements CanActivate {
  constructor(
    @Inject(JwtService) private readonly jwtService: JwtService,
    @Inject(TokenDeliveryService) private readonly tokenDelivery: TokenDeliveryService,
    @Inject(AuthRevocationService) private readonly revocation: AuthRevocationService,
    @Inject(AccountStatusService) private readonly accountStatus: AccountStatusService,
    @Inject(Reflector) private readonly reflector: Reflector,
    @Inject(BYMAX_AUTH_OPTIONS) private readonly options: ResolvedOptions
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    assertRootIsStandard()
    // Public routes bypass token validation entirely.
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass()
    ])
    if (isPublic) return true

    const request = context.switchToHttp().getRequest<Request & { user?: PlatformJwtPayload }>()
    this.assertTrustedOrigin(request)
    // Access cookie in cookie delivery, Authorization header in bearer delivery.
    const token = this.tokenDelivery.extractPlatformAccessToken(request)
    if (!token) {
      throw new AuthException(AUTH_ERROR_CODES.TOKEN_INVALID)
    }

    // Verify signature and expiry. Algorithm is pinned from options — rejects alg:none and RS256.
    let payload: PlatformJwtPayload
    try {
      payload = verifyWithRotation<PlatformJwtPayload>(this.jwtService, this.options, token)
    } catch (error) {
      throw refusedOr(error, AUTH_ERROR_CODES.TOKEN_INVALID)
    }

    // Require jti as a well-formed UUID v4 — the shared helper keeps this check
    // in lockstep with {@link JwtAuthGuard} so the key space is uniform across platform and dashboard revocation lists.
    assertValidJti(payload.jti)

    // Require sub as a bounded non-empty string — downstream Redis keys and HMAC
    // identifiers depend on a well-formed subject. Same check as dashboard guard.
    assertValidSub(payload.sub)

    // Cannot use assertTokenType() here — we need PLATFORM_AUTH_REQUIRED, not TOKEN_INVALID,
    // so that callers can distinguish a wrong-token-context from a malformed token.
    if (payload.type !== 'platform') {
      throw new AuthException(AUTH_ERROR_CODES.PLATFORM_AUTH_REQUIRED)
    }

    // Both revocation channels, on the platform plane: the shared per-token blacklist a logout
    // writes, and the admin's platform epoch (`pep:{sub}`) that "log out everywhere" advances.
    // Passing `'platform'` selects that epoch namespace; the check is otherwise the one
    // JwtAuthGuard runs, so a platform revocation kills outstanding access tokens and not only
    // the refresh sessions. Surfaced as TOKEN_INVALID for the same no-oracle reason.
    if (await pinned(this.revocation.isAccessTokenRevoked(payload, 'platform'))) {
      throw new AuthException(AUTH_ERROR_CODES.TOKEN_INVALID)
    }

    await pinned(this.assertAdmitted(payload, context))
    request.user = attachedUser.remember(request, payload)
    return true
  }

  /**
   * The account and second-factor rules, after the token itself has been accepted.
   *
   * The account is read on every request, uncached, so a blocked administrator is refused with the
   * status code rather than the second-factor one; `platform.checkStatus: false` is the host's
   * explicit opt-out for a deployment that ends such a session by another means. Then, under both
   * policies, an administrator who enrolled must have verified this session, and the claim must be a
   * boolean for either rule to mean anything; last, the enrolment rule, unless the route enrols.
   *
   * @param payload - The verified platform token payload.
   * @param context - The execution context, for the route's `@AllowMfaEnrollment()` marker.
   */
  private async assertAdmitted(
    payload: PlatformJwtPayload,
    context: ExecutionContext
  ): Promise<void> {
    if (this.options.platform.checkStatus) {
      await pinned(this.accountStatus.assertPlatformAccountUsable(payload.sub))
    }
    assertPlatformSecondFactor(payload)
    const allowEnrollment = this.reflector.getAllAndOverride<boolean | undefined>(
      ALLOW_MFA_ENROLLMENT_KEY,
      [context.getHandler(), context.getClass()]
    )
    assertPlatformMfaPolicy(this.options.platform.mfa, payload.mfaEnabled, allowEnrollment === true)
  }

  /**
   * In cookie delivery the browser attaches the credential on its own, so a request must come from
   * a listed origin before the credential is read. The route's own `PlatformOriginGuard` says the
   * same; a route that forgets it is still covered here.
   */
  private assertTrustedOrigin(request: Request): void {
    const platform: ResolvedOptions['platform'] | undefined = this.options.platform
    if (
      platform?.tokenDelivery === 'cookie' &&
      !isPlatformRequestTrusted(request, platform.trustedOrigins)
    ) {
      throw new AuthException(AUTH_ERROR_CODES.UNTRUSTED_ORIGIN)
    }
  }
}
