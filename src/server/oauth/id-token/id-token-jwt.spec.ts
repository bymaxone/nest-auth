/**
 * @fileoverview The pure checks of an RS256 ID token: decoding, the header, the key import, the signature and the
 * registered claims, each refusal named by its reason.
 *
 * @layer Test
 */

import { generateKeyPairSync, type KeyObject } from 'node:crypto'

import * as captured from '../../crypto/captured-crypto'
import {
  ID_TOKEN_CLOCK_SKEW_SECONDS,
  IdTokenRefusal,
  checkClaims,
  checkSignature,
  decodeIdToken,
  importRsaKey,
  readKeyId
} from './id-token-jwt'
import type { ClaimPolicy } from './id-token-jwt'
import { createSigner, segment, signToken } from '../../__tests__/id-token-signer'

const signer = createSigner('k1')
const NOW = 1_800_000_000
const POLICY: ClaimPolicy = {
  issuers: ['https://issuer.example'],
  audiences: ['client-a', 'client-b'],
  maxAgeSeconds: 600
}

/** The reason a call refused with, or `undefined` when it did not refuse. */
function reasonOf(run: () => unknown): string | undefined {
  try {
    run()
  } catch (error: unknown) {
    if (error instanceof IdTokenRefusal) return error.reason
    throw error
  }
  return undefined
}

/** Claims valid at {@link NOW}. */
function claims(extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    iss: 'https://issuer.example',
    aud: 'client-a',
    sub: 'subject',
    iat: NOW,
    exp: NOW + 3600,
    ...extra
  }
}

describe('decodeIdToken', () => {
  // Scenario: a token signed by the stand-in provider. Expected: its header, claims, signed bytes and signature.
  it('splits a compact JWS into its parts', () => {
    const token = signToken(signer, { sub: 'x' })
    const [h = '', p = '', s = ''] = token.split('.')
    const decoded = decodeIdToken(token)
    expect(decoded.header).toEqual({ alg: 'RS256', kid: 'k1', typ: 'JWT' })
    expect(decoded.claims).toEqual({ sub: 'x' })
    expect(decoded.signingInput.toString('utf8')).toBe(`${h}.${p}`)
    expect(decoded.signature).toEqual(Buffer.from(s, 'base64url'))
  })

  // Scenario: every malformed shape — segment count, alphabet, JSON, non-object JSON, length. Expected: `malformed`.
  it.each([
    ['two segments', 'a.b'],
    ['four segments', 'a.b.c.d'],
    ['an empty segment', `${segment({})}..c`],
    ['a padded segment', `${segment({})}=.${segment({})}.c`],
    ['a non-base64url character', `${segment({})}.${segment({})}.c+d`],
    ['a header that is not JSON', `${Buffer.from('{nope').toString('base64url')}.${segment({})}.c`],
    ['claims that are not JSON', `${segment({})}.${Buffer.from('nope').toString('base64url')}.c`],
    ['a header that is an array', `${segment([1])}.${segment({})}.c`],
    ['claims that are null', `${segment({})}.${segment(null)}.c`],
    ['claims that are a string', `${segment({})}.${segment('text')}.c`],
    ['a token over 8192 characters', `${segment({})}.${'a'.repeat(8192)}.c`],
    ['four segments that each decode', `${segment({})}.${segment({})}.c.d`],
    ['two segments that each decode', `${segment({})}.${segment({})}`]
  ])('refuses %s as malformed', (_name, token) => {
    expect(reasonOf(() => decodeIdToken(token))).toBe('malformed')
  })

  // Scenario: a token over 8192 characters whose three segments are otherwise sound. Expected: `malformed`. Why:
  // the length is the only check that refuses it, where a long garbage segment would fail the JSON parse anyway.
  it('refuses a long token whose segments decode', () => {
    const token = `${segment({})}.${segment({ pad: 'a'.repeat(9000) })}.c`
    expect(token.length).toBeGreaterThan(8192)
    expect(reasonOf(() => decodeIdToken(token))).toBe('malformed')
  })

  // Scenario: a refusal. Expected: an Error named for the class, whose message carries the reason.
  it('names the refusal and its reason', () => {
    const refusal = new IdTokenRefusal('nonce')
    expect(refusal).toBeInstanceOf(Error)
    expect(refusal.name).toBe('IdTokenRefusal')
    expect(refusal.message).toBe('id token refused: nonce')
  })

  // Scenario: a token of exactly 8192 characters. Expected: the bound is inclusive, so it decodes.
  it('accepts a token of exactly the maximum length', () => {
    const head = `${segment({})}.${segment({})}.`
    const token = head + 'a'.repeat(8192 - head.length)
    expect(reasonOf(() => decodeIdToken(token))).toBeUndefined()
  })
})

