/**
 * The steps the OAuth routes share once a browser comes back: the handoff, the central callback, and the delivery
 * of a finished sign-in (state cookie, MFA temp cookie, session cookies, redirects, error redirect).
 *
 * Purpose: keep the controller to route metadata and the delegation of those steps.
 *
 * @layer Service
 */

import { Inject, Injectable, Logger } from '@nestjs/common'
import type { Request, Response } from 'express'

import { BYMAX_AUTH_OPTIONS } from '../bymax-auth.constants'
import type { ResolvedOptions } from '../config/resolved-options'
import { MFA_TEMP_COOKIE_MAX_AGE_SECONDS, MFA_TEMP_COOKIE_NAME } from '../constants/mfa-temp-cookie'
import {
  OAUTH_STATE_COOKIE_NAME,
  OAUTH_STATE_COOKIE_SAME_SITE
} from '../constants/oauth-state-cookie'
import type { OAuthCallbackQueryDto } from '../dto/oauth-callback-query.dto'
import { AUTH_ERROR_CODES } from '../errors/auth-error-codes'
import { AuthException } from '../errors/auth-exception'
import type { AuthResult, OAuthMfaChallengeResult } from '../interfaces/auth-result.interface'
import { logEvent } from '../observability/log-event'
import type {
  BearerAuthResponse,
  BothAuthResponse,
  CookieAuthResponse
} from '../services/token-delivery.service'
import { TokenDeliveryService } from '../services/token-delivery.service'
import { resolveClientAddress } from '../utils/client-address'
import { cookieOptions } from '../utils/dependency-options'
import { checked, pinned, PinnedAll } from '../utils/settle'
import { withErrorParam } from './oauth-error-redirect'
import { OAuthService } from './oauth.service'

/** What a finished sign-in answers: the delivered body, the MFA challenge, or nothing after a redirect. */
export type OAuthSignInAnswer =
  CookieAuthResponse | BearerAuthResponse | BothAuthResponse | OAuthMfaChallengeResult | undefined

/**
 * Narrows the `OAuthService.handleCallback` return value to its MFA challenge
 * branch using the literal `mfaRequired: true` discriminant.
 */
export function isOAuthMfaChallenge(
  result: AuthResult | OAuthMfaChallengeResult
): result is OAuthMfaChallengeResult {
  return 'mfaRequired' in result && result.mfaRequired === true
}

/** The error codes RFC 6749 §4.1.2.1 defines for an authorization response that carries no code. */
const AUTHORIZATION_ERROR_CODES: ReadonlySet<string> = new Set([
  'invalid_request',
  'unauthorized_client',
  'access_denied',
  'unsupported_response_type',
  'invalid_scope',
  'server_error',
  'temporarily_unavailable'
])

/**
 * Reduces the `error` a provider sent to a value the log can carry: the code itself when RFC 6749
 * §4.1.2.1 defines it, `other` for anything else. The value arrives in a query parameter with only a
 * length bound, so it is never written as it came.
 */
function authorizationErrorCode(value: string): string {
  return AUTHORIZATION_ERROR_CODES.has(value) ? value : 'other'
}

/**
 * The part of the OAuth routes that is neither routing nor the sign-in itself. Every method answers
 * through the response it is given.
 */
@Injectable()
@PinnedAll()
export class OAuthCallbackFlow {
  /** Records provider-side refusals; never carries a token, a code, or the state. */
  private readonly logger = new Logger(OAuthCallbackFlow.name)

  constructor(
    @Inject(OAuthService) private readonly oauthService: OAuthService,
    @Inject(TokenDeliveryService) private readonly tokenDelivery: TokenDeliveryService,
    @Inject(BYMAX_AUTH_OPTIONS) private readonly options: ResolvedOptions
  ) {}

  /**
   * Finishes a sign-in the central callback started, on the host the sign-in began on.
   *
   * The browser arrives with the single-use `code` the callback minted and the `oauth_state` cookie this
   * host planted; the service checks both, and the answer is the ordinary sign-in: cookies and a redirect
   * to `successRedirectUrl` or `mfaRedirectUrl`. A refused handoff answers `auth.oauth_failed`, and
   * redirects to `errorRedirectUrl` when one is configured.
   *
   * @param code - The validated single-use code.
   * @param req - The request: its host, its `oauth_state` cookie and its address.
   * @param res - The response in passthrough mode.
   * @returns The delivered sign-in, or `undefined` after a redirect.
   */
  async handoff(code: string, req: Request, res: Response): Promise<OAuthSignInAnswer> {
    const stateCookie = this.readStateCookie(req)
    // The cookie is spent whatever the outcome, as it is at the ordinary callback.
    if (stateCookie !== undefined) this.clearStateCookie(res)
    let result: AuthResult | OAuthMfaChallengeResult
    try {
      result = await pinned(
        this.oauthService.redeemHandoff(code, req, stateCookie, {
          ip: resolveClientAddress(req),
          userAgent: String(req.headers['user-agent'] ?? '').slice(0, 512)
        })
      )
    } catch (err) {
      return this.handleCallbackFailure(res, err)
    }
    return checked(this.finishSignIn(res, req, result))
  }

