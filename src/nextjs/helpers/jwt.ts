/**
 * JWT helpers for the Next.js auth proxy (Edge Runtime).
 *
 * The proxy runs under Next.js Edge middleware, where Node's `crypto`
 * module is unavailable. These helpers therefore use the Web Crypto
 * API (`globalThis.crypto.subtle`) for signature verification and
 * never import from `node:crypto` or `@nestjs/jwt`.
 *
 * Two functions, and a missing secret never selects between them:
 *
 *   - {@link verifyJwtToken} performs HS256 signature verification,
 *     expiry validation and, when configured, the issuer and audience
 *     checks. It fails closed: a missing or empty secret returns an
 *     empty, invalid result rather than a decoded payload. This is the
 *     path for a routing decision at the edge.
 *
 *   - {@link decodeJwtToken} parses the payload without verifying the
 *     signature. It is called explicitly, for non-authoritative claims
 *     such as UI hints, and never as a fallback for a missing secret.
 *
 * SECURITY — algorithm pinning:
 *
 * {@link verifyJwtToken} hard-pins `alg: 'HS256'`. Any token whose
 * header advertises a different algorithm (including `none`, `HS384`,
 * `HS512`, `RS256`, `ES256`, etc.) is rejected without key import.
 * This defends against two classic attacks:
 *
 *   - `alg: none` — the attacker removes the signature. Without
 *     algorithm pinning a naive verifier treats the token as valid.
 *   - `RS256 → HS256 confusion` — the attacker signs an HS256 token
 *     using the server's RS256 PUBLIC key as the HMAC secret. Without
 *     algorithm pinning the verifier imports the public key bytes as
 *     an HMAC secret and accepts the forgery.
 *
 * Pinning the algorithm at verification time eliminates both vectors.
 */

// This module receives the HS256 secret. It must never reach a browser bundle: a secret in a
// client chunk is a secret published to every visitor, and nothing downstream would notice.
// Importing `server-only` turns a Client-Component import of this module into a BUILD error
// rather than a runtime surprise — the same guard rust-auth's Next.js package applies to its
// own verifier. It is an optional peer dependency, so a consumer that does not use the
// `./nextjs` subpath installs nothing; a consumer that does already installs `next`, whose own
// documentation prescribes `server-only` for exactly this.
import 'server-only'

/**
 * Header of a JWT as carried in the first base64url segment.
 *
 * Only the fields we branch on are typed; anything else is permitted
 * but ignored. Exported so consumers of `DecodedToken` can name the
 * type of `DecodedToken.header`.
 */
export interface JwtHeader {
  alg?: string
  typ?: string
  kid?: string
}

/**
 * Decoded representation of a JWT.
 *
 * `isValid` reflects **expiry only** — the signature is NOT checked by
 * {@link decodeJwtToken}. Use {@link verifyJwtToken} when the caller
 * needs cryptographic assurance that the token was issued by the
 * backend.
 *
 * All optional claim accessors (`sub`, `role`, `tenantId`, …) return
 * `undefined` when the claim is absent from the payload. They are
 * exposed as plain properties so helpers like {@link getUserRole} can
 * extract them without re-parsing.
 */
