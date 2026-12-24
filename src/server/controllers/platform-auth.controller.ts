import {
  Inject,
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Post,
  Req,
  UseGuards,
  UsePipes,
  UseInterceptors
} from '@nestjs/common'
import type { Request } from 'express'

import { AUTH_THROTTLE_CONFIGS } from '../constants/throttle-configs'
import { AllowMfaEnrollment } from '../decorators/allow-mfa-enrollment.decorator'
import { AuthRateLimit } from '../decorators/auth-rate-limit.decorator'
import { CurrentUser } from '../decorators/current-user.decorator'
import { PlatformCookieDelivery } from '../decorators/platform-cookie-delivery.decorator'
import { Public } from '../decorators/public.decorator'
import { RequestEncoding } from '../decorators/request-encoding.decorator'
import { Throttle } from '../decorators/throttle.decorator'
import { MfaChallengeDto } from '../dto/mfa-challenge.dto'
import { PlatformLoginDto } from '../dto/platform-login.dto'
import { AUTH_ERROR_CODES } from '../errors/auth-error-codes'
import { AuthException } from '../errors/auth-exception'
import { AuthRateLimitGuard } from '../guards/auth-rate-limit.guard'
import { JwtPlatformGuard } from '../guards/jwt-platform.guard'
import { PlatformOriginGuard } from '../guards/platform-origin.guard'
import { RequestEncodingGuard } from '../guards/request-encoding.guard'
import { NoStoreInterceptor } from '../interceptors/no-store.interceptor'
import { PlatformCookieDeliveryInterceptor } from '../interceptors/platform-cookie-delivery.interceptor'
import { RequestDeadlineInterceptor } from '../interceptors/request-deadline.interceptor'
import type {
  MfaChallengeResult,
  PlatformAuthResult,
  PlatformMeResult
} from '../interfaces/auth-result.interface'
import type { PlatformJwtPayload } from '../interfaces/jwt-payload.interface'
import { ObserveAuth } from '../observability/observe-auth'
import { createAuthValidationPipe } from '../pipes/auth-validation.pipe'
import { MfaService } from '../services/mfa.service'
import { PlatformAuthService } from '../services/platform-auth.service'
import type { PlatformBearerAuthResponse } from '../services/token-delivery.service'
import { TokenDeliveryService } from '../services/token-delivery.service'
import { WsTicketService } from '../services/ws-ticket.service'
import { resolveClientAddress } from '../utils/client-address'
import { Pinned, pinned } from '../utils/settle'

// ---------------------------------------------------------------------------
// Type guard
// ---------------------------------------------------------------------------

/**
 * Narrows `PlatformAuthResult | MfaChallengeResult` to `MfaChallengeResult` via
 * the literal `mfaRequired: true` discriminant. Extracted as a named type guard
 * so the compiler narrows the `else` branch to `PlatformAuthResult` without
 * resorting to a raw `as PlatformAuthResult` cast.
 */
function isMfaChallenge(
  result: PlatformAuthResult | MfaChallengeResult
): result is MfaChallengeResult {
  return 'mfaRequired' in result && result.mfaRequired === true
}

// ---------------------------------------------------------------------------
// PlatformAuthController
// ---------------------------------------------------------------------------

/**
 * Authentication controller for platform administrators.
 *
 * Thin controller — validates input, delegates to {@link PlatformAuthService} or
 * {@link MfaService}, and serialises the response. All business logic lives in
 * the service layer.
 *
 * Delivery follows `platform.tokenDelivery`, never the module-level `tokenDelivery`. In
 * `'bearer'` (the default) tokens travel in the response body and the request: the access
 * token in the `Authorization` header, the refresh token in the body. In `'cookie'` they travel
 * in HttpOnly cookies set and cleared by `PlatformCookieDeliveryInterceptor`, and
 * `PlatformOriginGuard` refuses a cross-site state-changing request. Token extraction uses
 * {@link TokenDeliveryService.extractPlatformRefreshToken} and
 * {@link TokenDeliveryService.extractPlatformAccessToken}.
 *
 * Route prefix (`platform`) is relative — the consuming application applies a global
 * prefix (e.g. `/auth`) via `RouterModule` or `setGlobalPrefix`, producing final
 * routes such as `/auth/platform/login`.
 *
 * @remarks
 * **Known limitation — no PlatformUserStatusGuard:**
 * There is currently no guard that re-validates the admin's status on every request.
 * If an admin account is suspended after login, the issued JWT remains valid until it
 * expires naturally. Mitigation: the hosting application should call
 * `PlatformAuthService.revokeAllPlatformSessions(userId)` when suspending an admin
 * to invalidate all active refresh sessions. Active access tokens will expire on
 * their own schedule (default 15 minutes). Note that the `DELETE /platform/sessions`
 * endpoint can be used as an out-of-band revocation path if the admin's access token
 * is still valid at the time of suspension.
 *
 * @layer Controller
 */
