/**
 * OAuth 2.0 controller for @bymax-one/nest-auth.
 *
 * Exposes these endpoints:
 *  - `GET /oauth/handoff?code=xxx` — finishes a sign-in the central callback started.
 *  - `GET /oauth/:provider?tenantId=xxx` — initiates the flow (302 redirect to provider).
 *  - `GET /oauth/:provider/callback?code=xxx&state=xxx` — handles the provider callback.
 *  - `POST /oauth/:provider/nonce` — issues the one-time nonce of a native sign-in.
 *  - `POST /oauth/:provider/token` — signs a native client in with its provider's ID token.
 *
 * Route prefix (`oauth`) is relative — the consuming application applies a global prefix
 * (e.g. `/auth`) via `RouterModule` or `setGlobalPrefix`, producing final routes such as
 * `/auth/oauth/google` and `/auth/oauth/google/callback`.
 *
 * Every endpoint is `@Public()` — the OAuth flow is unauthenticated by design.
 * `@SkipMfa()` prevents `MfaRequiredGuard` from blocking the callback route when
 * it is applied globally.
 *
 * @layer Controller
 */

import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Inject,
  Param,
  Post,
  Query,
  Req,
  Res,
  UsePipes,
  UseGuards,
  UseInterceptors
} from '@nestjs/common'
import type { Request, Response } from 'express'

import { BYMAX_AUTH_OPTIONS } from '../bymax-auth.constants'
import type { ResolvedOptions } from '../config/resolved-options'
import { AUTH_THROTTLE_CONFIGS } from '../constants/throttle-configs'
import { AuthRateLimit } from '../decorators/auth-rate-limit.decorator'
import { Public } from '../decorators/public.decorator'
import { SkipMfa } from '../decorators/skip-mfa.decorator'
import { Throttle } from '../decorators/throttle.decorator'
import { OAuthCallbackQueryDto } from '../dto/oauth-callback-query.dto'
import { OAuthHandoffQueryDto } from '../dto/oauth-handoff-query.dto'
import { OAuthIdTokenNonceDto } from '../dto/oauth-id-token-nonce.dto'
import { OAuthIdTokenDto } from '../dto/oauth-id-token.dto'
import { OAuthInitiateQueryDto } from '../dto/oauth-initiate-query.dto'
import { AuthRateLimitGuard } from '../guards/auth-rate-limit.guard'
import { RequestEncodingGuard } from '../guards/request-encoding.guard'
import { TrustedOriginGuard } from '../guards/trusted-origin.guard'
import { NoReferrerInterceptor } from '../interceptors/no-referrer.interceptor'
import { NoStoreInterceptor } from '../interceptors/no-store.interceptor'
import { RequestDeadlineInterceptor } from '../interceptors/request-deadline.interceptor'
import type { AuthResult, OAuthMfaChallengeResult } from '../interfaces/auth-result.interface'
import { createAuthValidationPipe } from '../pipes/auth-validation.pipe'
import type {
  BearerAuthResponse,
  BothAuthResponse,
  CookieAuthResponse
} from '../services/token-delivery.service'
import { TokenDeliveryService } from '../services/token-delivery.service'
import { resolveClientAddress } from '../utils/client-address'
import { assertRootIsStandard } from '../utils/object-prototype-guard'
import { checked, Pinned, pinned } from '../utils/settle'
import { CentralCallbackGuard } from './central-callback.guard'
import { isOAuthMfaChallenge, OAuthCallbackFlow } from './oauth-callback-flow'
import { OAuthService } from './oauth.service'

// ---------------------------------------------------------------------------
// OAuthController
// ---------------------------------------------------------------------------

/**
 * Handles the provider-agnostic OAuth 2.0 Authorization Code flow.
 *
 * The routes delegate all business logic to {@link OAuthService} and the delivery of a finished
 * callback to {@link OAuthCallbackFlow}. This controller is thin — it validates query parameters,
 * extracts request metadata (IP, UA), and delivers the auth response via {@link TokenDeliveryService}.
 */