export interface DecodedToken {
  /**
   * `true` when the payload parses AND `exp` is in the future.
   *
   * Expiry ONLY. It says nothing about the signature:
   * {@link decodeJwtToken} sets it without checking one at all. It is
   * one half of the question an authorisation decision is asking —
   * see {@link DecodedToken.signatureVerified} for the other half and
   * for the check that uses both.
   */
  readonly isValid: boolean
  /**
   * `true` only when the signature was actually checked against a
   * non-empty secret — i.e. only past {@link verifyJwtToken}'s HMAC
   * check. `false` on every {@link decodeJwtToken} result, including
   * the ones that carry `isValid: true` and a fully populated payload,
   * and on every `verifyJwtToken` failure (which returns an empty
   * token, so `isValid` is `false` there as well — `verifyJwtToken`
   * fails closed on a missing or empty secret rather than falling back
   * to a decode).
   *
   * The two flags are INDEPENDENT, and neither is sufficient alone:
   *
   * - `isValid` without `signatureVerified` is a token that has not
   *   expired and that nobody checked the signature of — including one
   *   an attacker minted with `alg: none` and an arbitrary `sub`,
   *   `role` and `tenantId`. This is the trap the flag exists for: the
   *   two branches are otherwise indistinguishable at runtime, and
   *   `if (decoded.isValid && decoded.role === 'ADMIN')` is the natural
   *   reading of a function called `verifyJwtToken`.
   * - `signatureVerified` without `isValid` is a **genuinely signed
   *   token that has expired**, or one carrying no `exp` at all. The
   *   signature is checked before the expiry is read, so this
   *   combination is reachable on the ordinary path — a session that
   *   simply ran out.
   *
   * So an authorisation decision reads BOTH:
   *
   * ```ts
   * const decoded = await verifyJwtToken(token, secret)
   * if (decoded.isValid && decoded.signatureVerified && decoded.role === 'ADMIN') {
   * ```
   *
   * The proxy's own `TokenState.signatureVerified` is this conjunction
   * already (`decoded.signatureVerified && decoded.isValid && …`); a
   * caller using these helpers directly has to form it here.
   */
  readonly signatureVerified: boolean
  /** Raw header object, or `undefined` if the header failed to parse. */
  readonly header: JwtHeader | undefined
  /**
   * Raw payload record. Empty object when the payload failed to parse
   * — callers should check `isValid` before reading individual claims.
   */
  readonly payload: Readonly<Record<string, unknown>>
  /** Standard `sub` claim if present and a string. */
  readonly sub: string | undefined
  /** Role claim (`role`) if present and a string. */
  readonly role: string | undefined
  /** Tenant claim (`tenantId`) if present and a string. */
  readonly tenantId: string | undefined
  /** Expiry as a Unix timestamp (seconds), or `undefined`. */
  readonly exp: number | undefined
  /** Issued-at as a Unix timestamp (seconds), or `undefined`. */
  readonly iat: number | undefined
}

/**
 * Decode a JWT without verifying the signature.
 *
 * Returns a {@link DecodedToken} with `isValid` computed from the
 * `exp` claim — `true` only when the token parses AND `exp` is in the
 * future. Malformed tokens (not three base64url segments, invalid
 * JSON, non-object payload) return `{ isValid: false }` with empty
 * fields.
 *
 * Do NOT use this function for authorisation decisions. Signature
 * verification must happen either via {@link verifyJwtToken} in the
 * proxy or by delegating to the upstream API. This function is safe
 * for inspecting non-authoritative claims like `role` for UI hints
 * that are re-checked on the server.
 *
 * @param token - JWS compact serialisation (`header.payload.signature`).
 */
export function decodeJwtToken(token: string): DecodedToken {
  const parts = token.split('.')
  if (!isCompactSerialization(parts)) return emptyDecoded()
  const [headerSegment, payloadSegment] = parts
  // An empty payload needs no check of its own: it parses to nothing and is refused below.
  if (headerSegment.length === 0) return emptyDecoded()

  const header = safeJsonParse<JwtHeader>(base64UrlDecodeToString(headerSegment))
  const payload = safeJsonParse<Record<string, unknown>>(base64UrlDecodeToString(payloadSegment))
  if (payload === undefined) return emptyDecoded()

  return buildDecodedToken(header, payload, false)
}

/**
 * Verify a JWT using HS256 via Web Crypto API.
 *
 * Steps:
 *   1. Structural validation: three base64url segments.
 *   2. Decode + parse the header.
 *   3. **Pin `alg === 'HS256'`** — reject every other algorithm,
 *      including `none`, `HS384`, `HS512`, `RS256`, and `ES256`.
 *   4. Decode + parse the payload.
 *   5. Import the secret as an HMAC-SHA-256 key.
 *   6. Verify the signature over `<header>.<payload>` (ASCII bytes).
 *   7. Validate `exp` is in the future.
 *
 * **A missing secret fails closed.** `undefined`, `null` and the
 * empty string all return `emptyDecoded()` rather than falling back
 * to a decode. This function used to fall back to
 * {@link decodeJwtToken}, and the two branches returned the same
 * shape with the same `isValid: true` — so a caller writing
 * `const d = await verifyJwtToken(t, secret)` and then
 * `if (d.isValid && d.role === 'ADMIN')`, the natural
 * reading of the name, admitted a token an attacker minted with
 * `alg: none` the moment the secret went missing. An unset
 * environment variable was enough to arrange that. A function that
 * cannot verify must refuse, not quietly answer a weaker question;
 * {@link decodeJwtToken} remains the explicit, correctly-named entry
 * point for the non-authoritative read.
 *
 * The empty string — `JWT_SECRET=""` in an environment file, the
 * ordinary way a missing secret arrives as a present one — is refused
 * by the same check rather than left to the crypto layer. WebCrypto
 * already rejects zero-length HMAC key material (`importKey` throws
 * `DataError`, which the catch below converts into the same
 * `emptyDecoded()`), but "this function refuses to verify without a
 * secret" should be readable in the function, and should not rest on
 * an exception thrown several layers down and swallowed by a broad
 * `catch` — a `catch` that a later refactor can narrow without knowing
 * it was load-bearing.
 *
 * **This is a routing check, not an authorization check.** It tells the edge whether a token was
 * minted with the backend's secret, is unexpired and carries the backend's issuer and audience, which
 * is enough to choose between rendering a page and redirecting to sign-in. It cannot see what the
 * backend sees: a logout, a password reset or a revoke-all, the account's current status (a blocked or suspended user), the MFA state, or a workspace
 * membership. A token this function accepts may be one the backend refuses on the next call. Never
 * use its result, or a role read from it, as the access decision for data or an action: the backend
 * must verify every request that reads or changes anything.
 *
 * @param token  - JWS compact serialisation.
 * @param secret - HS256 shared secret. A missing or empty value
 *                 makes every token invalid.
 * @param options - The backend's retired secrets, issuer and audience, so a token is judged as the
 *                 backend judges it; see {@link VerifyJwtOptions}. Omitted, only the signature and
 *                 the expiry are checked.
 * @returns A {@link DecodedToken} where `isValid` reflects BOTH the
 *          signature verification AND the expiry check, and
 *          `signatureVerified` is `true` only when a signature was
 *          actually checked.
 */
