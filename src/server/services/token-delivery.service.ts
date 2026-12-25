import { Inject, Injectable } from '@nestjs/common'
import type { CookieOptions, Request, Response } from 'express'

import type { RegisterResult } from '../../shared/types/auth-result.types'
import type { CodeDelivery } from '../../shared/types/code-delivery.types'
import { BYMAX_AUTH_OPTIONS } from '../bymax-auth.constants'
import type { ResolvedOptions } from '../config/resolved-options'
import { AUTH_ERROR_CODES } from '../errors/auth-error-codes'
import { AuthException } from '../errors/auth-exception'
import type {
  AuthResult,
  MfaChallengeResult,
  PlatformAuthResult
} from '../interfaces/auth-result.interface'
import { cookieOptions } from '../utils/dependency-options'
import { isMfaEnrollmentRequired } from '../utils/platform-mfa-policy'
import {
  clearPlatformMfaTempCookie,
  clearPlatformSessionCookies,
  readPlatformCookie,
  setPlatformMfaTempCookie,
  setPlatformSessionCookies
} from './platform-cookies'

/** Hostname validation — allows only alphanumeric, dots, and hyphens. */
const HOSTNAME_RE = /^[a-z0-9.-]+$/i

/** Longest refresh token a request body may carry; the wire contract's opaque-token bound. */
export const REFRESH_TOKEN_MAX_LENGTH = 2048

/**
 * Auth response for cookie mode — tokens delivered via HttpOnly cookies.
 * The response body contains only the user object.
 */
export interface CookieAuthResponse {
  user: AuthResult['user']
}

/**
 * Auth response for bearer mode — tokens delivered in the response body.
 */
export interface BearerAuthResponse {
  user: AuthResult['user']
  accessToken: string
  refreshToken: string
}

/**
 * Auth response for both mode — tokens in body AND cookies.
 */
export interface BothAuthResponse extends BearerAuthResponse {}

/**
 * The answer of a registration: the auth response of the configured mode, with the delivery of
 * the first verification code when the server requires a verified address.
 */
export type RegistrationResponse = (CookieAuthResponse | BearerAuthResponse | BothAuthResponse) & {
  readonly emailVerification?: CodeDelivery
}

/**
 * Auth response for platform administrator sessions.
 *
 * The body of a platform login or refresh in `platform.tokenDelivery: 'bearer'`. In
 * `'cookie'` the tokens travel in cookies and the body carries the admin only. The `rawRefreshToken`
 * field is renamed to `refreshToken` in this response to keep internal naming
 * conventions out of the serialised HTTP response.
 */
export interface PlatformBearerAuthResponse {
  admin: PlatformAuthResult['admin']
  accessToken: string
  refreshToken: string
  /**
   * `true` when `platform.mfa` is `'required'` and the administrator has not enrolled, so the
   * client sends them to enrolment instead of the console. Computed from the current option and
   * account, never carried in a token.
   */
  mfaEnrollmentRequired: boolean
}

/**
 * Body of a platform login, MFA challenge or refresh answer in cookie delivery: the administrator
 * only. The tokens travel in HttpOnly cookies and never in the body.
 */
export interface PlatformCookieAuthResponse {
  admin: PlatformAuthResult['admin']
  /** As on {@link PlatformBearerAuthResponse}. */
  mfaEnrollmentRequired: boolean
}

/**
 * Body of a platform login that needs a second factor in cookie delivery. The temp token travels
 * in an HttpOnly cookie scoped to the challenge route and never in the body.
 */
export interface PlatformCookieMfaRequiredResponse {
  mfaRequired: true
}

/**
 * Manages token delivery and extraction for all three delivery modes.
 *
 * @remarks
 * The library supports three token delivery modes (configured via
 * `tokenDelivery` in module options):
 *
 * - `'cookie'`: Tokens are set as HttpOnly cookies. The response body contains
 *   only the user object. This is the default and recommended mode.
 * - `'bearer'`: Tokens are returned in the JSON response body. No cookies are
 *   set. Use this for mobile/native clients or SPA with cross-origin APIs.
 * - `'both'`: Tokens are set as cookies AND returned in the response body.
 *
 * Cookie security: HttpOnly, Secure (production). The access and session-signal cookies follow
 * `cookies.sameSite`; the refresh cookie is SameSite=Strict unless `none` is configured.
 * Refresh cookies use the configured `cookies.refreshCookiePath`.
 *
 * @layer Service
 */