describe('readKeyId', () => {
  // Scenario: an RS256 header with a key id. Expected: the key id.
  it('reads the key id of an RS256 header', () => {
    expect(readKeyId({ alg: 'RS256', kid: 'k1' })).toBe('k1')
  })

  // Scenario: every algorithm but RS256, `none` and the HMAC family among them. Expected: `algorithm`.
  it.each(['none', 'HS256', 'RS384', 'PS256', 'ES256', 'rs256', undefined])(
    'refuses the algorithm %p',
    (alg) => {
      expect(reasonOf(() => readKeyId({ alg, kid: 'k1' }))).toBe('algorithm')
    }
  )

  // Scenario: a missing, empty, non-string or overlong key id, and a `crit` list. Expected: `header`.
  it.each([
    ['no key id', { alg: 'RS256' }],
    ['an empty key id', { alg: 'RS256', kid: '' }],
    ['a numeric key id', { alg: 'RS256', kid: 7 }],
    ['a key id over 256 characters', { alg: 'RS256', kid: 'k'.repeat(257) }],
    ['a crit list', { alg: 'RS256', kid: 'k1', crit: ['exp'] }]
  ])('refuses a header with %s', (_name, header) => {
    expect(reasonOf(() => readKeyId(header))).toBe('header')
  })

  // Scenario: a key id of exactly 256 characters. Expected: accepted, the bound is inclusive.
  it('accepts a key id of 256 characters', () => {
    expect(readKeyId({ alg: 'RS256', kid: 'k'.repeat(256) })).toHaveLength(256)
  })

  // Scenario: a header naming its own keys through `jku`, `x5u` and `jwk`. Expected: those fields are not read, and
  // the key id alone comes back.
  it('ignores jku, x5u and jwk', () => {
    const header = {
      alg: 'RS256',
      kid: 'k1',
      jku: 'https://attacker.example/keys',
      x5u: 'https://attacker.example/cert',
      jwk: { kty: 'RSA', n: 'AQAB', e: 'AQAB' }
    }
    expect(readKeyId(header)).toBe('k1')
  })
})