@Public()
@SkipMfa()
@UseInterceptors(NoStoreInterceptor, RequestDeadlineInterceptor)
@Controller('oauth')
@UseGuards(RequestEncodingGuard, TrustedOriginGuard, AuthRateLimitGuard)
@UsePipes(createAuthValidationPipe({ forbidUnknownValues: true }))
export class OAuthController {
  constructor(
    @Inject(OAuthService) private readonly oauthService: OAuthService,
    @Inject(OAuthCallbackFlow) private readonly flow: OAuthCallbackFlow,
    @Inject(TokenDeliveryService) private readonly tokenDelivery: TokenDeliveryService,
    @Inject(BYMAX_AUTH_OPTIONS) private readonly options: ResolvedOptions
  ) {}

  // ---------------------------------------------------------------------------
  // GET /oauth/handoff
  // ---------------------------------------------------------------------------

  /**
   * Finishes a sign-in the central callback started, on the host the sign-in began on.
   *
   * Declared before `:provider` so that `handoff` is never read as a provider name. The browser arrives with the
   * single-use `code` the callback minted and the `oauth_state` cookie this host planted; the service checks both,
   * and the response is the ordinary sign-in: cookies and a redirect to `successRedirectUrl` or `mfaRedirectUrl`.
   * A refused handoff answers `auth.oauth_failed`, and redirects to `errorRedirectUrl` when one is configured.
   *
   * @param query - The validated code.
   * @param req - The request: its host, its `oauth_state` cookie and its address.
   * @param res - The response in passthrough mode.
   */
  @Throttle(AUTH_THROTTLE_CONFIGS.oauthHandoff)
  @AuthRateLimit(AUTH_THROTTLE_CONFIGS.oauthHandoff)
  @HttpCode(HttpStatus.OK)
  @Get('handoff')
  @UseGuards(CentralCallbackGuard)
  @UseInterceptors(NoReferrerInterceptor)
  @Pinned()
  async handoff(
    @Query() query: OAuthHandoffQueryDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response
  ): Promise<
    CookieAuthResponse | BearerAuthResponse | BothAuthResponse | OAuthMfaChallengeResult | undefined
  > {
    assertRootIsStandard()
    return await pinned(this.flow.handoff(query.code, req, res))
  }

  // ---------------------------------------------------------------------------
  // GET /oauth/:provider
  // ---------------------------------------------------------------------------

  /**
   * Initiates the OAuth 2.0 flow for the given provider.
   *
   * Generates a CSRF state nonce, stores it in Redis, and redirects the user to
   * the provider's authorization URL. The `tenantId` query parameter is validated
   * via {@link OAuthInitiateQueryDto} — an empty or oversized value is rejected
   * before reaching the service layer.
   *
   * @param provider - Provider name (e.g. `'google'`). Must match a registered plugin.
   * @param query - Validated query parameters (`tenantId`, and the `workspaceInvitation` token
   *   the sign-in accepts, when it does).
   * @param req - Incoming Express request — the configured `tenantIdResolver` reads it.
   * @param res - Express response object (used to issue the 302 redirect).
   */
  @Throttle(AUTH_THROTTLE_CONFIGS.oauthInitiate)
  @AuthRateLimit(AUTH_THROTTLE_CONFIGS.oauthInitiate)
  @Get(':provider')
  @Pinned()
  async initiate(
    @Param('provider') provider: string,
    @Query() query: OAuthInitiateQueryDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response
  ): Promise<void> {
    assertRootIsStandard()
    await pinned(
      this.oauthService.initiateOAuth(provider, query.tenantId, req, res, query.workspaceInvitation)
    )
  }

  // ---------------------------------------------------------------------------
  // GET /oauth/:provider/callback
  // ---------------------------------------------------------------------------

