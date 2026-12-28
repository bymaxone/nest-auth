/**
 * @fileoverview The boot rules of `oauth.centralCallback`, and the resolved block the services read.
 *
 * @layer Config
 */

import { AUTH_OAUTH_ROUTES } from '../../shared/constants/routes'
import type { BymaxAuthModuleOptions } from '../interfaces/auth-module-options.interface'
import type {
  OAuthCentralCallbackOptions,
  OAuthOptions
} from '../interfaces/oauth-options.interface'
import { parseAllowedHost } from '../utils/allowed-host'
import { URLOf } from '../utils/captured-builtins'
import { DEFAULT_OPTIONS } from './default-options'
import { describeReceived } from './describe-received'
import { OAUTH_NON_PROVIDER_KEYS } from './oauth-id-token-options'

/** The block as the services read it: the mode, a list they own and a lifetime that is always set. */
export interface ResolvedCentralCallback {
  readonly enabled: boolean
  readonly allowedHosts: readonly string[]
  readonly isAllowedHost?: (host: string) => boolean | Promise<boolean>
  readonly handoffTtlSeconds: number
  /** The whole public path of the handoff route on the originating hosts: the host's `handoffPath`, else `/<routePrefix>/oauth/handoff`. */
  readonly handoffPath: string
}

/** The lifetime of a handoff code when the host sets none. */
export const DEFAULT_HANDOFF_TTL_SECONDS = 60

/** The path of `route` under the route prefix, with runs of slashes collapsed. */
function underPrefix(routePrefix: string, route: string): string {
  return `/${routePrefix}/${route}`.replace(/\/{2,}/g, '/')
}

/** The three redirect addresses the mode holds to paths. */
const REDIRECT_KEYS = ['successRedirectUrl', 'mfaRedirectUrl', 'errorRedirectUrl'] as const

/**
 * Whether the value is a path with one leading slash. A second slash, a backslash, a control character or a space in front would
 * make a browser read the address as another host (`//host`, `/\host`, `/<tab>/host`).
 */
function isPathOnly(value: string): boolean {
  if (!value.startsWith('/')) return false
  const rest = value.slice(1)
  if (rest.startsWith('/') || rest.charCodeAt(0) <= 0x20) return false
  const plain = ![...rest].some((char) => {
    const code = char.charCodeAt(0)
    return code < 0x20 || code === 0x7f || char === '\\'
  })
  // Dot segments and their escapes collapse when the address is parsed: `/..//host` resolves to `//host`.
  return plain && !new URLOf(value, 'http://placeholder.invalid').pathname.startsWith('//')
}

/**
 * Refuses a configuration the mode cannot run safely: a redirect address that is not a path, a delivery that
 * issues no cookie, providers that redirect to different hosts, and no way to say which hosts are allowed.
 *
 * @param userOptions - The user-supplied options, already checked for shape.
 * @throws {Error} Naming the option, when the mode is on and a rule fails.
 */
export function validateOAuthCentralCallback(userOptions: BymaxAuthModuleOptions): void {
  const central = userOptions.oauth?.centralCallback
  if (central === undefined) return
  if (central.isAllowedHost !== undefined && typeof central.isAllowedHost !== 'function') {
    throw new Error(
      `[BymaxAuthModule] oauth.centralCallback.isAllowedHost must be a function ` +
        `(received ${describeReceived(central.isAllowedHost)}).`
    )
  }
  if (central.enabled !== true) return

  for (const key of REDIRECT_KEYS) {
    const url = userOptions.oauth?.[key]
    if (url !== undefined && !isPathOnly(url)) {
      throw new Error(
        `[BymaxAuthModule] oauth.${key} must be a path with a single leading '/' when ` +
          `oauth.centralCallback is enabled: the browser comes back to the host the sign-in started on, ` +
          `and an absolute address would send it somewhere else.`
      )
    }
  }
  if (userOptions.tokenDelivery === 'bearer') {
    throw new Error(
      `[BymaxAuthModule] oauth.centralCallback needs tokenDelivery 'cookie' or 'both': the handoff ends in a ` +
        `redirect, which discards a response body.`
    )
  }
  validateAllowList(central)
  validateProviderHosts({ ...userOptions.oauth })
  const routePrefix = userOptions.routePrefix ?? DEFAULT_OPTIONS.routePrefix
  if (central.handoffPath === undefined) {
    validateCallbackMounts({ ...userOptions.oauth }, routePrefix)
  } else {
    validateHandoffPath(central.handoffPath)
  }
}

