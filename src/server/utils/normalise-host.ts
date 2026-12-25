/**
 * @fileoverview Turns a bare `host[:port]` string into the host and port a lookup uses.
 *
 * @layer Utility
 */

/** The parts of a bare `host[:port]` string. `port` is returned as written. */
export interface NormalisedHost {
  readonly host: string
  readonly port: string | null
}

/** The longest ASCII host DNS allows. */
const MAX_HOST_LENGTH = 253

/** Characters that never belong in a bare host: userinfo, path, query, fragment, escapes, blanks. */
const FORBIDDEN = /[\s\\%@/?#]/u

/** A port as written: one to five digits. */
const PORT = /^\d{1,5}$/u

/**
 * Splits a bare `host[:port]` and normalises the host.
 *
 * The forbidden characters are rejected and the port is split BEFORE the URL parser sees the host, so
 * nothing the parser would reinterpret (userinfo, path, a second port) can reach it. The host is lower
 * cased, one trailing dot is stripped and an internationalised host is converted to ASCII. A numeric host
 * comes back as the URL parser canonicalises it and a bracketed IPv6 keeps its brackets; the caller
 * decides what an IP host means.
 *
 * @param input - A bare `host` or `host:port`, such as the `Host` header.
 * @returns The host and the port as written, or `null` when the input is not a bare `host[:port]`.
 * @example
 * normaliseHost('Acme.Example.com:8443') // { host: 'acme.example.com', port: '8443' }
 */
export function normaliseHost(input: string): NormalisedHost | null {
  if (typeof input !== 'string' || input === '' || FORBIDDEN.test(input) || hasControl(input))
    return null
  const split = splitPort(input)
  if (split === null) return null
  const host = canonicalHost(split.host)
  return host === null ? null : { host, port: split.port }
}

/** Whether the text holds a C0 control character or DEL. */
function hasControl(text: string): boolean {
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i)
    if (code < 0x20 || code === 0x7f) return true
  }
  return false
}

/** Separates the port from the host, or `null` when the shape is not `host`, `host:port` or `[v6]:port`. */
function splitPort(input: string): { host: string; port: string | null } | null {
  if (input.startsWith('[')) {
    const close = input.indexOf(']')
    if (close < 0) return null
    const rest = input.slice(close + 1)
    if (rest === '') return { host: input, port: null }
    return rest.startsWith(':') ? withPort(input.slice(0, close + 1), rest.slice(1)) : null
  }
  const colon = input.indexOf(':')
  if (colon < 0) return { host: input, port: null }
  if (input.indexOf(':', colon + 1) >= 0) return null
  return withPort(input.slice(0, colon), input.slice(colon + 1))
}

/** A host with a port, or `null` when the port is not 1 to 5 digits or is above 65535. */
function withPort(host: string, port: string): { host: string; port: string } | null {
  return PORT.test(port) && Number(port) <= 65535 ? { host, port } : null
}

/** The host as the URL parser writes it, or `null` for anything it refuses or rewrites into something else. */
function canonicalHost(host: string): string | null {
  const bare = host.startsWith('[') ? host : host.replace(/\.$/u, '')
  if (bare === '' || bare.endsWith('.') || bare.startsWith('.') || bare.includes('..')) return null
  let parsed: URL
  try {
    parsed = new URL(`http://${bare}`)
  } catch {
    return null
  }
  const out = parsed.hostname
  if (!out.startsWith('[') && (out.length > MAX_HOST_LENGTH || /[^a-z0-9.-]/u.test(out)))
    return null
  return out
}
