/**
 * @fileoverview The `error` query parameter an OAuth failure carries to the configured error redirect.
 *
 * @layer OAuth
 */

import type { AuthException } from '../errors/auth-exception'
import { URLOf } from '../utils/captured-builtins'

/**
 * Extracts the short error code suffix from an `AuthException` code string.
 *
 * `AuthException` codes follow the `auth.<code>` convention (e.g.
 * `auth.oauth_failed`). For URL query parameters we surface just the suffix
 * (`oauth_failed`) so consumers can build user-facing pages without exposing
 * the internal `auth.` namespace prefix. Codes without a dot are returned
 * verbatim as a defence-in-depth fallback.
 */
function extractErrorCode(exception: AuthException): string {
  const response = exception.getResponse()
  if (typeof response !== 'object' || response === null) {
    return 'oauth_failed'
  }
  const envelope = response as { error?: { code?: unknown } }
  const code = envelope.error?.code
  if (typeof code !== 'string' || code.length === 0) {
    return 'oauth_failed'
  }
  const dotIndex = code.indexOf('.')
  return dotIndex >= 0 ? code.slice(dotIndex + 1) : code
}

/**
 * Appends an `error` query parameter to a redirect URL while preserving any
 * existing query string. Uses the WHATWG `URL` constructor for absolute URLs
 * (`http(s)://...`) and a placeholder base for same-origin relative paths
 * (`/dashboard?foo=bar`), since `URL` rejects bare paths without a base.
 */
function appendErrorQueryParam(url: string, errorCode: string): string {
  if (url.startsWith('/')) {
    const dummyBase = 'http://placeholder.invalid'
    const parsed = new URLOf(url, dummyBase)
    parsed.searchParams.set('error', errorCode)
    return parsed.pathname + parsed.search + parsed.hash
  }
  const parsed = new URLOf(url)
  parsed.searchParams.set('error', errorCode)
  return parsed.toString()
}

/**
 * Appends the short code of an `AuthException` (`oauth_failed`, not `auth.oauth_failed`) to a redirect URL.
 *
 * @param url - The configured error redirect: an absolute address, or a path.
 * @param exception - The failure to report.
 * @returns The URL with `error=<code>` set, keeping any query it had.
 */
export function withErrorParam(url: string, exception: AuthException): string {
  return appendErrorQueryParam(url, extractErrorCode(exception))
}
