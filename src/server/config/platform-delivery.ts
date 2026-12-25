/**
 * @fileoverview The platform's delivery options: how they resolve and what the boot refuses.
 *
 * `platform.tokenDelivery` is `'bearer'` unless the host opts into `'cookie'`. Cookie delivery
 * moves the administrator's credentials into HttpOnly cookies, which a browser attaches to a
 * request on its own, so it is only accepted together with the origin allow-list that makes the
 * platform routes fail closed, with names that cannot collide with another cookie of the module,
 * and with paths that actually cover the routes that read the cookie. Each of those is a boot
 * error that names the options, because a browser drops a cookie it dislikes without a word.
 *
 * @layer Config
 */

import { PLATFORM_MFA_TEMP_COOKIE_NAME } from '../../shared/constants/cookie-defaults'
import { HTTP_ORIGIN_PROTOCOLS } from '../constants/http-origin-protocols'
import { MFA_TEMP_COOKIE_NAME } from '../constants/mfa-temp-cookie'
import { OAUTH_STATE_COOKIE_NAME } from '../constants/oauth-state-cookie'
import type { BymaxAuthModuleOptions } from '../interfaces/auth-module-options.interface'
import { DEFAULT_OPTIONS } from './default-options'

/** The platform group with every default applied. */
export interface ResolvedPlatformOptions {
  readonly enabled: boolean
  readonly tokenDelivery: 'bearer' | 'cookie'
  /** The second-factor policy of the platform plane. */
  readonly mfa: 'optional' | 'required'
  /** Whether every request re-reads the administrator's status. */
  readonly checkStatus: boolean
  readonly trustedOrigins: readonly string[]
  readonly cookies: {
    readonly accessTokenName: string
    readonly refreshTokenName: string
    readonly accessCookiePath: string
    readonly refreshCookiePath: string
    readonly mfaTempCookiePath: string
  }
  /** The name of the MFA temp-token cookie; fixed, never configurable. */
  readonly mfaTempCookieName: string
}

type PlatformInput = NonNullable<BymaxAuthModuleOptions['platform']>

/** The base of every platform route, as a path: `/<routePrefix>/platform`. */
function platformBase(routePrefix: string): string {
  return `/${routePrefix}/platform`.replace(/\/{2,}/g, '/')
}

/**
 * Whether a cookie `Path` is one a browser reads as written: it starts with `/` (RFC 6265 §5.2.4
 * ignores any other and uses the default path of the request instead) and has no empty segment
 * (§5.1.4 compares the raw string), a single trailing slash aside.
 */
function isAbsolutePath(path: string): boolean {
  if (!path.startsWith('/')) return false
  return path
    .slice(1)
    .split('/')
    .slice(0, -1)
    .every((segment) => segment !== '')
}

/** The non-empty segments of a path. */
function segmentsOf(path: string): string[] {
  return path.split('/').filter((segment) => segment !== '')
}

/**
 * Whether the segments of a cookie path lead a route of `route` segments (RFC 6265 §5.1.4). A path
 * that ends in `/` is matched with that slash, so it covers a route only when the route has at least
 * one more segment after it: `/x/` is not sent to `/x`. The root has no segments, so every route has
 * one more and it covers them all.
 */
function leads(cookiePath: string, segments: readonly string[], route: readonly string[]): boolean {
  const hasSlash = cookiePath.endsWith('/')
  return (
    segments.every((segment, at) => route[at] === segment) &&
    (!hasSlash || route.length > segments.length)
  )
}

/**
 * Whether a cookie scoped to `cookiePath` is sent on a request to `requestPath` (RFC 6265 §5.1.4):
 * the path is a leading run of the route's segments, so `/auth` covers `/auth/platform` and `/au` does not.
 * A path ending in `/` covers a route only if the route has at least one more segment after it, so
 * `/auth/platform/mfa/challenge/` does not cover `/auth/platform/mfa/challenge`.
 *
 * @param cookiePath - The `Path` attribute, already known to have no empty segment.
 * @param requestPath - The path of a route.
 */
function covers(cookiePath: string, requestPath: string): boolean {
  return leads(cookiePath, segmentsOf(cookiePath), segmentsOf(requestPath))
}

/**
 * Whether some mount prefix (a Nest global prefix or a version segment, which the library cannot
 * see) would make a cookie scoped to `cookiePath` cover every one of `requests`.
 *
 * The cookie path is `<mount><tail>`, and the tail has to be a leading part of the routes' common
 * path (the root never reaches here: it covers everything). A path that is longer than the common path of the routes can
 * never cover all of them whatever the mount. A tail that ends in `/` needs a segment of every route after it, as in `covers`.
 *
 * @param cookiePath - The `Path` attribute.
 * @param requests - The paths of the routes that read the cookie, without a mount prefix.
 */