@UseInterceptors(NoStoreInterceptor, RequestDeadlineInterceptor, PlatformCookieDeliveryInterceptor)
@Controller('platform')
@UseGuards(RequestEncodingGuard, PlatformOriginGuard, AuthRateLimitGuard)
@UsePipes(createAuthValidationPipe())
export class PlatformAuthController {
  constructor(
    @Inject(PlatformAuthService) private readonly platformAuthService: PlatformAuthService,
    @Inject(MfaService) private readonly mfaService: MfaService,
    @Inject(TokenDeliveryService) private readonly tokenDelivery: TokenDeliveryService,
    @Inject(WsTicketService) private readonly wsTicketService: WsTicketService
  ) {}

  // ---------------------------------------------------------------------------
  // POST /platform/login
  // ---------------------------------------------------------------------------

  /**
   * Authenticates a platform administrator with email and password.
   *
   * Returns a {@link PlatformBearerAuthResponse} on success, or a
   * {@link MfaChallengeResult} when the admin has MFA enabled. In the MFA case
   * the caller must exchange the `mfaTempToken` at `POST /platform/mfa/challenge`.
   *
   * @param dto - Login credentials (email + password).
   * @param req - Incoming request (provides IP and User-Agent for session tracking).
   */
  @Public()
  @Throttle(AUTH_THROTTLE_CONFIGS.platformLogin)
  @AuthRateLimit(AUTH_THROTTLE_CONFIGS.platformLogin)
  @HttpCode(HttpStatus.OK)
  @ObserveAuth('login', 'platform')
  @PlatformCookieDelivery('issue')
  @Post('login')
  @Pinned()
  async login(
    @Body() dto: PlatformLoginDto,
    @Req() req: Request
  ): Promise<PlatformBearerAuthResponse | MfaChallengeResult> {
    const ip = resolveClientAddress(req)
    // Truncate User-Agent to 512 chars — the value is stored in the Redis session record
    // (device field). Unbounded storage is a minor memory amplification vector.
    const userAgent = String(req.headers['user-agent'] ?? '').slice(0, 512)
    const result = await pinned(this.platformAuthService.login(dto, ip, userAgent))

    // MFA challenge path: return the temp token for the client to exchange.
    if (isMfaChallenge(result)) {
      return result
    }

    return this.tokenDelivery.deliverPlatformAuthResponse(result)
  }

  // ---------------------------------------------------------------------------
  // POST /platform/mfa/challenge
  // ---------------------------------------------------------------------------

  /**
   * Completes a platform administrator MFA challenge.
   *
   * Exchanges a short-lived `mfaTempToken` (issued at login) and a TOTP code for
   * full platform auth tokens through {@link MfaService.challengePlatformOnly}, which refuses a
   * dashboard-context token before anything is spent.
   *
   * @param dto - Contains the MFA temp token and the TOTP (or recovery) code.
   * @param req - Incoming request (provides IP and User-Agent for brute-force tracking).
   * @throws `PLATFORM_AUTH_REQUIRED` when the submitted MFA token has `context='dashboard'`.
   */
  @Public()
  @Throttle(AUTH_THROTTLE_CONFIGS.mfaChallenge)
  @AuthRateLimit(AUTH_THROTTLE_CONFIGS.mfaChallenge)
  @HttpCode(HttpStatus.OK)
  @ObserveAuth('mfa_verify', 'platform')
  @PlatformCookieDelivery('challenge')
  @Post('mfa/challenge')
  @Pinned()
  async mfaChallenge(
    @Body() dto: MfaChallengeDto,
    @Req() req: Request
  ): Promise<PlatformBearerAuthResponse> {
    const ip = resolveClientAddress(req)
    // Truncate User-Agent to 512 chars (same reason as login).
    const userAgent = String(req.headers['user-agent'] ?? '').slice(0, 512)
    // The shared `MfaChallengeDto` declares `mfaTempToken` as optional so that the
    // dashboard cookie-based OAuth + MFA flow can omit it from the body. Platform
    // admins never participate in the OAuth + MFA flow (no platform OAuth callback),
    // so the token must come from the body — reject missing values explicitly so the
    // underlying service receives a non-empty string.
    // `@IsOptional()` lets `null` through as well as `undefined`, so the type test comes
    // first: a `null` must be refused here, not read for its length.
    if (typeof dto.mfaTempToken !== 'string' || dto.mfaTempToken.length === 0) {
      throw new AuthException(AUTH_ERROR_CODES.MFA_TEMP_TOKEN_INVALID)
    }
    return this.tokenDelivery.deliverPlatformAuthResponse(
      await pinned(this.mfaService.challengePlatformOnly(dto.mfaTempToken, dto.code, ip, userAgent))
    )
  }

