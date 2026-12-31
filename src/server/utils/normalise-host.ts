/**
 * @fileoverview Reads a bare `host[:port]` into the form two hosts are compared in.
 *
 * Whatever `URL` would silently repair is refused first, and the port is read from the text, never from
 * `URL`: `URL` drops tabs and newlines, decodes `%61`, turns `\` into `/` and removes a scheme's default
 * port, and each of those would let two different strings name one host, or one string two.
 *
 * @layer Utils
 */

import { URLOf } from './captured-builtins'

/** A host as written by a request or an allow-list entry, compared by its parts. */
export interface NormalisedHost {
  /** Lower case, without a trailing dot, in ASCII (IDNA); an IPv6 literal keeps its brackets. */
  readonly host: string
  /** The port exactly as written, or `null` when there was none. Default ports are not removed. */
  readonly port: string | null
}

/**
 * What a host may not contain: every Unicode blank (including the U+FEFF `URL` drops without a word),
 * every control character (`URL` strips them at either end), and a character that starts another part
 * of an address.
 */
const FORBIDDEN = /[\s\p{Cc}\\%/?#@]/u
/** What a host `URL` returns may hold: a name, or a bracketed IPv6 literal. */
const HOST_CHARS = /^(?:\[[0-9a-f:.]+\]|[a-z0-9._-]+)$/u

/** Whether the text is a name with an empty label, as written or as `URL` rewrote it (U+3002 becomes a dot). */
function hasEmptyLabel(name: string): boolean {
  return name.startsWith('.') || name.includes('..')
}
const NOT_A_DIGIT = /\D/u
const MAX_PORT_DIGITS = 5
const MAX_HOST_LENGTH = 253

/**
 * @param input - A host with an optional `:port`; no scheme, userinfo, path, query or fragment.
 * @returns The host and port, or `null` when the input is not exactly that.
 */
export function normaliseHost(input: string): NormalisedHost | null {
  if (typeof input !== 'string' || FORBIDDEN.test(input)) return null
  const port = portOf(input)
  if (port !== null && !isPort(port)) return null
  let host: string
  try {
    host = new URLOf(`http://${input}`).hostname
  } catch {
    return null
  }
  if (host.endsWith('.')) host = host.slice(0, -1)
  if (hasEmptyLabel(host) || host.endsWith('.') || host.length > MAX_HOST_LENGTH) return null
  if (!HOST_CHARS.test(host)) return null
  return { host, port }
}

/** Whether the text is one to five digits and not zero (an empty text reads as zero); `URL` refuses what is above 65535. */
function isPort(port: string): boolean {
  return port.length <= MAX_PORT_DIGITS && !NOT_A_DIGIT.test(port) && Number(port) > 0
}

/**
 * The port as written, or `null` for none: the text after the first colon that follows the last `]`.
 * Anything odd in what comes back (a second colon, a letter, a sign) fails `isPort`, and `URL`
 * refuses what is left between a bracketed literal and its port.
 */
function portOf(input: string): string | null {
  const rest = input.slice(input.lastIndexOf(']') + 1)
  const colon = rest.indexOf(':')
  return colon === -1 ? null : rest.slice(colon + 1)
}