export async function verifyJwtToken(
  token: string,
  secret?: string | null,
  options?: VerifyJwtOptions
): Promise<DecodedToken> {
  // Fail closed on a missing or empty secret — rationale in the JSDoc.
  if (!secret) return emptyDecoded()
  const parts = token.split('.')
  if (!isCompactSerialization(parts)) return emptyDecoded()
  // An empty segment needs no check of its own: an empty header or payload parses to nothing,
  // and an empty signature fails the HMAC comparison, so each is refused below.
  const [headerSegment, payloadSegment, signatureSegment] = parts
  const header = safeJsonParse<JwtHeader>(base64UrlDecodeToString(headerSegment))

  // Algorithm pinning — rejects `alg: none`, and `alg: RS256` that
  // would otherwise be accepted as HS256 with the public key as the
  // HMAC secret.
  if (header === undefined || header.alg !== 'HS256') return emptyDecoded()

  const payload = safeJsonParse<Record<string, unknown>>(base64UrlDecodeToString(payloadSegment))
  if (payload === undefined) return emptyDecoded()
  const signatureBytes = base64UrlDecodeToBytes(signatureSegment)
  if (signatureBytes === undefined) return emptyDecoded()

  const signatureValid = await verifyAgainstSecrets(headerSegment, payloadSegment, signatureBytes, [
    secret,
    ...retiredSecretsOf(options)
  ])
  if (!signatureValid || !carriesRequiredClaims(payload, options)) return emptyDecoded()

  // The one call site that may claim a verified signature: reached only past the algorithm
  // pinning, the HMAC check and a non-empty secret.
  return buildDecodedToken(header, payload, true)
}

/**
 * What `verifyJwtToken` holds a token to beyond its signature, as the backend holds it.
 *
 * A proxy that ignores one accepts a token the backend refuses (or, for a retired secret, refuses
 * one the backend still accepts).
 */
export interface VerifyJwtOptions {
  /**
   * Secrets the backend still verifies with while a rotation drains (`jwt.previousSecrets`), tried
   * after the current one. An empty entry never verifies anything.
   */
  readonly previousSecrets?: readonly string[] | undefined
  /**
   * The issuer every token must carry in `iss` (`jwt.issuer`). A token with no `iss`, or any other
   * value, is refused, so omitting the claim is not a way to skip the check. An empty string reads
   * as unconfigured.
   */
  readonly issuer?: string | undefined
  /**
   * The audience every token must carry in `aud` (`jwt.audience`), as a string or inside an array.
   * A token with none, or without it, is refused. An empty string reads as unconfigured.
   */
  readonly audience?: string | undefined
}

/**
 * The retired secrets of the options, read defensively.
 *
 * The type says `readonly string[]`, but the value comes from configuration an untyped host or an
 * environment variable can get wrong, and a string spreads into one-character keys, so a token
 * signed with a single letter would verify. Anything that is not an array is read as none, and an
 * entry that is not a string is dropped.
 *
 * @param options - The configured claims and secrets.
 * @returns The string entries of `previousSecrets`, or none.
 */
function retiredSecretsOf(options: VerifyJwtOptions | undefined): string[] {
  const listed: unknown = options?.previousSecrets
  return Array.isArray(listed)
    ? listed.filter((entry): entry is string => typeof entry === 'string')
    : []
}

