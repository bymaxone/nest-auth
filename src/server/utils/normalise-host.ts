/**
 * Reads a bare `host[:port]` into the form two hosts are compared in.
 *
 * Whatever `URL` would silently repair is refused first, and the port is split off before `URL` runs:
 * `URL` drops tabs and newlines, decodes `%61`, turns `\` into `/` and removes a scheme's default
 * port, and each of those would let two different strings name one host, or one string two.
 */

import { URLOf } from './captured-builtins'

/** A host as written by a request or an allow-list entry, compared by its parts. */
export interface NormalisedHost {
  /** Lower case, without a trailing dot, in ASCII (IDNA); an IPv6 literal keeps its brackets. */
  readonly host: string
  /** The port exactly as written, or `null` when there was none. Default ports are not removed. */
  readonly port: string | null
}

const FORBIDDEN_CHARS = new Set(['\\', '%', '/', '?', '#', '@'])

/** Whether the input has a control character, a space, DEL or a character that starts another part of an address. */
function hasForbidden(input: string): boolean {
  return [...input].some((char) => {
    const code = char.charCodeAt(0)
    return code <= 0x20 || code === 0x7f || FORBIDDEN_CHARS.has(char)
  })
}
const PORT = /^[0-9]{1,5}$/u
const MAX_HOST_LENGTH = 253

/**
 * @param input - A host with an optional `:port`; no scheme, userinfo, path, query or fragment.
 * @returns The host and port, or `null` when the input is not exactly that.
 */
export function normaliseHost(input: string): NormalisedHost | null {
  if (input === '' || hasForbidden(input)) return null
  const split = splitPort(input)
  if (split === null) return null
  const { name, port } = split
  if (port !== null && (!PORT.test(port) || Number(port) < 1 || Number(port) > 65535)) return null
  if (name === '' || name.startsWith('.') || name.includes('..')) return null
  let host: string
  try {
    host = new URLOf(`http://${name}`).hostname
  } catch {
    return null
  }
  if (host.endsWith('.')) host = host.slice(0, -1)
  if (host === '' || host.endsWith('.') || host.length > MAX_HOST_LENGTH) return null
  return { host, port }
}

function splitPort(input: string): { name: string; port: string | null } | null {
  if (input.startsWith('[')) {
    const close = input.indexOf(']')
    if (close === -1) return null
    const rest = input.slice(close + 1)
    if (rest === '') return { name: input, port: null }
    return rest.startsWith(':') ? { name: input.slice(0, close + 1), port: rest.slice(1) } : null
  }
  const colon = input.indexOf(':')
  if (colon === -1) return { name: input, port: null }
  if (input.indexOf(':', colon + 1) !== -1) return null
  return { name: input.slice(0, colon), port: input.slice(colon + 1) }
}
