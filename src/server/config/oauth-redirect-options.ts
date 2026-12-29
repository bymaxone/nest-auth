/**
 * Validation of the post-callback redirect addresses of `oauth` and of the central callback that holds them to paths.
 *
 * @layer Config
 */

import type { BymaxAuthModuleOptions } from '../interfaces/auth-module-options.interface'
import { validateOAuthCentralCallback } from './oauth-central-callback-options'
import { isPathOnly } from './path-only'

/** Validates the three post-callback redirect addresses of `oauth`, each by its own rules, then the central callback that holds them to paths. */
export function validateOAuthRedirects(
  userOptions: BymaxAuthModuleOptions,
  isProduction: boolean
): void {
  validateOAuthSuccessRedirectUrl(userOptions, isProduction)
  validateOAuthMfaRedirectUrl(userOptions, isProduction)
  validateOAuthErrorRedirectUrl(userOptions, isProduction)
  validateOAuthCentralCallback(userOptions)
}

/**
 * Refuses an address that starts with `/` and is not a plain path, in every environment (with the central callback on,
 * the stricter rule of that mode answers instead, in its own words). As written, `//host`, `/\host` and `/<tab>/host`
 * leave the host when a browser follows them, and a dot segment such as `/..//host` leaves it once it has been
 * resolved and sent again, which is what the error redirect does with its error parameter.
 */
function refuseNonPath(userOptions: BymaxAuthModuleOptions, key: string, url: string): void {
  if (userOptions.oauth?.centralCallback?.enabled === true) return
  if (url.startsWith('/') && !isPathOnly(url)) {
    throw new Error(
      `[BymaxAuthModule] oauth.${key} starts with '/' but is not a plain path: ` +
        `a second slash or a space right after the first, a dot segment that collapses to '//', ` +
        `or a backslash or control character anywhere (a trailing line break included) ` +
        `can send the redirect to another host or to another path. ` +
        `Write one leading '/' followed by the path, or an https:// address.`
    )
  }
}

/**
 * Validates `oauth.successRedirectUrl` shape + delivery mode compatibility.
 *
 * Three rules:
 * 1. Must be a non-empty string when set (empty rejected so misconfigured
 *    `process.env.OAUTH_REDIRECT_URL` doesn't silently fall through to "").
 * 2. Must use `https://` or start with `/` (relative) in production. HTTP is
 *    rejected so the post-callback redirect cannot strip away cookie `Secure`
 *    guarantees by hopping to an unencrypted leg.
 * 3. Requires `tokenDelivery` of `'cookie'` or `'both'` — `'bearer'` plus a
 *    redirect would discard the access token (the JSON body is replaced by
 *    a 302), leaving the browser logged-out on the destination page.
 */
function validateOAuthSuccessRedirectUrl(
  userOptions: BymaxAuthModuleOptions,
  isProduction: boolean
): void {
  const url = userOptions.oauth?.successRedirectUrl
  if (url === undefined) return

  if (typeof url !== 'string' || url.length === 0) {
    throw new Error(
      `[BymaxAuthModule] oauth.successRedirectUrl must be a non-empty string when set.`
    )
  }

  refuseNonPath(userOptions, 'successRedirectUrl', url)

  const isSafe = url.startsWith('/') || url.startsWith('https://')
  if (isProduction && !isSafe) {
    throw new Error(
      `[BymaxAuthModule] oauth.successRedirectUrl must use HTTPS or be a same-origin path ` +
        `(starts with '/') in production (received a string).`
    )
  }

  // `tokenDelivery` defaults to `'cookie'`. Only reject when explicitly bearer-only.
  if (userOptions.tokenDelivery === 'bearer') {
    throw new Error(
      `[BymaxAuthModule] oauth.successRedirectUrl is set but tokenDelivery is 'bearer'. ` +
        `A redirect discards the JSON response body, so the access token would never reach the ` +
        `client. Use tokenDelivery: 'cookie' or 'both' when configuring a successRedirectUrl.`
    )
  }
}

/**
 * Validates `oauth.mfaRedirectUrl` shape.
 *
 * Two rules (mirrors `successRedirectUrl` minus the delivery-mode invariant):
 * 1. Must be a non-empty string when set.
 * 2. Must use `https://` or start with `/` (relative) in production. HTTP is
 *    rejected so the post-callback redirect cannot strip away cookie `Secure`
 *    guarantees by hopping to an unencrypted leg.
 *
 * No delivery-mode gate: the MFA temp token always travels via the dedicated
 * `mfa_temp_token` cookie (or the JSON body when `mfaRedirectUrl` is omitted),
 * not via the access-token cookie or response body — so `tokenDelivery: 'bearer'`
 * is compatible with this redirect.
 */
function validateOAuthMfaRedirectUrl(
  userOptions: BymaxAuthModuleOptions,
  isProduction: boolean
): void {
  const url = userOptions.oauth?.mfaRedirectUrl
  if (url === undefined) return

  if (typeof url !== 'string' || url.length === 0) {
    throw new Error(`[BymaxAuthModule] oauth.mfaRedirectUrl must be a non-empty string when set.`)
  }

  refuseNonPath(userOptions, 'mfaRedirectUrl', url)

  const isSafe = url.startsWith('/') || url.startsWith('https://')
  if (isProduction && !isSafe) {
    throw new Error(
      `[BymaxAuthModule] oauth.mfaRedirectUrl must use HTTPS or be a same-origin path ` +
        `(starts with '/') in production (received a string).`
    )
  }
}

/**
 * Validates `oauth.errorRedirectUrl` shape.
 *
 * Same two rules as `mfaRedirectUrl`: non-empty string, production HTTPS or
 * same-origin path. No delivery-mode gate — failure redirects never carry
 * tokens, so they are compatible with every `tokenDelivery` mode.
 */
function validateOAuthErrorRedirectUrl(
  userOptions: BymaxAuthModuleOptions,
  isProduction: boolean
): void {
  const url = userOptions.oauth?.errorRedirectUrl
  if (url === undefined) return

  if (typeof url !== 'string' || url.length === 0) {
    throw new Error(`[BymaxAuthModule] oauth.errorRedirectUrl must be a non-empty string when set.`)
  }

  refuseNonPath(userOptions, 'errorRedirectUrl', url)

  const isSafe = url.startsWith('/') || url.startsWith('https://')
  if (isProduction && !isSafe) {
    throw new Error(
      `[BymaxAuthModule] oauth.errorRedirectUrl must use HTTPS or be a same-origin path ` +
        `(starts with '/') in production (received a string).`
    )
  }
}