function isReachableUnderSomeMount(cookiePath: string, requests: readonly string[]): boolean {
  const path = segmentsOf(cookiePath)
  const routes = requests.map(segmentsOf)
  return path.some((_, start) =>
    routes.every((route) => leads(cookiePath, path.slice(start), route))
  )
}

/**
 * Resolves the platform group: the defaults, the host's values over them, and the paths and the
 * `__Host-` default name that depend on the route prefix and on `secureCookies`.
 *
 * @param given - The platform group as the host wrote it, or `undefined`.
 * @param routePrefix - The resolved route prefix.
 * @param secure - The resolved `secureCookies`.
 * @returns The resolved group.
 */
export function resolvePlatformOptions(
  given: PlatformInput | undefined,
  routePrefix: string,
  secure: boolean
): ResolvedPlatformOptions {
  const defaults = DEFAULT_OPTIONS.platform
  const base = platformBase(routePrefix)
  const accessCookiePath = given?.cookies?.accessCookiePath ?? defaults.cookies.accessCookiePath
  const isHostPrefixed = secure && accessCookiePath === '/'
  return {
    enabled: given?.enabled ?? defaults.enabled,
    tokenDelivery: given?.tokenDelivery ?? defaults.tokenDelivery,
    mfa: given?.mfa ?? defaults.mfa,
    checkStatus: given?.checkStatus ?? defaults.checkStatus,
    trustedOrigins: [...(given?.trustedOrigins ?? defaults.trustedOrigins)],
    cookies: {
      accessTokenName:
        given?.cookies?.accessTokenName ??
        (isHostPrefixed
          ? `__Host-${defaults.cookies.accessTokenName}`
          : defaults.cookies.accessTokenName),
      refreshTokenName: given?.cookies?.refreshTokenName ?? defaults.cookies.refreshTokenName,
      accessCookiePath,
      refreshCookiePath: given?.cookies?.refreshCookiePath ?? base,
      mfaTempCookiePath: given?.cookies?.mfaTempCookiePath ?? `${base}/mfa`
    },
    mfaTempCookieName: PLATFORM_MFA_TEMP_COOKIE_NAME
  }
}

/** Throws the one error shape of this module. */
function refuse(message: string): never {
  throw new Error(`[BymaxAuthModule] ${message}`)
}

/** Refuses a platform cookie name that another platform cookie, or any other cookie of the module, already has. */
function assertDistinctNames(
  named: Readonly<Record<string, string>>,
  taken: Readonly<Record<string, string>>
): void {
  const seen = new Map<string, string>()
  for (const [option, name] of Object.entries(named)) {
    const other = seen.get(name)
    if (other !== undefined)
      refuse(`${option} is '${name}', the same as ${other}. Give each cookie its own name.`)
    seen.set(name, option)
    for (const [owner, takenName] of Object.entries(taken)) {
      if (takenName === name) {
        refuse(
          `${option} is '${name}', the same as ${owner}. A platform cookie must not share a name with any other cookie of the module.`
        )
      }
    }
  }
}

/** Refuses a cookie path that would keep the browser from sending the cookie to a route that reads it. */
function assertPathsCover(resolved: ResolvedPlatformOptions, base: string): void {
  const routes: [string, string, readonly string[]][] = [
    [
      'platform.cookies.accessCookiePath',
      resolved.cookies.accessCookiePath,
      [`${base}/me`, `${base}/logout`, `${base}/sessions`, `${base}/mfa/setup`]
    ],
    [
      'platform.cookies.refreshCookiePath',
      resolved.cookies.refreshCookiePath,
      [`${base}/refresh`, `${base}/logout`]
    ],
    [
      'platform.cookies.mfaTempCookiePath',
      resolved.cookies.mfaTempCookiePath,
      [`${base}/mfa/challenge`]
    ]
  ]
  for (const [option, path, requests] of routes) {
    if (!isAbsolutePath(path)) {
      refuse(
        `${option} is '${path}', which is not an absolute path with no empty segment. A browser ignores a Path that does not start with '/' and compares the rest as written, so the cookie would not reach the routes that read it. Write it like '${base}'.`
      )
    }
    const missed = requests.find((request) => !covers(path, request))
    if (missed !== undefined && !isReachableUnderSomeMount(path, requests)) {
      refuse(
        `${option} is '${path}', which does not reach into '${missed}'. The browser would not send the cookie there. Use '${base}', or a path that contains it; under a global prefix or a version segment, write the whole path, such as '/api${base}'. A path that is only the prefix, such as '/api', is refused: the library cannot see the prefix, so it cannot tell that path from a mistake.`
      )
    }
  }
}