/** The suffix every handoff path must end in: the handoff route, which the library mounts and the host cannot rename. */
const HANDOFF_SUFFIX = `/${AUTH_OAUTH_ROUTES.handoff}`

function validateHandoffPath(handoffPath: string): void {
  if (!isPathOnly(handoffPath) || /[?#]/.test(handoffPath) || handoffPath.includes('//')) {
    throw new Error(
      `[BymaxAuthModule] oauth.centralCallback.handoffPath must be a path with a single leading '/', no '//' ` +
        `anywhere in it, and no query or fragment: the browser is sent to it on the host the sign-in started on, ` +
        `and the router answers 404 to a path with an empty segment.`
    )
  }
  if (!handoffPath.endsWith(HANDOFF_SUFFIX)) {
    throw new Error(
      `[BymaxAuthModule] oauth.centralCallback.handoffPath must end in '${HANDOFF_SUFFIX}': that is the ` +
        `route the library mounts, and a path that ends elsewhere would send the browser to a route that does not redeem the code.`
    )
  }
}

/** The pathname of `path` as a URL reports it, so two paths are compared in one form (non-ASCII text is percent-encoded, nothing is decoded). */
function pathnameOf(path: string): string {
  return new URLOf(path, 'http://placeholder.invalid').pathname
}

/**
 * Refuses a `callbackUrl` whose mount is not `/<routePrefix>`, when `handoffPath` is not set. The library never
 * applies `routePrefix`: the host mounts the controllers, so the callback path shows where they are mounted, and the
 * default handoff address would miss the route and answer `404` whenever the two differ. A `//` anywhere in the path
 * is refused first: the router answers `404` to it, and a path that does not end in the tail would skip the comparison.
 */
function validateCallbackMounts(oauth: object, routePrefix: string): void {
  const expected = pathnameOf(underPrefix(routePrefix, 'oauth')).slice(0, -'/oauth'.length)
  for (const [provider, config] of Object.entries(oauth)) {
    if (OAUTH_NON_PROVIDER_KEYS.has(provider)) continue
    const callbackUrl = (config as { callbackUrl?: unknown }).callbackUrl
    if (typeof callbackUrl !== 'string') continue
    const tail = pathnameOf(`/oauth/${provider}/callback`)
    const served = new URLOf(callbackUrl).pathname
    if (served.includes('//')) {
      throw new Error(
        `[BymaxAuthModule] oauth.${provider}.callbackUrl has an empty segment in its path '${served}': the router ` +
          `answers 404 to a path with '//', so the provider's redirect would never reach the callback. Write the ` +
          `callbackUrl without '//', or set oauth.centralCallback.handoffPath if a proxy merges the slashes.`
      )
    }
    const pathname = served.endsWith('/') ? served.slice(0, -1) : served
    if (!pathname.endsWith(tail)) continue
    const mount = pathname.slice(0, -tail.length)
    if (mount !== expected) {
      throw new Error(
        `[BymaxAuthModule] oauth.${provider}.callbackUrl shows the controllers mounted at '${mount}/', but ` +
          `routePrefix is '${routePrefix}' and the handoff redirect would go to '${expected}${HANDOFF_SUFFIX}' ` +
          `and miss it. Set oauth.centralCallback.handoffPath to the whole public path of the handoff route on ` +
          `the originating hosts, for example '${mount}${HANDOFF_SUFFIX}'.`
      )
    }
  }
}

function validateAllowList(central: OAuthCentralCallbackOptions): void {
  const hosts = central.allowedHosts ?? []
  if (hosts.length === 0 && central.isAllowedHost === undefined) {
    throw new Error(
      `[BymaxAuthModule] oauth.centralCallback.allowedHosts must list at least one host, or ` +
        `oauth.centralCallback.isAllowedHost must be set: without either, no sign-in could start.`
    )
  }
  const bad = hosts.findIndex((entry) => parseAllowedHost(entry) === null)
  if (bad !== -1) {
    throw new Error(
      `[BymaxAuthModule] oauth.centralCallback.allowedHosts entry ${bad} is not a host: use 'host', ` +
        `'host:port', or '*.host' with the wildcard as the first label.`
    )
  }
}

function validateProviderHosts(oauth: object): void {
  const seen = new Map<string, string>()
  for (const [provider, config] of Object.entries(oauth)) {
    if (OAUTH_NON_PROVIDER_KEYS.has(provider)) continue
    const callbackUrl = (config as { callbackUrl?: unknown }).callbackUrl
    if (typeof callbackUrl !== 'string') continue
    let host: string
    try {
      host = new URLOf(callbackUrl).host
    } catch {
      throw new Error(`[BymaxAuthModule] oauth.${provider}.callbackUrl is not an absolute URL.`)
    }
    seen.set(host, provider)
    if (seen.size > 1) {
      throw new Error(
        `[BymaxAuthModule] oauth.${provider}.callbackUrl must have the same host as the other providers' ` +
          `when oauth.centralCallback is enabled: one host receives every provider's redirect.`
      )
    }
  }
}

/**
 * Builds the block the services read, from options that already passed the checks above.
 *
 * @param central - The block the host wrote.
 * @param routePrefix - The resolved route prefix, which the default handoff path is built from.
 */
export function resolveCentralCallback(
  central: OAuthCentralCallbackOptions,
  routePrefix: string
): ResolvedCentralCallback {
  return {
    enabled: central.enabled === true,
    allowedHosts: [...(central.allowedHosts ?? [])],
    ...(central.isAllowedHost === undefined ? {} : { isAllowedHost: central.isAllowedHost }),
    handoffTtlSeconds: central.handoffTtlSeconds ?? DEFAULT_HANDOFF_TTL_SECONDS,
    handoffPath: central.handoffPath ?? underPrefix(routePrefix, AUTH_OAUTH_ROUTES.handoff)
  }
}

/**
 * The resolved `oauth` group, as the one key it adds to the options: nothing when the group is absent, else the
 * group with `centralCallback` replaced by what the services read and the rest left as it is.
 */
export function resolveOAuth(userOptions: BymaxAuthModuleOptions): { oauth?: ResolvedOAuth } {
  if (userOptions.oauth === undefined) return {}
  const { centralCallback, ...rest } = userOptions.oauth
  if (centralCallback === undefined) return { oauth: rest }
  const routePrefix = userOptions.routePrefix ?? DEFAULT_OPTIONS.routePrefix
  return {
    oauth: { ...rest, centralCallback: resolveCentralCallback(centralCallback, routePrefix) }
  }
}

/** The `oauth` group after {@link resolveOAuth}. */
export type ResolvedOAuth = Omit<OAuthOptions, 'centralCallback'> & {
  centralCallback?: ResolvedCentralCallback
}

/** Refuses the provider name `handoff`: that segment of `oauth/` is the handoff route, which a provider of that name would shadow. */
export function refuseHandoffProvider(provider: string): void {
  if (provider === 'handoff') {
    throw new Error(
      `[BymaxAuthModule] oauth.handoff cannot be a provider: 'handoff' is the route a central ` +
        `callback hands the browser to, and a provider of that name would be shadowed by it.`
    )
  }
}
