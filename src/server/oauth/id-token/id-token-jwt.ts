/**
 * @fileoverview The checks of an RS256 ID token, each a pure function that throws {@link IdTokenRefusal} with the
 * reason it refused.
 *
 * The algorithm is pinned: RS256 is required of the header, never chosen from it, so `none`, the HMAC family (a
 * token signed with the public key as an HMAC secret) and every other algorithm are refused before a key is read.
 * The key must be an RSA key of at least 2048 bits whose JWK entry names RS256 or no algorithm and a signature use
 * or none. The claims are checked against exact values: the issuer, an audience allow-list in which every listed
 * audience must be trusted, and the expiry, not-before and issued-at times within a stated skew and a maximum age.
 *
 * @layer Crypto
 */

import type { KeyObject } from 'node:crypto'

import type { JwkEntry } from './jwks-client'
import { createPublicKey, verify } from '../../crypto/captured-crypto'
import { bufferFrom, parseJson } from '../../utils/captured-builtins'

/** The clock skew tolerated on `exp`, `nbf` and `iat`, in seconds. */
export const ID_TOKEN_CLOCK_SKEW_SECONDS = 60

/** The only algorithm accepted, pinned by the library and never read from the token to decide which check to run. */
export const ID_TOKEN_ALGORITHM = 'RS256'

/** The smallest RSA modulus accepted, in bits. */
const MIN_MODULUS_BITS = 2048

/** The longest token accepted, in characters: a provider's ID token is a few kilobytes. */
const MAX_TOKEN_LENGTH = 8192

/** One base64url segment: no padding, no other alphabet. */
const SEGMENT = /^[A-Za-z0-9_-]+$/

/** A provider whose ID tokens the library verifies; the route segment and the `via` of its log events. */
export type IdTokenProvider = 'google' | 'apple'

/** Why a token was refused; logged, never answered. */
export type IdTokenRefusalReason =
  | 'malformed'
  | 'algorithm'
  | 'header'
  | 'unknown_key'
  | 'key'
  | 'signature'
  | 'issuer'
  | 'audience'
  | 'expired'
  | 'not_yet_valid'
  | 'issued_in_future'
  | 'too_old'
  | 'subject'
  | 'nonce'
  | 'email'
  | 'email_not_verified'

/** A refusal of a token: the caller answers every reason with the same `401 auth.oauth_failed`. */
export class IdTokenRefusal extends Error {
  /** @param reason - Why the token was refused. */
  constructor(readonly reason: IdTokenRefusalReason) {
    super(`id token refused: ${reason}`)
    this.name = 'IdTokenRefusal'
  }
}

/** A token split into the parts the checks read. */
export interface DecodedIdToken {
  readonly header: Readonly<Record<string, unknown>>
  readonly claims: Readonly<Record<string, unknown>>
  /** The bytes the signature covers: the first two segments and the dot between them. */
  readonly signingInput: Buffer
  readonly signature: Buffer
}

/** What the claims are checked against. */
export interface ClaimPolicy {
  /** The exact issuers accepted. */
  readonly issuers: readonly string[]
  /** The exact audiences accepted. */
  readonly audiences: readonly string[]
  /** The oldest token accepted, by `iat`, in seconds. */
  readonly maxAgeSeconds: number
}

/** Decodes one segment as a JSON object, or refuses the token as malformed. */
function decodeObject(segment: string): Readonly<Record<string, unknown>> {
  let value: unknown
  try {
    value = parseJson(bufferFrom(segment, 'base64url').toString('utf8'))
  } catch {
    // `value` stays undefined, and the check below refuses it as malformed.
  }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new IdTokenRefusal('malformed')
  }
  return value as Readonly<Record<string, unknown>>
}

/**
 * Splits a compact JWS into its header, claims, signed bytes and signature.
 *
 * @param token - The token as the client sent it.
 * @returns The decoded parts.
 * @throws {IdTokenRefusal} `malformed` for anything but three base64url segments, two of them JSON objects.
 */
export function decodeIdToken(token: string): DecodedIdToken {
  if (token.length > MAX_TOKEN_LENGTH) throw new IdTokenRefusal('malformed')
  const segments = token.split('.')
  if (segments.length !== 3 || !segments.every((segment) => SEGMENT.test(segment))) {
    throw new IdTokenRefusal('malformed')
  }
  // Exactly three, each non-empty: the check above holds it.
  const [header, payload, signature] = segments as [string, string, string]
  return {
    header: decodeObject(header),
    claims: decodeObject(payload),
    signingInput: bufferFrom(`${header}.${payload}`, 'utf8'),
    signature: bufferFrom(signature, 'base64url')
  }
}