  /**
   * Handles the OAuth provider callback and issues auth tokens.
   *
   * Validates the CSRF `state` nonce, exchanges the `code` for an access token,
   * fetches the user profile, runs the `onOAuthLogin` hook, and delivers the
   * auth response using the configured token delivery mode (cookie or bearer).
   *
   * Both `code` and `state` are validated via {@link OAuthCallbackQueryDto} — empty
   * or oversized values are rejected before reaching the service layer or the
   * token-exchange HTTP call.
   *
   * If `oauth.successRedirectUrl` is configured, the response is a `302` redirect
   * to that URL with cookies already set in the same response. This is the
   * standard browser OAuth flow — without it the browser lands on the JSON
   * payload returned to API consumers. The redirect is issued by calling
   * `res.redirect()` and returning `undefined`, which Nest passes through
   * unchanged (passthrough mode is active).
   *
   * If the resolved user has MFA enabled, the controller plants a short-lived
   * HttpOnly `mfa_temp_token` cookie (path-scoped to `/auth/mfa`) and either
   * redirects to `oauth.mfaRedirectUrl` (when configured) or returns the temp
   * token in the JSON body. The user completes the MFA challenge via
   * `POST /auth/mfa/challenge` to obtain real session tokens.
   *
   * On `AuthException` errors, redirects to `oauth.errorRedirectUrl` (when
   * configured) with `?error=<code>` instead of propagating the exception.
   * Non-`AuthException` errors propagate so they surface to monitoring.
   *
   * @param provider - Provider name from the URL path (e.g. `'google'`).
   * @param query - Validated query parameters (contains `code` and `state`).
   * @param req - Incoming request (IP, User-Agent, and cookie context for token delivery).
   * @param res - Express response in passthrough mode (used for cookie delivery and the optional redirect).
   * @returns The auth response shaped by `tokenDelivery`, the MFA challenge
   *   payload, or `undefined` when a redirect was issued.
   */
  @Throttle(AUTH_THROTTLE_CONFIGS.oauthCallback)
  @AuthRateLimit(AUTH_THROTTLE_CONFIGS.oauthCallback)
  @HttpCode(HttpStatus.OK)
  @Get(':provider/callback')
  @Pinned()
  async callback(
    @Param('provider') provider: string,
    @Query() query: OAuthCallbackQueryDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response
  ): Promise<
    CookieAuthResponse | BearerAuthResponse | BothAuthResponse | OAuthMfaChallengeResult | undefined
  > {
    assertRootIsStandard()
    // The resolver bounds the IP at 45 characters. The User-Agent is cut to 512 before it reaches
    // the consumer hook context and the session code, as in the platform controller.
    const ip = resolveClientAddress(req)
    const userAgent = String(req.headers['user-agent'] ?? '').slice(0, 512)

    const stateCookie = this.flow.readStateCookie(req)

    // The central callback arrives on a host that never held the state cookie, so it neither reads nor clears one.
    if (this.options.oauth?.centralCallback?.enabled === true) {
      return await pinned(this.flow.centralCallback(provider, query, req, res, { ip, userAgent }))
    }

    // The state cookie is single-use: it is spent the moment the callback is handled, whatever
    // the outcome. Clearing it up front keeps a failed attempt from leaving a stale cookie
    // behind for the next flow, whose freshly minted state would then never match.
    //
    // Only when the browser actually sent it, though. This route is a `GET`, so `SameSite=Lax`
    // withholds the cookie from a cross-site *subresource* — an `<img src=…/callback>` on any
    // page the victim loads carries no cookie — but a `Set-Cookie` deleting it would take
    // effect all the same. Clearing unconditionally therefore let any page kill an OAuth login
    // that was still at the consent screen, repeatably, from anywhere.
    if (stateCookie !== undefined) {
      this.flow.clearStateCookie(res)
    }

    // The provider refused before it ever minted a code (RFC 6749 §4.1.2.1) — most often
    // because the user clicked "Cancel" at the consent screen. That is a normal outcome of a
    // normal flow, and it used to answer a raw `ValidationPipe` 400 for the missing `code`
    // instead of the configured error redirect. The provider's value is never echoed back: it
    // would otherwise be provider-chosen text landing in a URL the browser
    // follows, and the caller learns nothing from it that `oauth_failed` does not already say.
    if (query.error !== undefined) {
      return this.flow.refuseCallback(res, query.error)
    }

    // A callback carrying neither `code` nor `error`. Reachable: the DTO no longer requires
    // `code`, so the pipe hands this request straight here and the refusal is the handler's —
    // `auth.oauth_failed`, the same answer rust-auth gives, rather than the `auth.validation`
    // the pipe used to produce. A codeless callback is a failed authorization, not a malformed
    // request, and the two libraries now say so in the same words.
    //
    // Refusing outright beats defaulting to an empty string, which would travel to the
    // provider's token endpoint and come back as their error rather than ours.
    if (query.code === undefined) {
      return this.flow.refuseCallback(res, undefined)
    }

    let result: AuthResult | OAuthMfaChallengeResult
    try {
      result = await pinned(
        this.exchange(provider, query.code, query.state, stateCookie, ip, userAgent, req)
      )
    } catch (err) {
      return this.flow.handleCallbackFailure(res, err)
    }

    return this.flow.finishSignIn(res, req, result)
  }