  // ---------------------------------------------------------------------------
  // GET /platform/me
  // ---------------------------------------------------------------------------

  /**
   * Returns the safe record for the currently authenticated platform administrator, with
   * `mfaEnrollmentRequired`. One of the three routes an administrator who must still enrol can
   * reach (`@AllowMfaEnrollment()`), so a client can learn that it has to send them to setup.
   *
   * @param user - JWT payload from the verified platform access token.
   */
  @UseGuards(JwtPlatformGuard)
  @AllowMfaEnrollment()
  @Get('me')
  @Pinned()
  async me(@CurrentUser() user: PlatformJwtPayload): Promise<PlatformMeResult> {
    return await pinned(this.platformAuthService.getMeStatus(user.sub))
  }

  // ---------------------------------------------------------------------------
  // POST /platform/ws-ticket
  // ---------------------------------------------------------------------------

  /**
   * Mints a single-use ticket for a platform administrator's WebSocket upgrade.
   *
   * The platform twin of the dashboard `ws-ticket` route, and keyed in the throttle by the same
   * `wsTicket` configuration. The second-factor rule and the account's standing are checked by the
   * service, as on the dashboard side.
   *
   * @param user - JWT payload from the verified platform access token.
   * @returns The raw ticket and its lifetime in seconds.
   */
  @UseGuards(JwtPlatformGuard)
  @Throttle(AUTH_THROTTLE_CONFIGS.wsTicket)
  @AuthRateLimit(AUTH_THROTTLE_CONFIGS.wsTicket)
  @RequestEncoding('unchecked')
  @HttpCode(HttpStatus.OK)
  @Post('ws-ticket')
  @Pinned()
  async wsTicket(
    @CurrentUser() user: PlatformJwtPayload
  ): Promise<{ ticket: string; expiresIn: number }> {
    return await pinned(this.wsTicketService.issuePlatform(user))
  }

  // ---------------------------------------------------------------------------
  // POST /platform/logout
  // ---------------------------------------------------------------------------

  /**
   * Logs out the authenticated platform administrator.
   *
   * Blacklists the access token JTI, deletes the platform refresh session, and
   * removes the session entry from the per-admin tracking SET. The access token
   * remains valid until its natural expiry (no server-side invalidation for JWTs
   * beyond the blacklist check in {@link JwtPlatformGuard}).
   *
   * Uses {@link TokenDeliveryService.extractPlatformRefreshToken}, which reads `req.body.refreshToken`
   * in `platform.tokenDelivery: 'bearer'` and the platform refresh cookie in `'cookie'`, whatever the
   * dashboard's `tokenDelivery` is. In cookie delivery the cookies are cleared after a successful
   * logout only; a refused one leaves them so the client can retry.
   *
   * @param user - JWT payload from the verified platform access token.
   * @param req - Incoming request (used to extract the raw refresh token from the body).
   */
  @Public()
  @Throttle(AUTH_THROTTLE_CONFIGS.logout)
  @AuthRateLimit(AUTH_THROTTLE_CONFIGS.logout)
  @HttpCode(HttpStatus.NO_CONTENT)
  @RequestEncoding('unchecked')
  @PlatformCookieDelivery('end')
  @Post('logout')
  @Pinned()
  async logout(@Req() req: Request): Promise<void> {
    // Public for the same reason the dashboard route is: an operator who stepped away for
    // longer than the fifteen-minute access lifetime must still be able to sign out, or the
    // seven-day refresh session of the highest-privilege identity in the system lives on at a
    // console they believed they had left. The refresh token is what authorizes the operation,
    // the stored record names its owner, and the access token is verified (signature and
    // algorithm, expiry aside) before its `jti` is blacklisted.
    const accessToken = this.tokenDelivery.extractPlatformAccessToken(req) ?? ''
    // The refresh cookie in cookie delivery, the body in bearer delivery; never the other one.
    const rawRefreshToken = this.tokenDelivery.extractPlatformRefreshToken(req) ?? ''
    await pinned(this.platformAuthService.logout(accessToken, rawRefreshToken))
  }