  /**
   * The ordinary callback: reads and spends the state cookie, refuses a provider error or a missing code, exchanges
   * the code and delivers the sign-in. With the central callback on, the callback of that mode answers instead.
   *
   * On an `AuthException` the browser goes to `oauth.errorRedirectUrl` (when set) with `?error=<code>`; any other
   * error propagates so it surfaces to monitoring.
   *
   * @param provider - Provider name from the URL path.
   * @param query - The validated callback query.
   * @param req - The request (address, User-Agent, cookies, headers).
   * @param res - The response in passthrough mode.
   * @returns The delivered sign-in, the MFA challenge, or `undefined` after a redirect.
   */
  async callback(
    provider: string,
    query: OAuthCallbackQueryDto,
    req: Request,
    res: Response
  ): Promise<OAuthSignInAnswer> {
    // The resolver bounds the IP at 45 characters. The User-Agent is cut to 512 before it reaches
    // the consumer hook context and the session code, as in the platform controller.
    const ip = resolveClientAddress(req)
    const userAgent = String(req.headers['user-agent'] ?? '').slice(0, 512)

    const stateCookie = this.readStateCookie(req)

    // The central callback arrives on a host that never held the state cookie, so it neither reads nor clears one.
    if (this.options.oauth?.centralCallback?.enabled === true) {
      return await pinned(this.centralCallback(provider, query, req, res, { ip, userAgent }))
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
      this.clearStateCookie(res)
    }

    // The provider refused before it ever minted a code (RFC 6749 §4.1.2.1) — most often
    // because the user clicked "Cancel" at the consent screen. That is a normal outcome of a
    // normal flow, and it used to answer a raw `ValidationPipe` 400 for the missing `code`
    // instead of the configured error redirect. The provider's value is never echoed back: it
    // would otherwise be provider-chosen text landing in a URL the browser
    // follows, and the caller learns nothing from it that `oauth_failed` does not already say.
    if (query.error !== undefined) {
      return this.refuseCallback(res, query.error)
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
      return this.refuseCallback(res, undefined)
    }

    let result: AuthResult | OAuthMfaChallengeResult
    try {
      result = await pinned(
        this.exchange(provider, query.code, query.state, stateCookie, ip, userAgent, req)
      )
    } catch (err) {
      return this.handleCallbackFailure(res, err)
    }

    return this.finishSignIn(res, req, result)
  }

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

  /**
   * The callback of the central mode: resolves the sign-in and redirects the browser to the host it started on.
   * A provider that answered with an error, or without a code, spends the state and sends the browser back too.
   *
   * @param provider - Provider name from the URL path.
   * @param query - The validated callback query.
   * @param req - The request (its headers reach the service).
   * @param res - The response the redirect is issued on.
   * @param client - The address and User-Agent of the request.
   * @returns Always `undefined`: the answer is a redirect, or a thrown error.
   */
  async centralCallback(
    provider: string,
    query: OAuthCallbackQueryDto,
    req: Request,
    res: Response,
    client: { ip: string; userAgent: string }
  ): Promise<undefined> {
    if (query.error !== undefined) this.recordProviderError(query.error)
    try {
      const location = await pinned(
        this.oauthService.handleCentralCallback(
          provider,
          query.error === undefined ? query.code : undefined,
          query.state,
          { ...client, headers: req.headers as Record<string, string | string[] | undefined> }
        )
      )
      res.redirect(location)
      return undefined
    } catch (err) {
      return this.handleCallbackFailure(res, err)
    }
  }

  /**
   * Writes the event of a provider that refused before it minted a code. The value is one of the codes
   * RFC 6749 §4.1.2.1 defines or `other`; the provider is not part of the event, and `error_description`
   * is free-form prose that is never logged.
   *
   * @param error - The `error` query parameter the provider sent.
   */
  recordProviderError(error: string): void {
    logEvent(this.logger, 'AUTH_OAUTH_PROVIDER_ERROR', { error: authorizationErrorCode(error) })
  }

  /**
   * Delivers a finished sign-in: the MFA temp cookie and challenge, or the session cookies, then the configured
   * redirect or the body. Shared by the ordinary callback and the handoff.
   *
   * @param res - The response in passthrough mode.
   * @param req - The request (the delivery mode reads it).
   * @param result - The finished sign-in or the MFA challenge.
   * @returns The body, the challenge, or `undefined` after a redirect.
   */
  finishSignIn(
    res: Response,
    req: Request,
    result: AuthResult | OAuthMfaChallengeResult
  ): OAuthSignInAnswer {
    // MFA branch — issue the temp token cookie and either redirect or return JSON.
    if (isOAuthMfaChallenge(result)) {
      this.setMfaTempCookie(res, result.mfaTempToken)

      const mfaRedirectUrl = this.options.oauth?.mfaRedirectUrl
      if (mfaRedirectUrl !== undefined) {
        res.redirect(mfaRedirectUrl)
        return undefined
      }
      // SPA path: return the temp token in the body so the client can drive
      // the challenge flow client-side (e.g. read it back from the cookie or
      // pass it through sessionStorage to the MFA challenge form).
      return { mfaRequired: true, mfaTempToken: result.mfaTempToken }
    }

    const body = this.tokenDelivery.deliverAuthResponse(res, result, req)

    // When successRedirectUrl is configured, follow up the cookie-setting
    // response with a 302 to that URL. Returning undefined keeps Nest from
    // serialising a body — the redirect headers carry the full response.
    const redirectUrl = this.options.oauth?.successRedirectUrl
    if (redirectUrl !== undefined) {
      res.redirect(redirectUrl)
      return undefined
    }

    return body
  }

