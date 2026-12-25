/**
 * Join a relative request input onto `baseUrl` and keep it on the host of `baseUrl`.
 *
 * The join is a plain concatenation (the base path and the input), so a base with a path keeps it.
 * What the concatenation cannot promise is the host: after a base with no path, an input without a
 * leading `/` (`@other.test/x`, `.other.test/x`, `x`) reads as part of the authority; and after an
 * empty base or `/`, an input such as `//other.test/x` or `/other.test/x` reads as a
 * protocol-relative URL. After `https://api.example.com`, `//other.test/x` stays on the host.
 * The protocol and the host are compared, not `URL.origin`, which is `"null"` for every scheme that
 * is not special (`capacitor://localhost`). Both are resolved against one fixed placeholder origin,
 * so a relative base (`/api`) is compared too.
 *
 * @param baseUrl - The configured base, absolute or relative.
 * @param input - The relative request input.
 * @returns The joined URL, which is the concatenation.
 * @throws {TypeError} When the joined URL does not parse or is on another protocol or host than the
 *   base. The message does not repeat the input.
 */
export function joinOnBase(baseUrl: string, input: string): string {
  const joined = `${baseUrl}${input}`
  const placeholder = 'http://_placeholder'
  let sameHost = false
  try {
    const target = new URL(joined, placeholder)
    const base = new URL(baseUrl, placeholder)
    sameHost = target.protocol === base.protocol && target.host === base.host
  } catch {
    // Unparsable: refused below, the same as another host.
  }
  if (!sameHost) {
    throw new TypeError('A relative request input must stay on the host of baseUrl.')
  }
  return joined
}
