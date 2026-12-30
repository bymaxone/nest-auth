import { Inject, Injectable, Logger, Optional } from '@nestjs/common'
import type { CanActivate, ExecutionContext } from '@nestjs/common'
import { Reflector } from '@nestjs/core'
import { JwtService } from '@nestjs/jwt'
import type { Request } from 'express'

import { BYMAX_AUTH_OPTIONS } from '../bymax-auth.constants'
import type { ResolvedOptions } from '../config/resolved-options'
import { IS_PUBLIC_KEY } from '../decorators/public.decorator'
import { AUTH_ERROR_CODES } from '../errors/auth-error-codes'
import { AuthException } from '../errors/auth-exception'
import type { DashboardJwtPayload } from '../interfaces/jwt-payload.interface'
import { isServiceUnavailable } from '../redis/redis-outage'
import { AuthRevocationService } from '../services/auth-revocation.service'
import { TenantGateService } from '../services/tenant-gate.service'
import { TokenDeliveryService } from '../services/token-delivery.service'
import { assertTenantUsable } from '../utils/assert-tenant-usable'
import { isRegistryUnavailable } from '../utils/is-registry-unavailable'
import { logBindingOutage } from '../utils/log-binding-outage'
import { assertRootIsStandard, refusedOr } from '../utils/object-prototype-guard'
import { attachedUser } from '../utils/request-attachments'
import { pinned, PinnedMethods } from '../utils/settle'
import { verifyWithRotation } from '../utils/verify-with-rotation'
import {
  assertTokenType,
  assertValidJti,
  assertValidSub,
  assertValidTenantId
} from './utils/assert-token-type'

/** The resolver the options carry once tenant binding is enforced. */
type TenantResolver = NonNullable<ResolvedOptions['tenantIdResolver']>

/** Writes the outage lines of the binding lookup; a module constant, so a host subclass keeps the name `logger` free. */
const logger = new Logger('JwtAuthGuard')

/**
 * Primary authentication guard for dashboard (tenant) routes.
 *
 * Validates HS256-signed JWTs, enforces token type isolation (`type: 'dashboard'`),
 * and checks a Redis revocation list before granting access. Platform tokens and
 * MFA challenge tokens are explicitly rejected.
 *
 * @remarks
 * Algorithm is pinned to `HS256` in the `verify()` call to prevent algorithm-
 * confusion attacks (CVE-2015-9235). An attacker cannot substitute `alg: none`
 * or an asymmetric algorithm to bypass signature verification.
 *
 * Routes decorated with `@Public()` skip all JWT validation.
 *
 * @example
 * ```typescript
 * @UseGuards(JwtAuthGuard)
 * @Get('/profile')
 * profile(@CurrentUser() user: DashboardJwtPayload) { ... }
 * ```
 *
 * @layer Guard
 */
