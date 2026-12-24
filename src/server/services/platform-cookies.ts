/**
 * @fileoverview The platform plane's cookies: how they are set, cleared and read.
 *
 * The three cookies (access, refresh, MFA temp token) are HttpOnly, `SameSite=Strict` and host-only.
 * A clear repeats the exact name, path and attributes of the set, because a browser matches a cookie
 * by name, domain and path and ignores a clear that differs in any of them.
 *
 * @layer Service
 */

import type { CookieOptions, Request, Response } from 'express'

import type { ResolvedOptions } from '../config/resolved-options'
import { cookieOptions } from '../utils/dependency-options'

const MS_PER_DAY = 86_400_000

/** The lifetime of the MFA temp-token cookie, in milliseconds: the temp token's own five minutes. */
export const PLATFORM_MFA_TEMP_COOKIE_MAX_AGE_MS = 300_000

/** The attributes every platform cookie shares: HttpOnly, `Secure` as configured, `SameSite=Strict`. */
function base(options: ResolvedOptions, path: string): CookieOptions {
  return cookieOptions({
    httpOnly: true,
    secure: options.secureCookies,
    sameSite: 'strict',
    path
  })
}

/**
 * The lifetime of the refresh cookie: the refresh lifetime, capped by the absolute session lifetime
 * when that cap is on. A cap of `0` switches the cap off, so the cookie then lives the refresh
 * lifetime; taking the minimum with `0` would send `Max-Age=0` and the browser would drop the cookie.
 */
function refreshMaxAgeMs(options: ResolvedOptions): number {
  const { refreshExpiresInDays, absoluteSessionLifetimeDays } = options.jwt
  const days =
    absoluteSessionLifetimeDays > 0
      ? Math.min(refreshExpiresInDays, absoluteSessionLifetimeDays)
      : refreshExpiresInDays
  return days * MS_PER_DAY
}

/**
 * Sets the access and refresh cookies of a platform session.
 *
 * @param res - The response.
 * @param options - The resolved options.
 * @param accessToken - The access token.
 * @param rawRefreshToken - The raw refresh token.
 */
export function setPlatformSessionCookies(
  res: Response,
  options: ResolvedOptions,
  accessToken: string,
  rawRefreshToken: string
): void {
  const { cookies } = options.platform
  res.cookie(cookies.accessTokenName, accessToken, {
    ...base(options, cookies.accessCookiePath),
    maxAge: options.jwt.accessCookieMaxAgeMs
  })
  res.cookie(cookies.refreshTokenName, rawRefreshToken, {
    ...base(options, cookies.refreshCookiePath),
    maxAge: refreshMaxAgeMs(options)
  })
}

/**
 * Sets the MFA temp-token cookie, scoped to the challenge route.
 *
 * @param res - The response.
 * @param options - The resolved options.
 * @param mfaTempToken - The temp token.
 */
export function setPlatformMfaTempCookie(
  res: Response,
  options: ResolvedOptions,
  mfaTempToken: string
): void {
  res.cookie(options.platform.mfaTempCookieName, mfaTempToken, {
    ...base(options, options.platform.cookies.mfaTempCookiePath),
    maxAge: PLATFORM_MFA_TEMP_COOKIE_MAX_AGE_MS
  })
}

/**
 * Clears the access and refresh cookies.
 *
 * @param res - The response.
 * @param options - The resolved options.
 */
export function clearPlatformSessionCookies(res: Response, options: ResolvedOptions): void {
  const { cookies } = options.platform
  res.clearCookie(cookies.accessTokenName, { ...base(options, cookies.accessCookiePath) })
  res.clearCookie(cookies.refreshTokenName, { ...base(options, cookies.refreshCookiePath) })
}

/**
 * Clears the MFA temp-token cookie.
 *
 * @param res - The response.
 * @param options - The resolved options.
 */
export function clearPlatformMfaTempCookie(res: Response, options: ResolvedOptions): void {
  res.clearCookie(options.platform.mfaTempCookieName, {
    ...base(options, options.platform.cookies.mfaTempCookiePath)
  })
}

/**
 * Reads one cookie as a string.
 *
 * @param req - The request.
 * @param name - The cookie name.
 * @returns The value, or `undefined` when `cookie-parser` did not run or the cookie is absent or not a string.
 */
export function readPlatformCookie(req: Request, name: string): string | undefined {
  const bag: unknown = req.cookies
  const value: unknown =
    typeof bag === 'object' && bag !== null ? Reflect.get(bag, name) : undefined
  return typeof value === 'string' ? value : undefined
}