/**
 * Checks the header against the pinned algorithm and reads the key id. `jku`, `x5u`, `jwk` and `x5c` are not read:
 * the keys come from the provider's fixed URL only.
 *
 * @param header - The decoded header.
 * @returns The key id.
 * @throws {IdTokenRefusal} `algorithm` for any algorithm but RS256, `header` for a missing key id or a `crit` list.
 */
export function readKeyId(header: Readonly<Record<string, unknown>>): string {
  if (header.alg !== ID_TOKEN_ALGORITHM) throw new IdTokenRefusal('algorithm')
  // A critical extension is one the token says must be understood, and this verifier understands none.
  if (header.crit !== undefined) throw new IdTokenRefusal('header')
  const kid = header.kid
  if (typeof kid !== 'string' || kid.length === 0 || kid.length > 256) {
    throw new IdTokenRefusal('header')
  }
  return kid
}

/**
 * Imports the public key of a JWK entry, refusing any entry that is not an RS256 signing key of 2048 bits or more.
 *
 * @param entry - The entry the key id named.
 * @returns The public key.
 * @throws {IdTokenRefusal} `key` for an entry of another type, algorithm, use or size, or one that does not import.
 */
export function importRsaKey(entry: JwkEntry): KeyObject {
  if (entry.kty !== 'RSA') throw new IdTokenRefusal('key')
  if (entry.alg !== undefined && entry.alg !== ID_TOKEN_ALGORITHM) throw new IdTokenRefusal('key')
  if (entry.use !== undefined && entry.use !== 'sig') throw new IdTokenRefusal('key')
  if (typeof entry.n !== 'string' || typeof entry.e !== 'string') throw new IdTokenRefusal('key')
  let key: KeyObject
  try {
    key = createPublicKey({ key: { kty: 'RSA', n: entry.n, e: entry.e }, format: 'jwk' })
  } catch {
    throw new IdTokenRefusal('key')
  }
  const bits = key.asymmetricKeyDetails?.modulusLength ?? 0
  if (key.asymmetricKeyType !== 'rsa' || bits < MIN_MODULUS_BITS) throw new IdTokenRefusal('key')
  return key
}

/**
 * Checks the RS256 signature of the token with the key.
 *
 * @param token - The decoded token.
 * @param key - The provider's RSA public key.
 * @throws {IdTokenRefusal} `signature` when the signature does not verify.
 */
export function checkSignature(token: DecodedIdToken, key: KeyObject): void {
  let valid: boolean
  try {
    valid = verify('sha256', token.signingInput, key, token.signature)
  } catch {
    valid = false
  }
  if (!valid) throw new IdTokenRefusal('signature')
}

/** Whether `value` is a finite number of seconds. */
function isTime(value: unknown): value is number {
  return Number.isFinite(value)
}

/** Checks `aud`: one string or a non-empty list, every member of it on the allow-list. */
function checkAudience(aud: unknown, audiences: readonly string[]): void {
  const listed = typeof aud === 'string' ? [aud] : aud
  if (!Array.isArray(listed) || listed.length === 0) throw new IdTokenRefusal('audience')
  for (const member of listed as unknown[]) {
    if (typeof member !== 'string' || !audiences.includes(member)) {
      throw new IdTokenRefusal('audience')
    }
  }
}

/**
 * Checks the registered claims: issuer, audience, subject and the three times.
 *
 * @param claims - The decoded claims.
 * @param policy - The issuers, audiences and maximum age accepted.
 * @param nowSeconds - The current time, in seconds.
 * @returns The subject.
 * @throws {IdTokenRefusal} with the reason of the first claim that fails.
 */
export function checkClaims(
  claims: Readonly<Record<string, unknown>>,
  policy: ClaimPolicy,
  nowSeconds: number
): string {
  if (typeof claims.iss !== 'string' || !policy.issuers.includes(claims.iss)) {
    throw new IdTokenRefusal('issuer')
  }
  checkAudience(claims.aud, policy.audiences)
  const { exp, iat, nbf, sub } = claims
  if (!isTime(exp) || exp + ID_TOKEN_CLOCK_SKEW_SECONDS <= nowSeconds) {
    throw new IdTokenRefusal('expired')
  }
  if (nbf !== undefined && (!isTime(nbf) || nbf - ID_TOKEN_CLOCK_SKEW_SECONDS > nowSeconds)) {
    throw new IdTokenRefusal('not_yet_valid')
  }
  if (!isTime(iat) || iat - ID_TOKEN_CLOCK_SKEW_SECONDS > nowSeconds) {
    throw new IdTokenRefusal('issued_in_future')
  }
  if (nowSeconds - iat > policy.maxAgeSeconds) throw new IdTokenRefusal('too_old')
  if (typeof sub !== 'string' || sub.length === 0 || sub.length > 255) {
    throw new IdTokenRefusal('subject')
  }
  return sub
}
