/**
 * @fileoverview The Google and Apple ID-token verifiers over a stand-in JWKS: one named test per refusal, each
 * answering the same `401 auth.oauth_failed` and logging its own reason, the JWKS failure answering 503, and the
 * profile each provider's claims produce.
 *
 * @layer Test
 */

import { createHash, generateKeyPairSync } from 'node:crypto'

import { Logger } from '@nestjs/common'

import { DEFAULT_ID_TOKEN_MAX_AGE_SECONDS, buildIdTokenVerifiers } from './id-token-verifier'
import type { OAuthIdTokenVerifier } from './id-token-verifier'
import { AUTH_ERROR_CODES } from '../../errors/auth-error-codes'
import { AuthException } from '../../errors/auth-exception'
import {
  createSigner,
  jwksResponse,
  segment,
  signHs256,
  signToken,
  validClaims
} from '../../__tests__/id-token-signer'

const GOOGLE_ISS = 'https://accounts.google.com'
const APPLE_ISS = 'https://appleid.apple.com'
const GOOGLE_AUD = 'google-client.apps.googleusercontent.com'
const APPLE_AUD = 'com.example.app'
const RAW_NONCE = 'raw-nonce-0123456789'
const HASHED_NONCE = createHash('sha256').update(RAW_NONCE).digest('hex')

const signer = createSigner('k1')

/** The verifiers, Google first, over a fetch the test controls. */
function build(maxAgeSeconds?: number): {
  google: OAuthIdTokenVerifier
  apple: OAuthIdTokenVerifier
} {
  const [google, apple] = buildIdTokenVerifiers({
    googleAudiences: [GOOGLE_AUD],
    appleAudiences: [APPLE_AUD],
    ...(maxAgeSeconds === undefined ? {} : { maxAgeSeconds }),
    limits: { refetchIntervalMs: 0, timeoutMs: 50 }
  })
  if (google === undefined || apple === undefined) throw new Error('both verifiers expected')
  return { google, apple }
}

/** Valid Google claims, with overrides. */
function googleClaims(extra: Record<string, unknown> = {}): Record<string, unknown> {
  return validClaims(GOOGLE_ISS, GOOGLE_AUD, {
    email: 'Person@Example.com',
    email_verified: true,
    ...extra
  })
}

/** Valid Apple claims, with overrides. */
function appleClaims(extra: Record<string, unknown> = {}): Record<string, unknown> {
  return validClaims(APPLE_ISS, APPLE_AUD, {
    nonce: HASHED_NONCE,
    email: 'person@example.com',
    email_verified: 'true',
    ...extra
  })
}