@Injectable()
export class TokenDeliveryService {
  constructor(@Inject(BYMAX_AUTH_OPTIONS) private readonly options: ResolvedOptions) {}

  // ---------------------------------------------------------------------------
  // Deliver
  // ---------------------------------------------------------------------------

  /**
   * Delivers an auth response (tokens + user) based on the configured mode.
   *
   * @param res - Express response object (passthrough mode — do not call `res.json()`).
   * @param authResult - Tokens and user from a successful login or token issuance.
   * @param req - Incoming request (used to resolve cookie domain when `resolveDomains` is configured).
   * @returns The response body to be returned by the controller.
   */
  deliverAuthResponse(
    res: Response,
    authResult: AuthResult,
    req?: Request
  ): CookieAuthResponse | BearerAuthResponse | BothAuthResponse {
    const { user, accessToken, rawRefreshToken } = authResult
    const mode = this.options.tokenDelivery

    if (mode === 'cookie' || mode === 'both') {
      const domains = this.resolveCookieDomains(req)
      for (const domain of domains) {
        this.setAuthCookies(res, accessToken, rawRefreshToken, domain)
      }
      if (domains.length === 0) {
        this.setAuthCookies(res, accessToken, rawRefreshToken, undefined)
      }
    }

    if (mode === 'bearer') {
      return { user, accessToken, refreshToken: rawRefreshToken }
    }

    if (mode === 'both') {
      return { user, accessToken, refreshToken: rawRefreshToken }
    }

    return { user }
  }

  /**
   * Delivers the answer of a registration: {@link deliverAuthResponse}, plus the code delivery of
   * the first verification code when the result carries one.
   *
   * @param res - Express response object (passthrough mode — do not call `res.json()`).
   * @param authResult - Tokens and user of the new account.
   * @param req - Incoming request (used to resolve cookie domain when `resolveDomains` is configured).
   * @returns The response body to be returned by the controller.
   */
  deliverRegistrationResponse(
    res: Response,
    authResult: AuthResult & Pick<RegisterResult, 'emailVerification'>,
    req?: Request
  ): RegistrationResponse {
    const body = this.deliverAuthResponse(res, authResult, req)
    const { emailVerification } = authResult
    return emailVerification === undefined ? body : { ...body, emailVerification }
  }

  /**
   * Delivers a token-refresh response based on the configured mode.
   *
   * Delegates to {@link deliverAuthResponse} — refresh responses use the same
   * cookie-setting and body-construction logic as login responses. The separation
   * exists to provide a semantically distinct call site in refresh controllers,
   * making it clear whether a request is an initial login or a token rotation.
   *
   * @param res - Express response object.
   * @param authResult - New tokens from a successful refresh operation.
   * @param req - Incoming request (used to resolve cookie domain).
   * @returns The response body to be returned by the controller.
   */
  deliverRefreshResponse(
    res: Response,
    authResult: AuthResult,
    req?: Request
  ): CookieAuthResponse | BearerAuthResponse | BothAuthResponse {
    return this.deliverAuthResponse(res, authResult, req)
  }

  /**
   * Delivers an auth response for a platform administrator session in bearer delivery
   * (`platform.tokenDelivery: 'bearer'`, the default): `admin`, `accessToken` and `refreshToken`
   * in the body. Cookie delivery goes through {@link deliverPlatformCookieResponse}.
   *
   * @param result - Tokens and admin record from a successful platform login or MFA challenge.
   * @returns Bearer response with tokens in the body.
   */
  deliverPlatformAuthResponse(result: PlatformAuthResult): PlatformBearerAuthResponse {
    return {
      admin: result.admin,
      accessToken: result.accessToken,
      // Rename rawRefreshToken → refreshToken so internal naming conventions
      // do not leak into the serialised HTTP response shape.
      refreshToken: result.rawRefreshToken,
      mfaEnrollmentRequired: isMfaEnrollmentRequired(
        this.options.platform.mfa,
        result.admin.mfaEnabled
      )
    }
  }

  // ---------------------------------------------------------------------------
  // Extract
  // ---------------------------------------------------------------------------

  /**
   * Extracts the access token from an incoming request.
   *
   * - `'cookie'`: reads access token cookie (name from `cookies.accessTokenName`)
   * - `'bearer'`: reads `Authorization: Bearer <token>` header
   * - `'both'`: cookie first, then Authorization header
   *
   * @param req - Incoming Express request.
   * @returns The raw access token string, or `undefined` if not found.
   */
  extractAccessToken(req: Request): string | undefined {
    const mode = this.options.tokenDelivery
    const cookieName = this.options.cookies.accessTokenName

    if (mode === 'cookie') {
      return this.readCookie(req, cookieName)
    }

    if (mode === 'bearer') {
      return this.readBearerHeader(req)
    }

    // both — cookie first, then header
    return this.readCookie(req, cookieName) ?? this.readBearerHeader(req)
  }

