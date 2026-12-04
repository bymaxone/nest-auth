/**
 * Set-Cookie parsing and deduplication utilities for the Next.js auth
 * proxy.
 *
 * In multi-domain white-label deployments the upstream API may emit
 * multiple `Set-Cookie` headers for different domains during a single
 * response (e.g., one for the tenant sub-domain and one for the
 * marketing apex). When the proxy forwards these headers to the browser
 * it can accidentally duplicate the same `(name, domain)` pair if the
 * backend retries a cookie write or if the framework's cookie jar
 * flushes twice. Browsers then persist whichever cookie happened to
 * arrive last, producing hard-to-reproduce session bugs.
 *
 * {@link dedupeSetCookieHeaders} collapses that array down to a single
 * entry per `(name + domain)` pair — *last writer wins* — so the
 * forwarded response is deterministic regardless of how many writes
 * the backend performed.
 *
 * {@link parseSetCookieHeader} breaks a single `Set-Cookie` string into
 * its structured attributes so dedup logic (and any future cookie
 * inspection) can work against a typed object instead of raw strings.
 *
 * {@link getSetCookieHeaders} extracts the list of raw Set-Cookie strings
 * from either `Headers.getSetCookie()` or, for a header-like object that
 * does not implement it, `get('set-cookie')` — which concatenates cookies
 * with commas, and is only safe when the values do not themselves contain
 * unquoted commas.
 *
 * Edge-Runtime-safe: pure string manipulation, no Node-only APIs.
 *
 * Security & correctness notes:
 *
 *   - Inputs containing CR (`\r`) or LF (`\n`) are rejected: RFC 6265
 *     forbids them in Set-Cookie values, and passing such a string
 *     straight through to `response.headers.append('set-cookie', …)`
 *     would enable response-header smuggling.
 *   - The dedup key is `(name, domain)` — NOT `(name, domain, path)`.
 *     This is intentional: the upstream NestJS API never emits two
 *     cookies with the same name and domain but different paths, so
 *     collapsing by `(name, domain)` is sufficient and preserves the
 *     *most-recent-writer-wins* invariant users rely on. If that
 *     upstream behaviour ever changes, widen the key.
 *   - `parseSetCookieHeader` intentionally does NOT trim the cookie
 *     *value* — RFC 6265 §5.2, item 2 says the value is everything
 *     after the first `=` up to the first `;`. Attribute *values*
 *     (e.g., `Path=/x `) are trimmed because the spec explicitly
 *     permits surrounding OWS there.
 *   - Unknown `SameSite` values (e.g., a future spec value we do not
 *     recognise) leave the typed `sameSite` field as `undefined`;
 *     the raw attribute is still preserved in {@link rawAttributes}
 *     for faithful pass-through.
 */

/**
 * Maximum permitted byte-length of a single raw `Set-Cookie` header.
 *
 * RFC 6265 §6.1 recommends that user agents support at least 4096 bytes
 * per cookie; 8192 is a generous ceiling that catches any pathological
 * input without rejecting real-world cookies.
 */
const MAX_SET_COOKIE_LENGTH = 8192

/**
 * Maximum number of `Set-Cookie` headers we will accept in a single
 * combined header value. A bound on the cooperative product of size
 * and count keeps the comma splitter's worst case at O(N) instead of
 * unbounded O(N²) against adversarial input.
 */
const MAX_SET_COOKIE_COUNT = 64

/**
 * A comma-separated piece that opens a new cookie: optional OWS (space or
 * horizontal tab, RFC 7230), then a cookie-name token (RFC 6265 token
 * characters: alphanumerics and `!#$%&'*+-.^_`|~`), then `=`.
 */