  // ---------------------------------------------------------------------------
  // POST /platform/refresh
  // ---------------------------------------------------------------------------

  /**
   * Rotates a platform administrator's refresh token and issues new auth tokens.
   *
   * Fetches the full admin record from the service layer after rotation to include
   * it in the response body. This endpoint is public because the platform refresh
   * token is the credential being validated — no access token guard is applied.
   *
   * Uses {@link TokenDeliveryService.extractPlatformRefreshToken}, which reads `req.body.refreshToken`
   * in `platform.tokenDelivery: 'bearer'` and the platform refresh cookie in `'cookie'`, whatever the
   * dashboard's `tokenDelivery` is.
   *
   * @param req - Incoming request (used to extract the refresh token, IP, and User-Agent).
   * @returns New platform bearer auth response with rotated tokens.
   */
  @Public()
  @Throttle(AUTH_THROTTLE_CONFIGS.refresh)
  @AuthRateLimit(AUTH_THROTTLE_CONFIGS.refresh)
  @HttpCode(HttpStatus.OK)
  @RequestEncoding('unchecked')
  @ObserveAuth('refresh', 'platform')
  @PlatformCookieDelivery('issue')
  @Post('refresh')
  @Pinned()
  async refresh(@Req() req: Request): Promise<PlatformBearerAuthResponse> {
    // The refresh cookie in cookie delivery, the body in bearer delivery; never the other one.
    const rawRefreshToken = this.tokenDelivery.extractPlatformRefreshToken(req) ?? ''
    const ip = resolveClientAddress(req)
    // Truncate User-Agent to 512 chars (same reason as login).
    const userAgent = String(req.headers['user-agent'] ?? '').slice(0, 512)

    const rotated = await pinned(this.platformAuthService.refresh(rawRefreshToken, ip, userAgent))
    const admin = await pinned(this.platformAuthService.getMe(rotated.session.userId))

    return this.tokenDelivery.deliverPlatformAuthResponse({
      admin,
      accessToken: rotated.accessToken,
      rawRefreshToken: rotated.rawRefreshToken
    })
  }

  // ---------------------------------------------------------------------------
  // DELETE /platform/sessions
  // ---------------------------------------------------------------------------

  /**
   * Revokes all active platform sessions for the authenticated administrator.
   *
   * Uses an atomic Lua script to delete all refresh session keys (primary `prt:`
   * keys and grace-pointer `prp:` keys) tracked in the `psess:{userId}` Redis SET.
   *
   * @param user - JWT payload from the verified platform access token.
   *
   * @remarks
   * **Known limitation — no PlatformUserStatusGuard:**
   * Calling this endpoint is the recommended mitigation when an admin account must be
   * disabled mid-session. The hosting application should call this endpoint (or invoke
   * `PlatformAuthService.revokeAllPlatformSessions` directly) when suspending a
   * platform admin, since no guard re-validates status on every request.
   */
  @UseGuards(JwtPlatformGuard)
  @Throttle(AUTH_THROTTLE_CONFIGS.revokeAllSessions)
  @AuthRateLimit(AUTH_THROTTLE_CONFIGS.revokeAllSessions)
  @HttpCode(HttpStatus.NO_CONTENT)
  @PlatformCookieDelivery('end')
  @Delete('sessions')
  @Pinned()
  async revokeSessions(@CurrentUser() user: PlatformJwtPayload): Promise<void> {
    await pinned(this.platformAuthService.revokeAllPlatformSessions(user.sub))
  }
}