  /**
   * Extracts the platform administrator access token from an incoming request.
   *
   * The platform plane has its own delivery, `platform.tokenDelivery`, independent of the
   * dashboard's `tokenDelivery`: in `'bearer'` (the default) the token is the
   * `Authorization: Bearer <token>` header; in `'cookie'` it is the access cookie alone and the
   * header is ignored.
   *
   * @param req - Incoming Express request.
   * @returns The raw access token string, or `undefined` if not found.
   */
  extractPlatformAccessToken(req: Request): string | undefined {
    const cookies = this.platformCookieNames()
    return cookies === undefined
      ? this.readBearerHeader(req)
      : readPlatformCookie(req, cookies.accessTokenName)
  }

  /**
   * Extracts the platform administrator refresh token from an incoming request.
   *
   * In `platform.tokenDelivery: 'bearer'` (the default) the token is `req.body.refreshToken`; in
   * `'cookie'` it is the refresh cookie alone and the body is ignored.
   *
   * @param req - Incoming Express request.
   * @returns The raw refresh token string, or `undefined` if not found.
   */
  extractPlatformRefreshToken(req: Request): string | undefined {
    const cookies = this.platformCookieNames()
    if (cookies === undefined) return this.readBodyRefresh(req)
    const value = readPlatformCookie(req, cookies.refreshTokenName)
    return value !== undefined && value.length <= REFRESH_TOKEN_MAX_LENGTH ? value : undefined
  }

  /**
   * Reads the platform MFA temp token from its cookie. Cookie delivery only: the body is never read.
   *
   * @param req - Incoming Express request.
   * @returns The temp token, or `undefined` when the cookie is absent.
   */
  extractPlatformMfaTempToken(req: Request): string | undefined {
    return readPlatformCookie(req, this.options.platform.mfaTempCookieName)
  }

  /**
   * Delivers a platform session in cookie delivery: both cookies are set and the body names the
   * administrator only.
   *
   * @param res - Express response.
   * @param result - Tokens and admin record from a successful platform login, challenge or refresh.
   * @returns The response body.
   */
  deliverPlatformCookieResponse(
    res: Response,
    result: PlatformAuthResult
  ): PlatformCookieAuthResponse {
    setPlatformSessionCookies(res, this.options, result.accessToken, result.rawRefreshToken)
    return {
      admin: result.admin,
      mfaEnrollmentRequired: isMfaEnrollmentRequired(
        this.options.platform.mfa,
        result.admin.mfaEnabled
      )
    }
  }

  /**
   * Delivers a platform MFA challenge in cookie delivery: the temp token goes into its cookie.
   *
   * @param res - Express response.
   * @param challenge - The challenge a login with a second factor produced.
   * @returns The response body.
   */
  deliverPlatformMfaChallenge(
    res: Response,
    challenge: MfaChallengeResult
  ): PlatformCookieMfaRequiredResponse {
    setPlatformMfaTempCookie(res, this.options, challenge.mfaTempToken)
    return { mfaRequired: true }
  }

  /**
   * Clears the platform access and refresh cookies.
   *
   * @param res - Express response.
   */
  clearPlatformSession(res: Response): void {
    clearPlatformSessionCookies(res, this.options)
  }

  /**
   * Clears the platform MFA temp-token cookie.
   *
   * @param res - Express response.
   */
  clearPlatformMfaTemp(res: Response): void {
    clearPlatformMfaTempCookie(res, this.options)
  }

  /**
   * Extracts the refresh token from an incoming request.
   *
   * - `'cookie'`: reads refresh token cookie (name from `cookies.refreshTokenName`)
   * - `'bearer'`: reads `req.body.refreshToken`
   * - `'both'`: cookie first, then body
   *
   * @param req - Incoming Express request.
   * @returns The raw refresh token string, or `undefined` if not found.
   */
  extractRefreshToken(req: Request): string | undefined {
    return this.readRefreshToken(req, false)
  }

  /**
   * Extracts the refresh token for a logout. It reads as {@link extractRefreshToken} does, except
   * that a cookie over the bound is no token: logout is the way out of a browser holding such a
   * cookie, so it must answer as it does for any unusable token and clear the auth cookies, not
   * refuse. A body value over the bound is still refused.
   *
   * @param req - Incoming Express request.
   * @returns The raw refresh token string, or `undefined` if not found.
   */
  extractLogoutRefreshToken(req: Request): string | undefined {
    return this.readRefreshToken(req, true)
  }