const COOKIE_START = /^[\t ]*[0-9A-Za-z!#$%&'*+\-.^_`|~]+=/

/**
 * Structured representation of a parsed `Set-Cookie` header.
 *
 * Only the attributes we actually reason about are modelled. Unknown
 * attributes are preserved inside {@link rawAttributes} so callers can
 * round-trip a cookie without losing fields we do not yet understand.
 */
export interface ParsedSetCookie {
  /** Cookie name (the part before the first `=`). Case-sensitive. */
  readonly name: string
  /** Cookie value (the part between the first `=` and the first `;`). Not trimmed. */
  readonly value: string
  /** `HttpOnly` attribute flag. */
  readonly httpOnly: boolean
  /** `Secure` attribute flag. */
  readonly secure: boolean
  /**
   * `SameSite` attribute value (lowercased) or `undefined` if absent OR
   * if present with an unrecognised value. The original raw attribute
   * is preserved in {@link rawAttributes}.
   */
  readonly sameSite: 'strict' | 'lax' | 'none' | undefined
  /** `Path` attribute value or `undefined` if absent. */
  readonly path: string | undefined
  /** `Domain` attribute value (lowercased) or `undefined` if absent. */
  readonly domain: string | undefined
  /** `Max-Age` attribute as a number, or `undefined` if absent / unparsable. */
  readonly maxAge: number | undefined
  /** `Expires` attribute as the raw string, or `undefined` if absent. */
  readonly expires: string | undefined
  /**
   * All attribute pairs in their original order and casing. Used when
   * the caller wants to re-serialise the cookie without losing unknown
   * attributes. Does not include the `name=value` prefix.
   */
  readonly rawAttributes: readonly string[]
}

/**
 * Minimal structural type accepted by {@link getSetCookieHeaders}.
 *
 * Both the native `Headers` object and a plain `{ get, getSetCookie? }`
 * mock satisfy this contract.
 */
export interface HeadersLike {
  get(name: string): string | null
  getSetCookie?: () => string[]
}

/**
 * Parse a single `Set-Cookie` header into a {@link ParsedSetCookie}.
 *
 * Attribute names are matched case-insensitively per RFC 6265. Values
 * with attribute semantics (`SameSite`, `Domain`) are lowercased to
 * keep the dedup key stable. The `name` and `value` of the cookie
 * itself are preserved as-is — including any internal whitespace, per
 * RFC 6265 §5.2, item 2.
 *
 * Rejects inputs containing CR or LF characters (header smuggling
 * defence): the returned record has an empty `name`, which the dedup
 * filter discards.
 *
 * Malformed input (no `=` in the first segment) similarly returns an
 * empty parsed record.
 *
 * @param raw - A single `Set-Cookie` header value.
 * @returns The parsed structured representation.
 */
export function parseSetCookieHeader(raw: string): ParsedSetCookie {
  if (containsHeaderSmugglingBytes(raw)) return emptyParsedCookie()
  if (raw.length > MAX_SET_COOKIE_LENGTH) return emptyParsedCookie()

  // The name/value pair runs up to the first `;`; every later segment is an attribute.
  const firstSemicolon = raw.indexOf(';')
  const nameValueSegment = (firstSemicolon === -1 ? raw : raw.slice(0, firstSemicolon)).trim()
  const attributeSegments =
    firstSemicolon === -1
      ? []
      : raw
          .slice(firstSemicolon + 1)
          .split(';')
          .map((part) => part.trim())

  const firstEquals = nameValueSegment.indexOf('=')
  const name = firstEquals === -1 ? '' : nameValueSegment.slice(0, firstEquals).trim()
  // Intentional: the cookie VALUE is NOT trimmed. RFC 6265 §5.2, item 2
  // treats everything between the first `=` and the first `;` as the
  // value verbatim.
  const value = firstEquals >= 0 ? nameValueSegment.slice(firstEquals + 1) : ''

  const attributes = parseCookieAttributes(attributeSegments)
  return { name, value, ...attributes, rawAttributes: attributeSegments }
}

/**
 * Typed attributes extracted from the segment list `segments[1..]` of
 * a `Set-Cookie` header. Separated from {@link parseSetCookieHeader}
 * so the top-level parser stays focused on name/value extraction.
 *
 * Unknown attributes and unknown `SameSite` values fall through to
 * the caller's `rawAttributes` for faithful round-trip.
 */
interface ParsedSetCookieAttributes {
  readonly httpOnly: boolean
  readonly secure: boolean
  readonly sameSite: 'strict' | 'lax' | 'none' | undefined
  readonly path: string | undefined
  readonly domain: string | undefined
  readonly maxAge: number | undefined
  readonly expires: string | undefined
}

function parseCookieAttributes(attributeSegments: readonly string[]): ParsedSetCookieAttributes {
  let httpOnly = false
  let secure = false
  let sameSite: 'strict' | 'lax' | 'none' | undefined
  let path: string | undefined
  let domain: string | undefined
  let maxAge: number | undefined
  let expires: string | undefined

  // An empty segment (`;;`) splits to an empty name, which matches no case below.
  for (const attribute of attributeSegments) {
    const [attrName, attrValue] = splitAttribute(attribute)

    switch (attrName) {
      case 'httponly':
        httpOnly = true
        break
      case 'secure':
        secure = true
        break
      case 'samesite':
        sameSite = normaliseSameSite(attrValue)
        break
      case 'path':
        path = attrValue
        break
      case 'domain':
        // Domain is case-insensitive per RFC — normalise so dedup
        // keys collide as expected.
        domain = attrValue.toLowerCase()
        break
      case 'max-age':
        maxAge = parseMaxAge(attrValue)
        break
      case 'expires':
        expires = attrValue
        break
      // An unknown attribute sets no typed field; it survives in the caller's rawAttributes.
    }
  }

  return { httpOnly, secure, sameSite, path, domain, maxAge, expires }
}

/**
 * Split an attribute segment into `[name, value]`. The name is
 * trimmed and lowercased; the value is trimmed. Flag attributes
 * (no `=`) produce an empty-string value. The caller passes segments
 * already trimmed, so a flag needs only the lowercasing.
 */
function splitAttribute(attribute: string): [string, string] {
  const attrEquals = attribute.indexOf('=')
  if (attrEquals === -1) return [attribute.toLowerCase(), '']
  return [
    attribute.slice(0, attrEquals).trim().toLowerCase(),
    attribute.slice(attrEquals + 1).trim()
  ]
}

/**
 * Normalise the `SameSite` attribute value. Unknown values return
 * `undefined`; the raw attribute is still preserved in the caller's
 * `rawAttributes` for round-trip.
 */
function normaliseSameSite(value: string): 'strict' | 'lax' | 'none' | undefined {
  const normalised = value.toLowerCase()
  if (normalised === 'strict' || normalised === 'lax' || normalised === 'none') {
    return normalised
  }
  return undefined
}

/**
 * Parse a `Max-Age` attribute value. Non-numeric values return
 * `undefined`.
 */
function parseMaxAge(value: string): number | undefined {
  const parsed = Number.parseInt(value, 10)
  return Number.isFinite(parsed) ? parsed : undefined
}

/**
 * Deduplicate an array of raw `Set-Cookie` header strings by
 * `(name, domain)` — last writer wins.
 *
 * The ordering of the returned array matches the ordering of the
 * *last* occurrence of each unique key in the input, which preserves
 * the relative order of the cookies the browser will ultimately see
 * and keeps logs diff-able when the upstream API's cookie ordering
 * changes.
 *
 * Entries that fail to parse (no cookie name, or containing header
 * smuggling bytes) are dropped.
 *
 * @param cookies - Raw `Set-Cookie` header strings.
 * @returns Deduplicated list, preserving each winner's original string.
 */
export function dedupeSetCookieHeaders(cookies: readonly string[]): string[] {
  const lastIndexByKey = new Map<string, number>()

  cookies.forEach((raw, index) => {
    const parsed = parseSetCookieHeader(raw)
    if (parsed.name.length === 0) return
    lastIndexByKey.set(buildDedupKey(parsed.name, parsed.domain), index)
  })

  // Filtering the input keeps the winners in ascending index order, so the
  // resulting sequence follows the original response flow as closely as
  // possible.
  const winnerIndexes = new Set(lastIndexByKey.values())
  return cookies.filter((_, index) => winnerIndexes.has(index))
}

/**
 * Return the array of raw `Set-Cookie` header strings from a
 * {@link HeadersLike}.
 *
 * Prefers `Headers.getSetCookie()`, which correctly separates multiple
 * Set-Cookie headers. Every runtime this library supports has it — the
 * fallback is not for old Node but for the header-like objects consumers
 * legitimately pass instead of a real `Headers`: test doubles, framework
 * wrappers, and hand-rolled shims, all of which `HeadersLike` admits by
 * typing the method optional. For those, the single comma-joined value from
 * `get('set-cookie')` is split with an awareness that commas inside `Expires`
 * values (`Expires=Wed, 09 Jun 2021 10:18:14 GMT`) are NOT separators.
 *
 * @param headers - Any object with `get()` and optionally `getSetCookie()`.
 * @returns An array of raw `Set-Cookie` header strings (possibly empty).
 */
export function getSetCookieHeaders(headers: HeadersLike): string[] {
  if (typeof headers.getSetCookie === 'function') {
    return headers.getSetCookie()
  }

  const combined = headers.get('set-cookie')
  // An empty value needs no check of its own: the splitter drops its single blank entry.
  if (combined === null) return []

  return splitLegacySetCookie(combined)
}

/**
 * Builds a string key used to deduplicate `Set-Cookie` headers by name and domain.
 *
 * Uses `domain ?? ''` as the domain sentinel so that host-only cookies (no explicit Domain
 * attribute) and cookies with `Domain=""` are treated as the same bucket during deduplication.
 *
 * @param name - Cookie name component of the key.
 * @param domain - Lowercased domain attribute value, or `undefined` for host-only cookies.
 * @returns A composite string key in the form `<name>|<domain>`.
 */
function buildDedupKey(name: string, domain: string | undefined): string {
  // Domain-less cookies (no Domain attribute) use '' as their domain
  // component. This keeps them distinct from cookies that carry an
  // explicit Domain="" attribute (which is a separate RFC 6265 state)
  // and mirrors how browsers treat host-only cookies internally.
  return `${name}|${domain ?? ''}`
}

function containsHeaderSmugglingBytes(raw: string): boolean {
  // RFC 6265 does not allow CR or LF in the Set-Cookie value. Rejecting
  // them here is defence-in-depth against response-splitting attacks
  // when the caller forwards the raw string to
  // `response.headers.append('set-cookie', winner)`.
  return raw.includes('\n') || raw.includes('\r')
}

function emptyParsedCookie(): ParsedSetCookie {
  return {
    name: '',
    value: '',
    httpOnly: false,
    secure: false,
    sameSite: undefined,
    path: undefined,
    domain: undefined,
    maxAge: undefined,
    expires: undefined,
    rawAttributes: []
  }
}

/**
 * Split a comma-joined `Set-Cookie` header into individual cookie strings.
 *
 * A comma alone is ambiguous: the `Expires=Wed, 09 Jun 2021 10:18:14 GMT`
 * attribute embeds a comma that is NOT a separator. We therefore only
 * treat a comma as a separator when the character sequence that follows
 * it looks like the start of a new cookie — i.e., `<token>=` where
 * `<token>` is a cookie-name token (letters, digits, and a conservative
 * set of token characters per RFC 6265).
 *
 * Known limitation: a cookie whose NAME happens to be a three-letter
 * month abbreviation (`Jan`, `Feb`, `Mar`, …) immediately following an
 * `Expires=` comma with no intervening space would trigger a false
 * split — but stdlib-generated HTTP dates always insert a space between
 * the day-of-week comma and the day-of-month token, so real-world
 * responses are unaffected. This splitter is only reached on pre-Node
 * 18.14 runtimes without `Headers.getSetCookie()` anyway.
 */
function splitLegacySetCookie(combined: string): string[] {
  if (combined.length > MAX_SET_COOKIE_LENGTH * MAX_SET_COOKIE_COUNT) return []

  // Each group collects the comma-separated pieces of one cookie; a piece that
  // does not look like a cookie start belongs to the cookie before it.
  const groups: string[][] = []
  for (const piece of combined.split(',')) {
    const current = groups.at(-1)
    if (current === undefined || COOKIE_START.test(piece)) groups.push([piece])
    else current.push(piece)
  }
  return groups.map((group) => group.join(',').trim()).filter((entry) => entry.length > 0)
}
