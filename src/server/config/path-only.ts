/**
 * @fileoverview The one test of whether an address is a plain path, shared by every option that holds a redirect.
 *
 * @layer Config
 */

import { URLOf } from '../utils/captured-builtins'

/**
 * Whether the value is a path with one leading slash. A second slash, a backslash, or a tab or line break followed by a
 * slash, right after the first slash, makes a browser read the address as another host (`//host`, `/\host`, `/<tab>/host`).
 * In the path, `/a\b` is read as `/a/b` and a tab or a line break is dropped. The rule refuses a backslash or a control
 * character anywhere in the value, a query included, even where the address would be read as written.
 */
export function isPathOnly(value: string): boolean {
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