  private readRefreshToken(req: Request, discardOversizeCookie: boolean): string | undefined {
    const mode = this.options.tokenDelivery
    const cookieName = this.options.cookies.refreshTokenName

    if (mode === 'cookie') {
      return this.readRefreshCookie(req, cookieName, discardOversizeCookie)
    }

    if (mode === 'bearer') {
      return this.readBodyRefresh(req)
    }

    // both — cookie first, then body
    return (
      this.readRefreshCookie(req, cookieName, discardOversizeCookie) ?? this.readBodyRefresh(req)
    )
  }

  // ---------------------------------------------------------------------------
  // Clear session
  // ---------------------------------------------------------------------------

  /**
   * Clears all auth cookies on the resolved domains.
   *
   * In `'bearer'` mode this is a no-op — no cookies were set.
   *
   * @param res - Express response object.
   * @param req - Incoming request (used to resolve cookie domain).
   */
  clearAuthSession(res: Response, req?: Request): void {
    if (this.options.tokenDelivery === 'bearer') return

    const domains = this.resolveCookieDomains(req)
    const clearOn: (string | undefined)[] = domains.length > 0 ? domains : [undefined]

    for (const domain of clearOn) {
      const cookieOpts = this.baseCookieOptions(domain)
      res.clearCookie(this.options.cookies.accessTokenName, cookieOpts)
      res.clearCookie(this.options.cookies.refreshTokenName, {
        ...cookieOpts,
        sameSite: this.refreshSameSite(),
        path: this.options.cookies.refreshCookiePath
      })
      res.clearCookie(this.options.cookies.sessionSignalName, {
        ...cookieOpts,
        httpOnly: false
      })
    }
  }

  // ---------------------------------------------------------------------------
  // Domain resolution
  // ---------------------------------------------------------------------------

  /**
   * Resolves cookie domains for the current request.
   *
   * With no `cookies.resolveDomains` configured the answer is empty, and an empty answer means
   * **no `Domain` attribute** — a host-only cookie, which is what a session cookie should be.
   * A cookie that carries `Domain=app.example.com` is sent to every subdomain of that name
   * (RFC 6265 §5.2.3), so deriving the attribute from the request host would silently hand the
   * session to a marketing site, a user-content host, or a stale DNS record that someone else
   * now answers for. Sharing across subdomains is a deliberate deployment decision, and
   * `resolveDomains` is where it is made; `rust-auth` is host-only for the same reason.
   *
   * @param req - Incoming request (may be undefined in non-HTTP contexts).
   * @returns Array of domain strings for cookie attributes. Empty array means
   *   "use no explicit domain attribute".
   */
  resolveCookieDomains(req?: Request): string[] {
    if (this.options.cookies.resolveDomains && req) {
      const hostname = this.extractDomain(req) ?? ''
      return this.options.cookies.resolveDomains(hostname)
    }
    return []
  }

  /**
   * Extracts a safe cookie domain from the request hostname.
   *
   * Validates the hostname against `HOSTNAME_RE` to reject injection attempts
   * (e.g. `Host: evil.com; Path=/`). Returns `undefined` when the hostname is
   * invalid or absent.
   *
   * @param req - Incoming Express request.
   * @returns Validated hostname string, or `undefined` if invalid.
   */
  extractDomain(req: Request): string | undefined {
    const hostname = req.hostname
    if (hostname && HOSTNAME_RE.test(hostname)) {
      return hostname
    }
    return undefined
  }

  // ---------------------------------------------------------------------------
  // Private helpers
  // ---------------------------------------------------------------------------

  private setAuthCookies(
    res: Response,
    accessToken: string,
    rawRefreshToken: string,
    domain: string | undefined
  ): void {
    const base = this.baseCookieOptions(domain)
    const isProd = this.options.secureCookies
    const accessMaxAge = this.options.jwt.accessCookieMaxAgeMs
    const refreshMaxAge = this.options.jwt.refreshExpiresInDays * 86_400 * 1_000

    res.cookie(this.options.cookies.accessTokenName, accessToken, {
      ...base,
      httpOnly: true,
      secure: isProd,
      maxAge: accessMaxAge
    })

    res.cookie(this.options.cookies.refreshTokenName, rawRefreshToken, {
      ...base,
      sameSite: this.refreshSameSite(),
      httpOnly: true,
      secure: isProd,
      path: this.options.cookies.refreshCookiePath,
      maxAge: refreshMaxAge
    })

    // Non-HttpOnly signal cookie: readable by client JS to detect an active
    // refresh session. Its lifetime mirrors the refresh cookie (not the access
    // cookie) so the client can still trigger a silent refresh in the window
    // after the access token expires but before the refresh session does.
    res.cookie(this.options.cookies.sessionSignalName, '1', {
      ...base,
      httpOnly: false,
      secure: isProd,
      maxAge: refreshMaxAge
    })
  }