  /**
   * Routes a failed callback to the configured error redirect, or rethrows.
   *
   * Only an `AuthException` becomes a redirect — a programmer or infrastructure error
   * propagates so monitoring tooling surfaces it. Without that guard the error redirect would
   * swallow real bugs behind a tidy `?error=oauth_failed`.
   *
   * Shared by the ways a callback fails: the provider's own error response, and an
   * exception out of the service. One path means one policy — the redirect, the status,
   * and the code cannot drift between them.
   *
   * @param res - The response the redirect is issued on.
   * @param err - What the callback threw.
   * @returns `undefined` after a redirect; otherwise the error is rethrown.
   */
  handleCallbackFailure(res: Response, err: unknown): undefined {
    if (err instanceof AuthException && this.options.oauth?.errorRedirectUrl !== undefined) {
      res.redirect(withErrorParam(this.options.oauth.errorRedirectUrl, err))
      return undefined
    }
    throw err
  }

  /**
   * A callback that carried an error or no code: records the provider's error when there is one and
   * answers `auth.oauth_failed` through {@link handleCallbackFailure}.
   *
   * @param res - The response the redirect is issued on.
   * @param error - The `error` query parameter, when the provider sent one.
   * @returns `undefined` after a redirect; otherwise the error is rethrown.
   */
  refuseCallback(res: Response, error: string | undefined): undefined {
    if (error !== undefined) this.recordProviderError(error)
    return this.handleCallbackFailure(res, new AuthException(AUTH_ERROR_CODES.OAUTH_FAILED))
  }

  /**
   * Reads the `oauth_state` cookie planted by {@link OAuthService.initiateOAuth}.
   *
   * Returns `undefined` when the browser sent no cookie, when `cookie-parser` is not mounted,
   * or when the value is absent or empty. The service treats all of those the same as a
   * mismatch — a callback that cannot prove it belongs to this browser is refused.
   *
   * @param req - The incoming request.
   * @returns The cookie value, or `undefined`.
   */
  readStateCookie(req: Request): string | undefined {
    const cookies = req.cookies as { oauth_state?: unknown } | undefined
    if (cookies === undefined) return undefined
    const { oauth_state: value } = cookies
    return typeof value === 'string' && value.length > 0 ? value : undefined
  }

  /**
   * Clears the `oauth_state` cookie once its callback has been handled.
   *
   * The attributes must match those used to plant it in
   * {@link OAuthService.initiateOAuth} — a browser matches a deletion against name, domain,
   * and path, so a `path` of anything but `/` would leave the original cookie in place and
   * the next flow would arrive carrying a state that can no longer match.
   *
   * @param res - The response the deletion is set on.
   */
  clearStateCookie(res: Response): void {
    res.clearCookie(OAUTH_STATE_COOKIE_NAME, {
      ...cookieOptions(),
      httpOnly: true,
      secure: this.options.secureCookies,
      sameSite: OAUTH_STATE_COOKIE_SAME_SITE,
      path: '/'
    })
  }

  /**
   * Plants the short-lived `mfa_temp_token` cookie after an MFA-gated OAuth callback.
   *
   * Cookie attributes:
   * - `httpOnly`: always — the token is a bearer credential for the challenge route.
   * - `secure`: mirrors `options.secureCookies`.
   * - `sameSite`: the deployment's configured value.
   * - `path`: `options.cookies.mfaTempCookiePath`, so the browser only sends it
   *   on the challenge route. Trailing-slash semantics follow the standard
   *   RFC 6265 prefix-match.
   * - `Max-Age`: 300 seconds — exactly matches the underlying MFA temp JWT
   *   TTL (`MFA_TEMP_TOKEN_TTL_SECONDS` in `token-manager.service.ts`).
   *   Keeping the two TTLs identical avoids the failure mode where the
   *   cookie survives the JWT and the user sees `MFA_TEMP_TOKEN_INVALID`
   *   on a request that otherwise looked legitimate.
   */
  private setMfaTempCookie(res: Response, mfaTempToken: string): void {
    res.cookie(MFA_TEMP_COOKIE_NAME, mfaTempToken, {
      ...cookieOptions(),
      httpOnly: true,
      secure: this.options.secureCookies,
      sameSite: this.options.cookies.sameSite,
      path: this.options.cookies.mfaTempCookiePath,
      maxAge: MFA_TEMP_COOKIE_MAX_AGE_SECONDS * 1_000
    })
  }
}