/**
 * Whether the signature verifies under any of the secrets, tried in order.
 *
 * An empty secret never verifies, because the HMAC key import refuses zero-length key material, so
 * listing one is harmless and the later secrets are still tried.
 *
 * @param headerSegment - The encoded header.
 * @param payloadSegment - The encoded payload.
 * @param signatureBytes - The decoded signature.
 * @param secrets - The current secret first, then the retired ones.
 * @returns `true` when one verifies.
 */
async function verifyAgainstSecrets(
  headerSegment: string,
  payloadSegment: string,
  signatureBytes: Uint8Array,
  secrets: readonly string[]
): Promise<boolean> {
  for (const secret of secrets) {
    if (await verifyHs256Signature(headerSegment, payloadSegment, signatureBytes, secret)) {
      return true
    }
  }
  return false
}

/**
 * Whether the payload carries the issuer and the audience that are configured.
 *
 * @param payload - The decoded payload.
 * @param options - The configured claims; an unset or empty value requires nothing.
 * @returns `true` when every configured claim matches.
 */
function carriesRequiredClaims(
  payload: Record<string, unknown>,
  options: VerifyJwtOptions | undefined
): boolean {
  const { issuer, audience } = options ?? {}
  if (issuer !== undefined && issuer !== '' && payload['iss'] !== issuer) return false
  if (audience === undefined || audience === '') return true
  const claim = payload['aud']
  return Array.isArray(claim) ? claim.includes(audience) : claim === audience
}

/**
 * Execute the HS256 verification against the Web Crypto API.
 *
 * Extracted from {@link verifyJwtToken} so the top-level function
 * stays focused on structural validation and algorithm pinning.
 * Any runtime error from `subtle.importKey` / `subtle.verify`
 * collapses to `false` so the caller returns `emptyDecoded()` with
 * no secret leakage.
 */
async function verifyHs256Signature(
  headerSegment: string,
  payloadSegment: string,
  signatureBytes: Uint8Array,
  secret: string
): Promise<boolean> {
  // Both segments passed the base64url alphabet before this point, so their UTF-8 encoding is
  // the one byte per character the signer hashed.
  const signingInput = utf8Bytes(`${headerSegment}.${payloadSegment}`)
  const secretBytes = utf8Bytes(secret)

  try {
    const keyMaterial = await globalThis.crypto.subtle.importKey(
      'raw',
      toArrayBuffer(secretBytes),
      { name: 'HMAC', hash: 'SHA-256' },
      // Not extractable: the key exists to verify, and nothing may read the secret back out of it.
      false,
      ['verify']
    )
    return await globalThis.crypto.subtle.verify(
      'HMAC',
      keyMaterial,
      toArrayBuffer(signatureBytes),
      toArrayBuffer(signingInput)
    )
  } catch {
    return false
  }
}

/**
 * Returns `true` when the decoded token has no `exp` claim OR the
 * `exp` claim has already passed relative to the system clock.
 *
 * Separate from `DecodedToken.isValid` because `isValid` folds expiry
 * and signature-verification together; callers sometimes want to know
 * whether a signature-valid token has merely expired (so they can
 * trigger a silent refresh) as opposed to being forged.
 *
 * @param token - A {@link DecodedToken} produced by
 *                {@link decodeJwtToken} or {@link verifyJwtToken}.
 * @returns `true` when `exp` is absent or has already elapsed.
 */
export function isTokenExpired(token: DecodedToken): boolean {
  if (token.exp === undefined) return true
  const nowSeconds = Math.floor(Date.now() / 1000)
  return token.exp <= nowSeconds
}

/**
 * Extract the user's role from a decoded token. Returns an empty
 * string when the claim is absent — the empty string is guaranteed
 * NOT to match any configured role, so RBAC checks fail safely.
 *
 * Uses `''` rather than `undefined` on purpose: callers typically
 * feed the result into a string equality or `.includes(...)` check
 * where a sentinel is more ergonomic. Compare with
 * {@link getTenantId} which deliberately keeps `undefined` as its
 * sentinel to preserve the platform-vs-tenant distinction.
 *
 * @param token - The decoded token.
 */
export function getUserRole(token: DecodedToken): string {
  return token.role ?? ''
}

/**
 * Extract the user's subject identifier (`sub`) from a decoded token.
 * Returns an empty string when the claim is absent. See
 * {@link getUserRole} for the rationale on empty-string vs.
 * `undefined` sentinels.
 *
 * @param token - The decoded token.
 */
export function getUserId(token: DecodedToken): string {
  return token.sub ?? ''
}