describe('importRsaKey', () => {
  // Scenario: an RS256 signing entry of 2048 bits, and the same entry with no alg and no use. Expected: an RSA key.
  it.each([
    ['named RS256 for signing', signer.jwk],
    ['without alg or use', { kty: 'RSA', n: signer.jwk.n, e: signer.jwk.e }]
  ])('imports an entry %s', (_name, entry) => {
    const key = importRsaKey(entry)
    expect(key.asymmetricKeyType).toBe('rsa')
    expect(key.asymmetricKeyDetails?.modulusLength).toBe(2048)
  })

  // Scenario: the RSA members of a real key under another type. Expected: `key`. Why: the type is the only thing
  // refusing it, because the import is told the members are RSA whatever the entry says.
  it('refuses an entry of another type that carries RSA members', () => {
    expect(reasonOf(() => importRsaKey({ ...signer.jwk, kty: 'EC' }))).toBe('key')
  })

  // Scenario: an RSA key of 1024 bits. Expected: `key`, the modulus is under 2048 bits.
  it('refuses an RSA key under 2048 bits', () => {
    const small = createSigner('small', 1024)
    expect(reasonOf(() => importRsaKey(small.jwk))).toBe('key')
  })

  // Scenario: an EC entry and an `oct` entry. Expected: `key`, only RSA is accepted.
  it.each([
    [
      'an EC key',
      {
        ...generateKeyPairSync('ec', { namedCurve: 'P-256' }).publicKey.export({ format: 'jwk' }),
        kid: 'ec'
      }
    ],
    ['an oct key', { kty: 'oct', k: Buffer.from('secret').toString('base64url'), kid: 'oct' }]
  ])('refuses %s', (_name, entry) => {
    expect(reasonOf(() => importRsaKey(entry))).toBe('key')
  })

  // Scenario: RSA entries naming another algorithm or use, missing a member, or a modulus that is not base64url (Node
  // imports it as a tiny key). Expected: `key`.
  it.each([
    ['another algorithm', { ...signer.jwk, alg: 'RS512' }],
    ['an encryption use', { ...signer.jwk, use: 'enc' }],
    ['no modulus', { kty: 'RSA', e: signer.jwk.e }],
    ['a numeric exponent', { kty: 'RSA', n: signer.jwk.n, e: 65537 }],
    ['a modulus that is not base64url', { kty: 'RSA', n: '!!', e: '!!' }]
  ])('refuses an RSA entry with %s', (_name, entry) => {
    expect(reasonOf(() => importRsaKey(entry))).toBe('key')
  })

  // Scenario: the key import throws. Expected: `key`, not the import's own error. Why: whatever the runtime refuses
  // to import is a key the library refuses, and an unhandled error would answer 500.
  it('refuses an entry the runtime does not import', () => {
    const spy = jest.spyOn(captured, 'createPublicKey').mockImplementationOnce(() => {
      throw new Error('unsupported key')
    })
    try {
      expect(reasonOf(() => importRsaKey(signer.jwk))).toBe('key')
    } finally {
      spy.mockRestore()
    }
  })

  // Scenario: the import yields a key that reports no modulus length, or a key that is not RSA. Expected: `key`; an
  // unknown size is never taken for a large one.
  it.each([
    ['reports no modulus length', { asymmetricKeyType: 'rsa', asymmetricKeyDetails: undefined }],
    ['is not RSA', { asymmetricKeyType: 'ec', asymmetricKeyDetails: { modulusLength: 4096 } }]
  ])('refuses an imported key that %s', (_name, imported) => {
    const spy = jest
      .spyOn(captured, 'createPublicKey')
      .mockReturnValueOnce(imported as unknown as KeyObject)
    try {
      expect(reasonOf(() => importRsaKey(signer.jwk))).toBe('key')
    } finally {
      spy.mockRestore()
    }
  })
})

describe('checkSignature', () => {
  // Scenario: a token verified with its own key. Expected: no refusal.
  it('accepts the signature of the key that made it', () => {
    const token = decodeIdToken(signToken(signer, { sub: 'x' }))
    expect(reasonOf(() => checkSignature(token, signer.publicKey))).toBeUndefined()
  })

  // Scenario: a token signed by another key, and a signature that is not even the right length. Expected:
  // `signature`.
  it.each([
    ['another key', signToken(createSigner('k1'), { sub: 'x' })],
    [
      'a truncated signature',
      `${signToken(signer, { sub: 'x' }).split('.').slice(0, 2).join('.')}.AAAA`
    ]
  ])('refuses a signature made with %s', (_name, raw) => {
    expect(reasonOf(() => checkSignature(decodeIdToken(raw), signer.publicKey))).toBe('signature')
  })

  // Scenario: the verification itself throws (a key that cannot verify). Expected: `signature`, never the throw.
  it('refuses when the verification throws', () => {
    const token = decodeIdToken(signToken(signer, { sub: 'x' }))
    const { privateKey } = generateKeyPairSync('ed25519')
    expect(reasonOf(() => checkSignature(token, privateKey))).toBe('signature')
  })
})