describe('ID-token verifiers', () => {
  let fetchSpy: jest.SpyInstance
  let warn: jest.SpyInstance
  let verifiers: { google: OAuthIdTokenVerifier; apple: OAuthIdTokenVerifier }

  beforeEach(() => {
    fetchSpy = jest
      .spyOn(global, 'fetch')
      .mockImplementation(() => Promise.resolve(jwksResponse([signer.jwk])))
    warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined)
    jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined)
    verifiers = build()
  })

  afterEach(() => {
    jest.restoreAllMocks()
  })

  /**
   * Asserts the refusal every failure shares — `401 auth.oauth_failed`, no detail — and the reason only the log
   * carries.
   */
  async function expectRefused(run: Promise<unknown>, reason: string): Promise<void> {
    const error: unknown = await run.then(
      () => undefined,
      (caught: unknown) => caught
    )
    expect(error).toBeInstanceOf(AuthException)
    const exception = error as AuthException
    expect(exception.getStatus()).toBe(401)
    expect(exception.getResponse()).toEqual({
      error: expect.objectContaining({ code: AUTH_ERROR_CODES.OAUTH_FAILED, details: null })
    })
    const logged = JSON.stringify(warn.mock.calls)
    expect(logged).toContain(reason)
    expect(logged).toMatch(/"via":"(google|apple)"/)
    // The logger carries the verifier's name, the context a host's log pipeline filters on.
    expect((warn.mock.instances[0] as { context?: string }).context).toBe('IdTokenVerifier')
  }

  describe('the providers built', () => {
    // Scenario: only Google has audiences, then none. Expected: one verifier, then none; the default maximum age is
    // ten minutes.
    it('builds a verifier only for a provider with audiences', () => {
      expect(buildIdTokenVerifiers({ googleAudiences: [GOOGLE_AUD] }).map((v) => v.name)).toEqual([
        'google'
      ])
      expect(buildIdTokenVerifiers({ appleAudiences: [] })).toEqual([])
      expect(buildIdTokenVerifiers({}).map((v) => v.name)).toEqual([])
      expect(DEFAULT_ID_TOKEN_MAX_AGE_SECONDS).toBe(600)
    })

    // Scenario: the JWKS URL each provider fetches. Expected: the fixed URL of that provider.
    it('fetches each provider from its fixed URL', async () => {
      await verifiers.google.verifyIdToken({ idToken: signToken(signer, googleClaims()) })
      await verifiers.apple.verifyIdToken({
        idToken: signToken(signer, appleClaims()),
        nonce: RAW_NONCE
      })
      expect(fetchSpy.mock.calls.map(([url]) => url as string)).toEqual([
        'https://www.googleapis.com/oauth2/v3/certs',
        'https://appleid.apple.com/auth/keys'
      ])
    })
  })

  describe('Google', () => {
    // Scenario: a valid Google token with a verified address, a name and a picture. Expected: the profile.
    it('verifies a token into a profile', async () => {
      const claims = googleClaims({ name: 'Person', picture: 'https://pic.example/a.png' })
      await expect(
        verifiers.google.verifyIdToken({ idToken: signToken(signer, claims), name: 'Ignored' })
      ).resolves.toEqual({
        provider: 'google',
        providerId: 'provider-subject-1',
        email: 'Person@Example.com',
        emailVerified: true,
        name: 'Person',
        avatar: 'https://pic.example/a.png'
      })
    })

    // Scenario: a token without a name claim, the client sending one. Expected: the client's name.
    it('takes the client name when the token has none', async () => {
      const profile = await verifiers.google.verifyIdToken({
        idToken: signToken(signer, googleClaims()),
        name: 'From App'
      })
      expect(profile.name).toBe('From App')
      expect(profile.avatar).toBeUndefined()
    })

    // Scenario: an empty name claim. Expected: no name on the profile, not an empty one.
    it('keeps no name for an empty name claim', async () => {
      const profile = await verifiers.google.verifyIdToken({
        idToken: signToken(signer, googleClaims({ name: '' }))
      })
      expect('name' in profile).toBe(false)
    })

    // Scenario: the issuer without its scheme, which Google also uses. Expected: accepted.
    it('accepts the issuer without its scheme', async () => {
      const claims = googleClaims({ iss: 'accounts.google.com' })
      await expect(
        verifiers.google.verifyIdToken({ idToken: signToken(signer, claims) })
      ).resolves.toMatchObject({ providerId: 'provider-subject-1' })
    })

    // Scenario: the client sends a nonce that matches the token's. Expected: accepted.
    it('accepts a matching nonce', async () => {
      const claims = googleClaims({ nonce: RAW_NONCE })
      await expect(
        verifiers.google.verifyIdToken({ idToken: signToken(signer, claims), nonce: RAW_NONCE })
      ).resolves.toMatchObject({ provider: 'google' })
    })

    // Scenario: the client sends `nonce: null`, which the request body admits, and the token carries a nonce.
    // Expected: no nonce, so the token is accepted as when the field is omitted; never a TypeError.
    it('reads a null nonce as no nonce', async () => {
      const claims = googleClaims({ nonce: RAW_NONCE })
      await expect(
        verifiers.google.verifyIdToken({ idToken: signToken(signer, claims), nonce: null })
      ).resolves.toMatchObject({ provider: 'google' })
    })

    // Scenario: email_verified false. Expected: refused.
    it('refuses email_verified false', async () => {
      const token = signToken(signer, googleClaims({ email_verified: false }))
      await expectRefused(verifiers.google.verifyIdToken({ idToken: token }), 'email_not_verified')
    })

    // Scenario: email_verified as the string "true" — Google sends a boolean. Expected: refused.
    it('refuses email_verified as a string', async () => {
      const token = signToken(signer, googleClaims({ email_verified: 'true' }))
      await expectRefused(verifiers.google.verifyIdToken({ idToken: token }), 'email_not_verified')
    })

    // Scenario: a token without an address, or with an empty one. Expected: refused.
    it.each([[undefined], ['']])('refuses the email %p', async (email) => {
      const token = signToken(signer, googleClaims({ email }))
      await expectRefused(verifiers.google.verifyIdToken({ idToken: token }), 'email')
    })

    // Scenario: the client sends a nonce the token does not carry, or another one. Expected: refused.
    it.each([
      ['missing from the token', undefined],
      ['different in the token', 'another-nonce']
    ])('refuses a nonce %s', async (_name, nonce) => {
      const token = signToken(signer, googleClaims({ nonce }))
      await expectRefused(
        verifiers.google.verifyIdToken({ idToken: token, nonce: RAW_NONCE }),
        'nonce'
      )
    })
  })

  describe('Apple', () => {
    // Scenario: a valid Apple token, the raw nonce, the name the app received. Expected: the profile, verified.
    it('verifies a token and its hashed nonce into a profile', async () => {
      const token = signToken(signer, appleClaims())
      await expect(
        verifiers.apple.verifyIdToken({ idToken: token, nonce: RAW_NONCE, name: 'Person' })
      ).resolves.toEqual({
        provider: 'apple',
        providerId: 'provider-subject-1',
        email: 'person@example.com',
        emailVerified: true,
        name: 'Person'
      })
    })

    // Scenario: email_verified as a boolean true. Expected: verified.
    it('accepts email_verified as a boolean', async () => {
      const token = signToken(signer, appleClaims({ email_verified: true }))
      const profile = await verifiers.apple.verifyIdToken({ idToken: token, nonce: RAW_NONCE })
      expect(profile.emailVerified).toBe(true)
    })

    // Scenario: email_verified false, "false", or absent. Expected: the profile is not verified.
    it.each([[false], ['false'], [undefined]])(
      'does not verify the address for email_verified %p',
      async (verified) => {
        const token = signToken(signer, appleClaims({ email_verified: verified }))
        const profile = await verifiers.apple.verifyIdToken({ idToken: token, nonce: RAW_NONCE })
        expect(profile.emailVerified).toBe(false)
      }
    )

    // Scenario: a token without an address — every sign-in after the first. Expected: a profile with no address,
    // not verified.
    it('verifies a token without an email', async () => {
      const token = signToken(signer, appleClaims({ email: undefined, email_verified: undefined }))
      const profile = await verifiers.apple.verifyIdToken({ idToken: token, nonce: RAW_NONCE })
      expect(profile).toEqual({
        provider: 'apple',
        providerId: 'provider-subject-1',
        email: '',
        emailVerified: false
      })
    })

    // Scenario: no address, but `email_verified` says "true". Expected: not verified, there is no address to verify.
    it('does not verify a missing address', async () => {
      const token = signToken(signer, appleClaims({ email: undefined, email_verified: 'true' }))
      const profile = await verifiers.apple.verifyIdToken({ idToken: token, nonce: RAW_NONCE })
      expect(profile.emailVerified).toBe(false)
    })

    // Scenario: a private relay address. Expected: kept as the address, verified as Apple says.
    it('keeps a private relay address', async () => {
      const relay = 'abc123@privaterelay.appleid.com'
      const claims = appleClaims({ email: relay, is_private_email: 'true' })
      const token = signToken(signer, claims)
      const profile = await verifiers.apple.verifyIdToken({ idToken: token, nonce: RAW_NONCE })
      expect(profile).toMatchObject({ email: relay, emailVerified: true })
    })

    // Scenario: an address claim that is present but empty or null. Expected: refused. Why: an absent
    // claim is the only "no address" a sign-in may carry, and the default hook keeps a subject link
    // only for that one, so an empty claim must never read as absent.
    it.each([[''], [null]])('refuses a present email claim %p', async (email) => {
      const token = signToken(signer, appleClaims({ email }))
      await expectRefused(
        verifiers.apple.verifyIdToken({ idToken: token, nonce: RAW_NONCE }),
        'email'
      )
    })

    // Scenario: an address claim that is not a string. Expected: refused.
    it('refuses an email that is not a string', async () => {
      const token = signToken(signer, appleClaims({ email: 7 }))
      await expectRefused(
        verifiers.apple.verifyIdToken({ idToken: token, nonce: RAW_NONCE }),
        'email'
      )
    })

    // Scenario: the client sends no nonce. Expected: refused, Apple requires it.
    it('refuses a missing nonce', async () => {
      const token = signToken(signer, appleClaims())
      await expectRefused(verifiers.apple.verifyIdToken({ idToken: token }), 'nonce')
    })

    // Scenario: the client sends `nonce: null`, which the request body admits. Expected: refused as a missing
    // nonce, never a TypeError.
    it('refuses a null nonce', async () => {
      const token = signToken(signer, appleClaims())
      await expectRefused(verifiers.apple.verifyIdToken({ idToken: token, nonce: null }), 'nonce')
    })

    // Scenario: the token carries no nonce. Expected: refused.
    it('refuses a token without a nonce claim', async () => {
      const token = signToken(signer, appleClaims({ nonce: undefined }))
      await expectRefused(
        verifiers.apple.verifyIdToken({ idToken: token, nonce: RAW_NONCE }),
        'nonce'
      )
    })

    // Scenario: the raw nonce does not hash to the token's, and the raw nonce itself is in the token. Expected:
    // refused both times; only the hash of the raw nonce matches.
    it.each([
      ['another raw nonce', HASHED_NONCE, 'another-nonce'],
      ['the raw nonce in the token', RAW_NONCE, RAW_NONCE]
    ])('refuses a nonce mismatch: %s', async (_name, inToken, sent) => {
      const token = signToken(signer, appleClaims({ nonce: inToken }))
      await expectRefused(verifiers.apple.verifyIdToken({ idToken: token, nonce: sent }), 'nonce')
    })
  })

  describe('refusals shared by both providers', () => {
    // Scenario: an HS256 token whose HMAC secret is the provider's public key. Expected: refused on the algorithm,
    // before any key is read.
    it('refuses algorithm confusion: HS256 signed with the public key', async () => {
      const pem = signer.publicKey.export({ format: 'pem', type: 'spki' })
      const token = signHs256(pem, googleClaims(), { kid: 'k1' })
      await expectRefused(verifiers.google.verifyIdToken({ idToken: token }), 'algorithm')
      expect(fetchSpy).not.toHaveBeenCalled()
    })

    // Scenario: alg none with an empty signature, and with any signature. Expected: refused.
    it('refuses alg none', async () => {
      const head = `${segment({ alg: 'none', kid: 'k1' })}.${segment(googleClaims())}`
      await expectRefused(verifiers.google.verifyIdToken({ idToken: `${head}.` }), 'malformed')
      await expectRefused(verifiers.google.verifyIdToken({ idToken: `${head}.AAAA` }), 'algorithm')
    })

    // Scenario: an audience that is another app's. Expected: refused.
    it('refuses a wrong aud', async () => {
      const token = signToken(signer, googleClaims({ aud: 'another-client' }))
      await expectRefused(verifiers.google.verifyIdToken({ idToken: token }), 'audience')
    })

    // Scenario: Apple's audience presented to Google. Expected: refused, the allow-lists are per provider.
    it('refuses an audience of the other provider', async () => {
      const token = signToken(signer, googleClaims({ aud: APPLE_AUD }))
      await expectRefused(verifiers.google.verifyIdToken({ idToken: token }), 'audience')
    })

    // Scenario: a Google token presented as Apple's. Expected: refused on the issuer.
    it('refuses a wrong iss', async () => {
      const token = signToken(signer, appleClaims({ iss: GOOGLE_ISS }))
      await expectRefused(
        verifiers.apple.verifyIdToken({ idToken: token, nonce: RAW_NONCE }),
        'issuer'
      )
    })

    // Scenario: a token whose exp passed more than the skew ago. Expected: refused.
    it('refuses an expired token', async () => {
      const now = Math.floor(Date.now() / 1000)
      const token = signToken(signer, googleClaims({ iat: now - 300, exp: now - 61 }))
      await expectRefused(verifiers.google.verifyIdToken({ idToken: token }), 'expired')
    })

    // Scenario: a token issued more than the skew in the future. Expected: refused.
    it('refuses an iat in the future', async () => {
      const now = Math.floor(Date.now() / 1000)
      const token = signToken(signer, googleClaims({ iat: now + 120 }))
      await expectRefused(verifiers.google.verifyIdToken({ idToken: token }), 'issued_in_future')
    })

    // Scenario: a token not valid before a time more than the skew ahead. Expected: refused.
    it('refuses an nbf in the future', async () => {
      const now = Math.floor(Date.now() / 1000)
      const token = signToken(signer, googleClaims({ nbf: now + 120 }))
      await expectRefused(verifiers.google.verifyIdToken({ idToken: token }), 'not_yet_valid')
    })

    // Scenario: a token issued eleven minutes ago whose exp is still an hour away. Expected: refused at the default
    // maximum age; a verifier configured for longer accepts it.
    it('refuses a token older than the max age even when exp is in the future', async () => {
      const now = Math.floor(Date.now() / 1000)
      const token = signToken(signer, googleClaims({ iat: now - 660, exp: now + 3600 }))
      await expectRefused(verifiers.google.verifyIdToken({ idToken: token }), 'too_old')
      const lenient = build(900)
      await expect(lenient.google.verifyIdToken({ idToken: token })).resolves.toMatchObject({
        provider: 'google'
      })
    })

    // Scenario: a key id the provider does not publish, the document refetched once. Expected: refused as an
    // unknown key after exactly one refetch.
    it('refuses an unknown kid after one refetch', async () => {
      await verifiers.google.verifyIdToken({ idToken: signToken(signer, googleClaims()) })
      const stranger = createSigner('k-unknown')
      const token = signToken(stranger, googleClaims())
      await expectRefused(verifiers.google.verifyIdToken({ idToken: token }), 'unknown_key')
      expect(fetchSpy).toHaveBeenCalledTimes(2)
    })

    // Scenario: the JWKS cannot be fetched. Expected: 503 auth.service_unavailable, not the 401.
    it('answers 503 when the JWKS fetch fails', async () => {
      fetchSpy.mockRejectedValueOnce(new TypeError('fetch failed'))
      const token = signToken(signer, googleClaims())
      const error: unknown = await verifiers.google.verifyIdToken({ idToken: token }).then(
        () => undefined,
        (caught: unknown) => caught
      )
      expect(error).toBeInstanceOf(AuthException)
      expect((error as AuthException).getStatus()).toBe(503)
      expect((error as AuthException).getResponse()).toEqual({
        error: expect.objectContaining({ code: AUTH_ERROR_CODES.SERVICE_UNAVAILABLE })
      })
    })

    // Scenario: the kid names an EC key, then an oct key. Expected: refused on the key type.
    it.each([
      [
        'EC',
        {
          ...generateKeyPairSync('ec', { namedCurve: 'P-256' }).publicKey.export({ format: 'jwk' }),
          kid: 'k1',
          alg: 'RS256'
        }
      ],
      ['oct', { kty: 'oct', k: 'c2VjcmV0', kid: 'k1', alg: 'RS256' }]
    ])('refuses an %s key', async (_name, entry) => {
      fetchSpy.mockImplementation(() => Promise.resolve(jwksResponse([entry])))
      const token = signToken(signer, googleClaims())
      await expectRefused(verifiers.google.verifyIdToken({ idToken: token }), 'key')
    })

    // Scenario: the kid names an RSA key of 1024 bits, and the token is signed with it. Expected: refused on the
    // key size before the signature is checked.
    it('refuses an RSA key under 2048 bits', async () => {
      const small = createSigner('k1', 1024)
      fetchSpy.mockImplementation(() => Promise.resolve(jwksResponse([small.jwk])))
      const token = signToken(small, googleClaims())
      await expectRefused(verifiers.google.verifyIdToken({ idToken: token }), 'key')
    })

    // Scenario: a token signed by a key other than the one its kid names. Expected: refused.
    it('refuses a bad signature', async () => {
      const forger = createSigner('k1')
      const token = signToken(forger, googleClaims())
      await expectRefused(verifiers.google.verifyIdToken({ idToken: token }), 'signature')
    })

    // Scenario: claims altered after signing. Expected: refused.
    it('refuses claims altered after signing', async () => {
      const [h = '', , s = ''] = signToken(signer, googleClaims()).split('.')
      const altered = `${h}.${segment(googleClaims({ sub: 'someone-else' }))}.${s}`
      await expectRefused(verifiers.google.verifyIdToken({ idToken: altered }), 'signature')
    })

    // Scenario: tokens malformed in their segments, their base64url, their JSON. Expected: refused, no fetch.
    it.each([
      ['two segments', 'abc.def'],
      ['bad base64url', 'a+b.c/d.e=f'],
      ['bad JSON', `${Buffer.from('{').toString('base64url')}.${segment({})}.sig`]
    ])('refuses a malformed token: %s', async (_name, idToken) => {
      await expectRefused(verifiers.google.verifyIdToken({ idToken }), 'malformed')
      expect(fetchSpy).not.toHaveBeenCalled()
    })

    // Scenario: a header naming its own keys — jku and x5u pointing elsewhere, an embedded jwk of the attacker's
    // key — on a token signed by that key. Expected: refused on the signature; the keys come from the fixed URL
    // only, which is the only URL fetched.
    it('ignores jku, x5u and jwk in the header', async () => {
      const attacker = createSigner('k1')
      const header = {
        jku: 'https://attacker.example/keys',
        x5u: 'https://attacker.example/cert.pem',
        jwk: attacker.jwk
      }
      const token = signToken(attacker, googleClaims(), header)
      await expectRefused(verifiers.google.verifyIdToken({ idToken: token }), 'signature')
      expect(fetchSpy.mock.calls.map(([url]) => url as string)).toEqual([
        'https://www.googleapis.com/oauth2/v3/certs'
      ])
    })
  })
})
