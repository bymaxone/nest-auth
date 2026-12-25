/**
 * Join a relative request input onto `baseUrl` and keep it on the origin of `baseUrl`.
 *
 * The join is a plain concatenation (the base path and the input), so a base with a path keeps it.
 * What the concatenation cannot promise is the host: an input without a leading `/` after a base
 * with no path (`@other.test/x`, `.other.test/x`, `x`) or a protocol-relative one (`//other.test/x`)
 * reads as part of the authority. Both origins are resolved against one fixed placeholder origin, so
 * a relative base (`/api`) is compared too.
 *
 * @param baseUrl - The configured base, absolute or relative.
 * @param input - The relative request input.
 * @returns The joined URL, unchanged from the concatenation.
 * @throws {TypeError} When the joined URL does not parse or is on another origin than the base. The
 *   message does not repeat the input.
 */
export function joinOnBase(baseUrl: string, input: string): string {
  const joined = `${baseUrl}${input}`
  const placeholder = 'http://_placeholder'
  let sameOrigin = false
  try {
    sameOrigin = new URL(joined, placeholder).origin === new URL(baseUrl, placeholder).origin
  } catch {
    // Unparsable: refused below, the same as a different origin.
  }
  if (!sameOrigin) {
    throw new TypeError('A relative request input must stay on the origin of baseUrl.')
  }
  return joined
}