  /**
   * `SameSite` of the refresh cookie: Strict unless the deployment is cross-site (`none`).
   *
   * Only the refresh route reads this cookie, and a browser sends it there on the app's own
   * requests; withholding it from every cross-site request costs nothing, whereas the access and
   * session-signal cookies follow `cookies.sameSite` because the OAuth return trip needs them on
   * a cross-site top-level navigation. A `none` deployment must keep `none`, or its refresh call
   * would carry no credential.
   */
  private refreshSameSite(): 'strict' | 'none' {
    return this.options.cookies.sameSite === 'none' ? 'none' : 'strict'
  }

  /** Returns base Set-Cookie options for auth cookies, optionally scoped to a domain. */
  private baseCookieOptions(domain: string | undefined): CookieOptions {
    return cookieOptions({
      sameSite: this.options.cookies.sameSite,
      ...(domain ? { domain } : {})
    })
  }

  /** The platform cookie names in cookie delivery, `undefined` in bearer delivery. */
  private platformCookieNames(): ResolvedOptions['platform']['cookies'] | undefined {
    const platform: ResolvedOptions['platform'] | undefined = this.options.platform
    return platform?.tokenDelivery === 'cookie' ? platform.cookies : undefined
  }

  /** Reads the value of the cookie identified by `name` from the request. */
  private readCookie(req: Request, name: string): string | undefined {
    const bag: unknown = req.cookies
    const value: unknown =
      typeof bag === 'object' && bag !== null ? Reflect.get(bag, name) : undefined
    return typeof value === 'string' ? value : undefined
  }

  /** Reads the access token from the Authorization Bearer header. */
  private readBearerHeader(req: Request): string | undefined {
    const auth = req.headers['authorization']
    if (typeof auth !== 'string') return undefined
    // trim() + split(/\s+/) handles extra surrounding whitespace and multi-space separators
    // (e.g. "Bearer  token" with two spaces) that would cause split(' ') to produce 3 parts.
    const parts = auth.trim().split(/\s+/)
    if (parts.length !== 2 || parts[0]?.toLowerCase() !== 'bearer') return undefined
    return parts[1]
  }

  /**
   * Reads the refresh token from the request body field.
   *
   * An omitted field and JSON `null` both mean "no token". Any other value that is not a string
   * of 1 to {@link REFRESH_TOKEN_MAX_LENGTH} characters is a malformed request, not a missing
   * token, and is refused before any caller acts on it.
   *
   * @throws {@link AuthException} `VALIDATION` when the field is present and malformed.
   */
  private readBodyRefresh(req: Request): string | undefined {
    const body = req.body as Record<string, unknown> | undefined
    const value = body?.['refreshToken']
    if (value === undefined || value === null) return undefined
    if (
      typeof value !== 'string' ||
      value.length === 0 ||
      value.length > REFRESH_TOKEN_MAX_LENGTH
    ) {
      throw malformedRefreshToken()
    }
    return value
  }

  /**
   * Reads the refresh cookie. A value over the bound is refused like a body value over it: no
   * token this library mints is longer, so it can only be junk, and it must not reach the store.
   * `discardOversize` reads it as absent instead. An empty cookie is returned unchanged; callers
   * treat it as no token.
   */
  private readRefreshCookie(
    req: Request,
    name: string,
    discardOversize: boolean
  ): string | undefined {
    const value = this.readCookie(req, name)
    if (value === undefined || value.length <= REFRESH_TOKEN_MAX_LENGTH) return value
    if (discardOversize) return undefined
    throw malformedRefreshToken()
  }
}

/** The 400 for a refresh token that is present but cannot be one. */
function malformedRefreshToken(): AuthException {
  return new AuthException(AUTH_ERROR_CODES.VALIDATION, [
    {
      field: 'refreshToken',
      message: `refreshToken must be a string of 1 to ${REFRESH_TOKEN_MAX_LENGTH} characters`
    }
  ])
}
