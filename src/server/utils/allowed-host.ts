/**
 * The allow-list of hosts a central OAuth callback may hand a browser back to: how an entry is read, and
 * whether a requested host is one of them.
 *
 * @layer Utility
 */

import { normaliseHost, type NormalisedHost } from './normalise-host'

/** One entry of `oauth.centralCallback.allowedHosts`, read. */
export interface AllowedHostEntry {
  /** `true` for `*.host`: exactly one label in front of `host`. */
  readonly wildcard: boolean
  /** The host as {@link normaliseHost} returns it, without the wildcard label. */
  readonly host: string
  /** The port as written, or `null` for an entry that names none. */
  readonly port: string | null
}

const IP_LIKE = /^(?:\[|[0-9.]+$)/u

/**
 * Reads one allow-list entry: `host[:port]`, or `*.host[:port]` with the wildcard as the first label only.
 *
 * @param entry - The entry as the host wrote it.
 * @returns The entry, or `null` when it is not one of those two forms. A wildcard over an IP address, or over a
 *   single-label host other than `localhost`, is not one.
 */
export function parseAllowedHost(entry: string): AllowedHostEntry | null {
  const wildcard = entry.startsWith('*.')
  const parsed = normaliseHost(wildcard ? entry.slice(2) : entry)
  if (parsed === null || parsed.host.includes('*')) return null
  if (wildcard && IP_LIKE.test(parsed.host)) return null
  // `*.com` would hand a browser to any host under a top-level domain; `localhost` is the one
  // single-label name a development host is written with.
  if (wildcard && !parsed.host.includes('.') && parsed.host !== 'localhost') return null
  return { wildcard, host: parsed.host, port: parsed.port }
}

/**
 * Whether a requested host is one an entry allows.
 *
 * The ports are compared as the origin has them: a request without a port is on the scheme's default port, so
 * `a.example.com:443` allows `a.example.com` over https, and an entry without a port allows exactly the default
 * port and nothing else.
 *
 * @param entry - A parsed entry.
 * @param requested - The host of the request, normalised.
 * @param defaultPort - The port of the scheme of the request: `'443'` for https, `'80'` for http.
 */
export function allows(
  entry: AllowedHostEntry,
  requested: NormalisedHost,
  defaultPort: string
): boolean {
  if ((entry.port ?? defaultPort) !== (requested.port ?? defaultPort)) return false
  if (!entry.wildcard) return requested.host === entry.host
  const suffix = `.${entry.host}`
  if (!requested.host.endsWith(suffix)) return false
  const label = requested.host.slice(0, -suffix.length)
  return label !== '' && !label.includes('.')
}
