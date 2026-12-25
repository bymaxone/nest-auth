/**
 * @fileoverview The boot rules of `oauth.centralCallback`, and the resolved block the services read.
 *
 * @layer Config
 */

import type { BymaxAuthModuleOptions } from '../interfaces/auth-module-options.interface'
import type {
  OAuthCentralCallbackOptions,
  OAuthOptions
} from '../interfaces/oauth-options.interface'
import { parseAllowedHost } from '../utils/allowed-host'
import { URLOf } from '../utils/captured-builtins'
import { describeReceived } from './describe-received'
import { OAUTH_NON_PROVIDER_KEYS } from './oauth-id-token-options'

/** The block as the services read it: the mode, a list they own and a lifetime that is always set. */
export interface ResolvedCentralCallback {
  readonly enabled: boolean
  readonly allowedHosts: readonly string[]
  readonly isAllowedHost?: (host: string) => boolean | Promise<boolean>
  readonly handoffTtlSeconds: number
}

/** The lifetime of a handoff code when the host sets none. */
export const DEFAULT_HANDOFF_TTL_SECONDS = 60

/** The three redirect addresses the mode holds to paths. */
const REDIRECT_KEYS = ['successRedirectUrl', 'mfaRedirectUrl', 'errorRedirectUrl'] as const

/**
 * Whether the value is a path with one leading slash. A second slash, a backslash, a control character or a space in front would
 * make a browser read the address as another host (`//host`, `/\host`, `/<tab>/host`).
 */
function isPathOnly(value: string): boolean {
  if (!value.startsWith('/')) return false
  const rest = value.slice(1)
  if (rest.length === 0) return true
  const first = rest.charCodeAt(0)
  if (first <= 0x20 || first === 0x7f || rest[0] === '/' || rest[0] === '\\') return false
  return ![...rest].some((char) => {
    const code = char.charCodeAt(0)
    return code < 0x20 || code === 0x7f || char === '\\'
  })
}

/**
 * Whether the mode is on in these options.
 *
 * @param userOptions - The user-supplied options.
 */
export function isCentralCallbackOn(userOptions: BymaxAuthModuleOptions): boolean {
  return userOptions.oauth?.centralCallback?.enabled === true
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
  validateProviderHosts(userOptions)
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

function validateProviderHosts(userOptions: BymaxAuthModuleOptions): void {
  const seen = new Map<string, string>()
  for (const [provider, config] of Object.entries(userOptions.oauth ?? {})) {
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
 */
export function resolveCentralCallback(
  central: OAuthCentralCallbackOptions
): ResolvedCentralCallback {
  return {
    enabled: central.enabled === true,
    allowedHosts: [...(central.allowedHosts ?? [])],
    ...(central.isAllowedHost === undefined ? {} : { isAllowedHost: central.isAllowedHost }),
    handoffTtlSeconds: central.handoffTtlSeconds ?? DEFAULT_HANDOFF_TTL_SECONDS
  }
}

/** The `oauth` group with `centralCallback` replaced by what the services read; the rest is left as it is. */
export function resolveOAuth(oauth: OAuthOptions): ResolvedOAuth {
  const { centralCallback, ...rest } = oauth
  return centralCallback === undefined
    ? rest
    : { ...rest, centralCallback: resolveCentralCallback(centralCallback) }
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