/**
 * Refuses a platform delivery configuration that would not work or would not be safe.
 *
 * @param given - The options as the host wrote them.
 * @param resolved - The resolved platform group.
 * @param dashboardNames - The names of the dashboard cookies, resolved.
 * @param routePrefix - The resolved route prefix.
 * @param secure - The resolved `secureCookies`.
 * @throws {Error} Naming the options that conflict.
 */
export function validatePlatformDelivery(
  given: PlatformInput | undefined,
  resolved: ResolvedPlatformOptions,
  dashboardNames: Readonly<Record<string, string>>,
  routePrefix: string,
  secure: boolean
): void {
  if (given?.tokenDelivery !== undefined && !resolved.enabled) {
    refuse(
      `platform.tokenDelivery is set but platform.enabled is not true. ` +
        `Set platform.enabled to true, or remove platform.tokenDelivery.`
    )
  }
  if (resolved.tokenDelivery !== 'cookie') return

  if (resolved.trustedOrigins.length === 0) {
    refuse(
      `platform.tokenDelivery is 'cookie' but platform.trustedOrigins is empty. Cookie delivery ` +
        `requires the origins allowed to call the platform routes, for example ` +
        `['https://admin.example.com'].`
    )
  }
  resolved.trustedOrigins.forEach((entry, at) => assertOrigin(entry, at))

  const named: Record<string, string> = {
    'platform.cookies.accessTokenName': resolved.cookies.accessTokenName,
    'platform.cookies.refreshTokenName': resolved.cookies.refreshTokenName
  }
  const taken: Record<string, string> = {
    ...dashboardNames,
    'the MFA temp-token cookie of the dashboard': MFA_TEMP_COOKIE_NAME,
    'the MFA temp-token cookie of the platform': resolved.mfaTempCookieName,
    'the OAuth state cookie': OAUTH_STATE_COOKIE_NAME
  }
  assertDistinctNames(named, taken)
  assertPathsCover(resolved, platformBase(routePrefix))
  assertPrefixes(named, resolved, secure)
}

/**
 * Requires an entry of `platform.trustedOrigins` to be a bare http(s) origin, as `Origin` is
 * written. The entry is named by position: it can carry credentials and a boot error is logged.
 */
function assertOrigin(entry: string, at: number): void {
  const url = URL.canParse(entry) ? new URL(entry) : undefined
  const isHttp =
    url !== undefined && HTTP_ORIGIN_PROTOCOLS.has(url.protocol) && !entry.includes('*')
  if (!isHttp || url.origin !== entry) {
    refuse(
      `platform.trustedOrigins entry at position ${at} is not an origin. Write the scheme, host and non-default port only, such as 'https://admin.example.com'.`
    )
  }
}

/** Refuses a `__Host-` or `__Secure-` name whose attributes the browser would reject without a word. */
function assertPrefixes(
  named: Readonly<Record<string, string>>,
  resolved: ResolvedPlatformOptions,
  secure: boolean
): void {
  const paths: Record<string, string> = {
    'platform.cookies.accessTokenName': resolved.cookies.accessCookiePath,
    'platform.cookies.refreshTokenName': resolved.cookies.refreshCookiePath
  }
  for (const [option, name] of Object.entries(named)) {
    const path = paths[option] as string
    if (name.startsWith('__Host-') && (!secure || path !== '/')) {
      refuse(
        `${option} is '${name}' but the __Host- prefix requires secureCookies: true and Path=/ (this cookie uses '${path}'). A browser silently drops a cookie that breaks the prefix.`
      )
    }
    if (name.startsWith('__Secure-') && !secure) {
      refuse(
        `${option} is '${name}' but the __Secure- prefix requires secureCookies: true. A browser silently drops a cookie that breaks the prefix.`
      )
    }
  }
}

/**
 * Resolves the platform group from the options as the host wrote them, and refuses a delivery
 * configuration that would not work.
 *
 * @param options - The options, after the unset keys were dropped.
 * @param secure - The resolved `secureCookies`.
 * @returns The resolved platform group.
 * @throws {Error} Naming the options that conflict.
 */
export function resolvePlatformDelivery(
  options: BymaxAuthModuleOptions,
  secure: boolean
): ResolvedPlatformOptions {
  const routePrefix = options.routePrefix ?? DEFAULT_OPTIONS.routePrefix
  const resolved = resolvePlatformOptions(options.platform, routePrefix, secure)
  const dashboard = { ...DEFAULT_OPTIONS.cookies, ...options.cookies }
  validatePlatformDelivery(
    options.platform,
    resolved,
    {
      'cookies.accessTokenName': dashboard.accessTokenName,
      'cookies.refreshTokenName': dashboard.refreshTokenName,
      'cookies.sessionSignalName': dashboard.sessionSignalName
    },
    routePrefix,
    secure
  )
  return resolved
}
