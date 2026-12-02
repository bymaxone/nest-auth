/**
 * @fileoverview Local stand-ins for an ID-token provider: RSA keys generated in the test, the JWKS document that
 * publishes them, tokens signed with them, and a `fetch` answer carrying the document. No test reaches a real
 * provider.
 *
 * @layer Test
 */

import type { KeyObject } from 'node:crypto'

import { nodeCrypto } from '../crypto/captured-crypto'

// Taken from the captured module: no source file under `src/server` imports a value from `node:crypto` but that one.
const { createHmac, generateKeyPairSync, sign } = nodeCrypto

/** A signing key of the stand-in provider and its JWKS entry. */
export interface TestSigner {
  readonly kid: string
  readonly privateKey: KeyObject
  readonly publicKey: KeyObject
  /** The public key as the provider publishes it. */
  readonly jwk: Record<string, unknown>
}

/** Encodes a JSON value as one base64url segment. */
export function segment(value: unknown): string {
  return Buffer.from(JSON.stringify(value), 'utf8').toString('base64url')
}

/**
 * Generates an RSA key and its JWKS entry.
 *
 * @param kid - The key id.
 * @param modulusLength - The modulus size, in bits.
 */
export function createSigner(kid = 'test-key-1', modulusLength = 2048): TestSigner {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength })
  const exported = publicKey.export({ format: 'jwk' })
  return { kid, privateKey, publicKey, jwk: { ...exported, kid, alg: 'RS256', use: 'sig' } }
}

/**
 * Signs a token with RS256, whatever its header says, so a test can state any header.
 *
 * @param signer - The key.
 * @param claims - The payload.
 * @param header - Fields merged over `{ alg: 'RS256', kid, typ: 'JWT' }`.
 */
export function signToken(
  signer: TestSigner,
  claims: Record<string, unknown>,
  header: Record<string, unknown> = {}
): string {
  const input = `${segment({ alg: 'RS256', kid: signer.kid, typ: 'JWT', ...header })}.${segment(claims)}`
  const signature = sign('sha256', Buffer.from(input, 'utf8'), signer.privateKey)
  return `${input}.${signature.toString('base64url')}`
}

/**
 * Signs a token with HMAC-SHA256 under the given secret: the algorithm-confusion attack, where the secret is the
 * provider's public key.
 */
export function signHs256(
  secret: string | Buffer,
  claims: Record<string, unknown>,
  header: Record<string, unknown>
): string {
  const input = `${segment({ alg: 'HS256', typ: 'JWT', ...header })}.${segment(claims)}`
  const mac = createHmac('sha256', secret).update(input).digest('base64url')
  return `${input}.${mac}`
}

/** A `fetch` answer carrying a JWKS document. */
export function jwksResponse(keys: readonly unknown[], init: ResponseInit = {}): Response {
  return new Response(JSON.stringify({ keys }), {
    status: 200,
    headers: { 'content-type': 'application/json' },
    ...init
  })
}

/** The claims of a token valid now, for the given issuer and audience. */
export function validClaims(
  iss: string,
  aud: string,
  extra: Record<string, unknown> = {}
): Record<string, unknown> {
  const now = Math.floor(Date.now() / 1000)
  return { iss, aud, sub: 'provider-subject-1', iat: now, exp: now + 3600, ...extra }
}