  // ---------------------------------------------------------------------------
  // POST /oauth/:provider/token
  // ---------------------------------------------------------------------------

  /**
   * Issues the one-time nonce of a native sign-in.
   *
   * The app puts the nonce, hashed as its provider's SDK requires, into the request to the provider, and sends the
   * raw nonce back with the token. Each nonce is valid once, for ten minutes, for the provider and tenant it was
   * issued for. A provider not configured for ID tokens answers `401 auth.oauth_failed`, as the sign-in does.
   *
   * @param provider - `google` or `apple`.
   * @param dto - The tenant the nonce is for.
   * @param req - Incoming request (tenant resolver).
   * @returns The raw nonce and its lifetime in seconds.
   */
  @Throttle(AUTH_THROTTLE_CONFIGS.oauthIdTokenNonce)
  @AuthRateLimit(AUTH_THROTTLE_CONFIGS.oauthIdTokenNonce)
  @HttpCode(HttpStatus.OK)
  @Post(':provider/nonce')
  @Pinned()
  async nonce(
    @Param('provider') provider: string,
    @Body() dto: OAuthIdTokenNonceDto,
    @Req() req: Request
  ): Promise<{ nonce: string; expiresIn: number }> {
    assertRootIsStandard()
    return checked(await pinned(this.oauthService.issueIdTokenNonce(provider, dto.tenantId, req)))
  }

  /**
   * Signs a native client in with the ID token its provider's SDK handed it.
   *
   * The provider is one configured for ID tokens (`oauth.google.idTokenAudiences`,
   * `oauth.apple.audiences`). Every refused token answers the same `401 auth.oauth_failed`, and
   * a provider whose signing keys cannot be fetched answers `503 auth.service_unavailable`. No
   * redirect is ever issued: the caller is an app, not a browser following the flow. An account
   * with a second factor receives the MFA challenge in the body, as password login answers it.
   *
   * @param provider - `google` or `apple`.
   * @param dto - The ID token, the raw nonce, the display name and the tenant.
   * @param req - Incoming request (IP, User-Agent, tenant resolver and delivery mode).
   * @param res - Express response in passthrough mode (used for cookie delivery).
   * @returns The auth response shaped by `tokenDelivery`, or the MFA challenge.
   */
  @Throttle(AUTH_THROTTLE_CONFIGS.oauthIdToken)
  @AuthRateLimit(AUTH_THROTTLE_CONFIGS.oauthIdToken)
  @HttpCode(HttpStatus.OK)
  @Post(':provider/token')
  @Pinned()
  async token(
    @Param('provider') provider: string,
    @Body() dto: OAuthIdTokenDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response
  ): Promise<CookieAuthResponse | BearerAuthResponse | BothAuthResponse | OAuthMfaChallengeResult> {
    assertRootIsStandard()
    const ip = resolveClientAddress(req)
    const userAgent = String(req.headers['user-agent'] ?? '').slice(0, 512)
    const result = await pinned(
      this.oauthService.signInWithIdToken(provider, dto, req, ip, userAgent)
    )
    if (isOAuthMfaChallenge(result)) return result
    return this.tokenDelivery.deliverAuthResponse(res, result, req)
  }

  // ---------------------------------------------------------------------------
  // Private helpers
  // ---------------------------------------------------------------------------

  /** The exchange of the callback: the service call, pinned, so the handler awaits it with the language's own constructor. */
  private exchange(
    provider: string,
    code: string,
    state: string,
    stateCookie: string | undefined,
    ip: string,
    userAgent: string,
    req: Request
  ): Promise<AuthResult | OAuthMfaChallengeResult> {
    return this.oauthService.handleCallback(
      provider,
      code,
      state,
      stateCookie,
      ip,
      userAgent,
      req.headers as Record<string, string | string[] | undefined>
    )
  }
}