describe('checkClaims', () => {
  // Scenario: claims valid now. Expected: the subject.
  it('returns the subject of valid claims', () => {
    expect(checkClaims(claims(), POLICY, NOW)).toBe('subject')
  })

  // Scenario: an issuer not on the list, a non-string one. Expected: `issuer`.
  it.each([['https://other.example'], [7], [undefined]])('refuses the issuer %p', (iss) => {
    expect(reasonOf(() => checkClaims(claims({ iss }), POLICY, NOW))).toBe('issuer')
  })

  // Scenario: an audience list every member of which is trusted. Expected: accepted.
  it('accepts an audience list of trusted members', () => {
    expect(checkClaims(claims({ aud: ['client-a', 'client-b'] }), POLICY, NOW)).toBe('subject')
  })

  // Scenario: an untrusted audience, an empty list, a list with one untrusted member, a non-string. Expected:
  // `audience`.
  it.each([
    ['an untrusted audience', 'client-x'],
    ['an empty list', []],
    ['a list with one untrusted member', ['client-a', 'client-x']],
    ['a list with a non-string member', ['client-a', 7]],
    ['a number', 7],
    ['no audience', undefined]
  ])('refuses %s', (_name, aud) => {
    expect(reasonOf(() => checkClaims(claims({ aud }), POLICY, NOW))).toBe('audience')
  })

  // Scenario: `exp` at the edge of the skew. Expected: one second inside is accepted, the edge itself is expired.
  it('applies the skew to exp', () => {
    const skew = ID_TOKEN_CLOCK_SKEW_SECONDS
    expect(checkClaims(claims({ exp: NOW - skew + 1 }), POLICY, NOW)).toBe('subject')
    expect(reasonOf(() => checkClaims(claims({ exp: NOW - skew }), POLICY, NOW))).toBe('expired')
  })

  // Scenario: no `exp`, a string one, an infinite one. Expected: `expired`.
  it.each([[undefined], ['9999999999'], [Infinity]])('refuses an exp of %p', (exp) => {
    expect(reasonOf(() => checkClaims(claims({ exp }), POLICY, NOW))).toBe('expired')
  })

  // Scenario: `nbf` at the edge of the skew, and a non-number. Expected: the edge is accepted, one second past it and
  // a non-number are not yet valid.
  it('applies the skew to nbf', () => {
    const skew = ID_TOKEN_CLOCK_SKEW_SECONDS
    expect(checkClaims(claims({ nbf: NOW + skew }), POLICY, NOW)).toBe('subject')
    const late = claims({ nbf: NOW + skew + 1 })
    expect(reasonOf(() => checkClaims(late, POLICY, NOW))).toBe('not_yet_valid')
    expect(reasonOf(() => checkClaims(claims({ nbf: 'soon' }), POLICY, NOW))).toBe('not_yet_valid')
  })

  // Scenario: `iat` at the edge of the skew, past it, and absent. Expected: the edge is accepted, the rest refused.
  it('applies the skew to iat', () => {
    const skew = ID_TOKEN_CLOCK_SKEW_SECONDS
    expect(checkClaims(claims({ iat: NOW + skew }), POLICY, NOW)).toBe('subject')
    const future = claims({ iat: NOW + skew + 1 })
    expect(reasonOf(() => checkClaims(future, POLICY, NOW))).toBe('issued_in_future')
    expect(reasonOf(() => checkClaims(claims({ iat: undefined }), POLICY, NOW))).toBe(
      'issued_in_future'
    )
  })

  // Scenario: a token exactly the maximum age old, and one second older, its exp still in the future. Expected: the
  // first is accepted, the second is too old.
  it('refuses a token older than the maximum age even when exp is in the future', () => {
    expect(checkClaims(claims({ iat: NOW - 600 }), POLICY, NOW)).toBe('subject')
    const old = claims({ iat: NOW - 601, exp: NOW + 3600 })
    expect(reasonOf(() => checkClaims(old, POLICY, NOW))).toBe('too_old')
  })

  // Scenario: a missing, empty, non-string or overlong subject. Expected: `subject`.
  it.each([[undefined], [''], [7], ['s'.repeat(256)]])('refuses the subject %p', (sub) => {
    expect(reasonOf(() => checkClaims(claims({ sub }), POLICY, NOW))).toBe('subject')
  })

  // Scenario: a subject of exactly 255 characters. Expected: accepted.
  it('accepts a subject of 255 characters', () => {
    expect(checkClaims(claims({ sub: 's'.repeat(255) }), POLICY, NOW)).toHaveLength(255)
  })
})