@Injectable()
@PinnedMethods('canActivate')
export class JwtAuthGuard implements CanActivate {
  constructor(
    @Inject(JwtService) protected readonly jwtService: JwtService,
    @Inject(TokenDeliveryService) protected readonly tokenDelivery: TokenDeliveryService,
    @Inject(AuthRevocationService) protected readonly revocation: AuthRevocationService,
    @Inject(Reflector) protected readonly reflector: Reflector,
    @Inject(BYMAX_AUTH_OPTIONS) protected readonly options: ResolvedOptions,
    @Inject(TenantGateService)
    @Optional()
    protected readonly tenantGate: TenantGateService | null = null
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    assertRootIsStandard()
    // Public routes bypass token validation entirely.
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass()
    ])
    if (isPublic) return true

    const request = context.switchToHttp().getRequest<Request & { user?: DashboardJwtPayload }>()

    const token = this.tokenDelivery.extractAccessToken(request)
    if (!token) {
      throw new AuthException(AUTH_ERROR_CODES.TOKEN_INVALID)
    }

    // Verify signature and expiry. Algorithm is pinned from options — rejects alg:none and RS256.
    let payload: DashboardJwtPayload
    try {
      payload = verifyWithRotation<DashboardJwtPayload>(this.jwtService, this.options, token)
    } catch (error) {
      throw refusedOr(error, AUTH_ERROR_CODES.TOKEN_INVALID)
    }

    // Require jti as a well-formed UUID v4 — used for revocation checks (`rv:{jti}`)
    // and session tracking. Rejecting malformed shapes keeps the Redis key space
    // uniform and matches the symmetric check performed by JwtPlatformGuard.
    assertValidJti(payload.jti)

    // Require sub as a bounded non-empty string — used downstream in Redis keys
    // (the status cache, the session index and the token epoch are all derived from it) and
    // HMAC-identifier pre-images. Rejecting empty and pathological shapes keeps the key space well-formed.
    assertValidSub(payload.sub)

    // Require tenantId as a bounded non-empty string for the same reason: it is only cast
    // from the token, yet it drives the tenant-binding comparison and the tenant-scoped
    // status keys, so an absent or non-string tenant must be refused, not trusted.
    assertValidTenantId(payload.tenantId)

    // Reject platform tokens and MFA challenge tokens in dashboard context.
    assertTokenType(payload, 'dashboard')

    // Both revocation channels, in one place: the per-token blacklist a logout writes and the
    // per-user epoch a password reset or revoke-all advances. Surfaced as TOKEN_INVALID rather
    // than a distinct revoked code — letting a caller tell "valid but logged out" from "never
    // valid" is a small, unnecessary oracle. `sub` and `jti` were asserted well-formed above, so
    // the keys built from them are uniform.
    if (await pinned(this.revocation.isAccessTokenRevoked(payload))) {
      throw new AuthException(AUTH_ERROR_CODES.TOKEN_INVALID)
    }

    // Optional tenant binding. The resolver decides an account's tenant on the credential flows,
    // but a valid token is otherwise trusted for the tenant baked into it — so a token minted for
    // one tenant is accepted when presented under another tenant's host, operating as its own
    // tenant rather than the host's. Where the host is the tenant boundary, this re-resolves the
    // request tenant and refuses a mismatch. The flag requires a resolver: `resolveOptions` rejects
    // `enforceTenantBinding` without a `tenantIdResolver` at startup, so the flag can never be a
    // silent no-op; the resolver check here is the matching defensive guard. Surfaced as
    // TOKEN_INVALID, like every other refusal here, to open no oracle.
    if (this.options.enforceTenantBinding === true && this.options.tenantIdResolver) {
      await pinned(this.assertBoundTenant(request, this.options.tenantIdResolver, payload.tenantId))
    }

    request.user = attachedUser.remember(request, payload)
    return true
  }

  /**
   * Holds the token's tenant to the tenant the request resolves to, then asks the tenant gate about
   * it: the host matching the token does not make the tenant usable.
   *
   * @throws {@link AuthException} `auth.token_invalid` on a mismatch; the gate's refusal or outage
   *   once the tenants match.
   */
  private async assertBoundTenant(
    request: Request,
    resolve: TenantResolver,
    tokenTenant: string
  ): Promise<void> {
    if ((await pinned(this.requestTenant(request, resolve))) !== tokenTenant) {
      throw new AuthException(AUTH_ERROR_CODES.TOKEN_INVALID)
    }
    await pinned(assertTenantUsable(this.options, this.tenantGate, tokenTenant))
  }

  /**
   * Resolves the tenant of the request, and logs an outage of the registry or of Redis before it is
   * rethrown, unless the resolver is a `registryTenantResolver`, whose outage the tenant gate logged.
   */
  private async requestTenant(request: Request, resolve: TenantResolver): Promise<string> {
    try {
      return await pinned(resolve(request))
    } catch (error: unknown) {
      if (isRegistryUnavailable(error) || isServiceUnavailable(error)) {
        logBindingOutage(logger, 'tenant_binding_lookup', this.options.tenantIdResolver, error)
      }
      throw error
    }
  }
}