/**
 * Extract the tenant identifier from a decoded token. Returns
 * `undefined` — not an empty string — so callers can distinguish
 * "platform token without tenant" (legitimate) from "tenant token
 * with an empty tenantId" (a server bug worth surfacing). This is
 * intentionally ASYMMETRIC with {@link getUserRole} and
 * {@link getUserId}, which use `''` as their sentinel.
 *
 * @param token - The decoded token.
 */
export function getTenantId(token: DecodedToken): string | undefined {
  return token.tenantId
}

// ---------------------------------------------------------------------------
// Internal helpers
// ---------------------------------------------------------------------------

function buildDecodedToken(
  header: JwtHeader | undefined,
  payload: Record<string, unknown>,
  signatureVerified: boolean
): DecodedToken {
  // Bracket access is safe here: the keys are compile-time constants,
  // not user-controlled, so the `security/detect-object-injection`
  // warning is a false positive — payload is an arbitrary JSON object
  // and we extract typed scalars only.
  const exp = asNumber(pickClaim(payload, 'exp'))
  const iat = asNumber(pickClaim(payload, 'iat'))
  const sub = asString(pickClaim(payload, 'sub'))
  const role = asString(pickClaim(payload, 'role'))
  const tenantId = asString(pickClaim(payload, 'tenantId'))

  const nowSeconds = Math.floor(Date.now() / 1000)
  const isValid = exp !== undefined && exp > nowSeconds

  return {
    isValid,
    signatureVerified,
    header,
    payload,
    sub,
    role,
    tenantId,
    exp,
    iat
  }
}

function pickClaim(payload: Record<string, unknown>, key: string): unknown {
  // Only constant keys ('exp', 'iat', 'sub', 'role', 'tenantId') are
  // ever passed in — not user input — so indexing is safe here.
  return Object.prototype.hasOwnProperty.call(payload, key)
    ? // eslint-disable-next-line security/detect-object-injection -- key is a compile-time constant from the call sites above.
      payload[key]
    : undefined
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  // Copy into a fresh ArrayBuffer so Web Crypto (which demands a
  // non-shared ArrayBuffer-backed BufferSource) accepts the input
  // regardless of whether `TextEncoder` produces a `SharedArrayBuffer`
  // or a plain `ArrayBuffer` under the current TypeScript lib.
  const copy = new Uint8Array(bytes.byteLength)
  copy.set(bytes)
  return copy.buffer
}

function emptyDecoded(): DecodedToken {
  return {
    isValid: false,
    signatureVerified: false,
    header: undefined,
    payload: {},
    sub: undefined,
    role: undefined,
    tenantId: undefined,
    exp: undefined,
    iat: undefined
  }
}

function safeJsonParse<T>(raw: string | undefined): T | undefined {
  if (raw === undefined) return undefined
  try {
    const parsed = JSON.parse(raw) as unknown
    // Reject null, primitives, and arrays — JWT headers and payloads
    // must be JSON objects per RFC 7519 §4. `typeof [] === 'object'`
    // so an explicit Array.isArray guard is required.
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return undefined
    }
    return parsed as T
  } catch {
    return undefined
  }
}

function asNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined
}

function asString(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined
}

function base64UrlDecodeToString(segment: string): string | undefined {
  const bytes = base64UrlDecodeToBytes(segment)
  try {
    // A segment that did not decode leaves `bytes` undefined, which `decode` answers with the
    // empty string — and the empty string parses to no header or payload.
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    return undefined
  }
}

/**
 * True when a split token has the three segments of a JWS compact serialization, and narrows it
 * to that shape.
 */
function isCompactSerialization(
  parts: readonly string[]
): parts is readonly [string, string, string] {
  return parts.length === 3
}

function base64UrlDecodeToBytes(segment: string): Uint8Array | undefined {
  // base64url → base64: `-` → `+`, `_` → `/`. Reject anything outside the base64url alphabet
  // so we do not silently accept garbage. Hyphen is placed last in the character class
  // (standard convention) so a future edit cannot accidentally turn it into a range
  // operator. No `=` padding is added: `atob` decodes unpadded input and refuses the same
  // lengths a padded one would.
  if (!/^[A-Za-z0-9_-]*$/.test(segment)) return undefined
  try {
    // `atob` is available in the Edge Runtime and Node 18+. Each character it returns is
    // one byte, so its char codes are the decoded bytes.
    const binary = atob(segment.replace(/-/g, '+').replace(/_/g, '/'))
    return Uint8Array.from(binary, (char) => char.charCodeAt(0))
  } catch {
    return undefined
  }
}

function utf8Bytes(input: string): Uint8Array {
  return new TextEncoder().encode(input)
}
