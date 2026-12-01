/**
 * @fileoverview The ID-token verifiers of the native sign-in: Google and Apple, each a fixed JWKS URL, fixed issuers
 * and the claim rules of its provider, over the shared RS256 checks.
 *
 * Every refusal of a token answers the same `401 auth.oauth_failed`, whatever the cause, and only the log names the
 * cause. A JWKS that cannot be fetched answers `503 auth.service_unavailable`.
 *
 * @layer Service
 */

import { Logger } from '@nestjs/common'

import {
  IdTokenRefusal,
  checkClaims,
  checkSignature,
  decodeIdToken,
  importRsaKey,
  readKeyId
} from './id-token-jwt'
import type { ClaimPolicy, IdTokenProvider } from './id-token-jwt'
import { JwksClient } from './jwks-client'
import type { JwksClientLimits } from './jwks-client'
import { sha256, timingSafeCompare } from '../../crypto/secure-token'
import { AUTH_ERROR_CODES } from '../../errors/auth-error-codes'
import { AuthException } from '../../errors/auth-exception'
import type { OAuthProfile } from '../../interfaces/oauth-provider.interface'
import { logEvent } from '../../observability/log-event'
import { PinnedAll, checked, pinned } from '../../utils/settle'

/** The default oldest token accepted, by `iat`, in seconds. */
export const DEFAULT_ID_TOKEN_MAX_AGE_SECONDS = 600

/** What a native client sends to sign in with a provider's ID token. */
export interface IdTokenSignIn {
  /** The provider's ID token, a compact JWS. */
  readonly idToken: string
  /**
   * The raw nonce the client generated for this sign-in. Required for Apple; checked for Google when sent. `null` is
   * no nonce: the request body admits it, because `@IsOptional()` skips validation for `null`.
   */
  readonly nonce?: string | null
  /** A display name the client got from the provider; Apple hands it to the app, never in the token. */
  readonly name?: string
}

/** A verifier of one provider's ID tokens. */
export interface OAuthIdTokenVerifier {
  /** The provider's name, the route segment. */
  readonly name: string
  /**
   * Verifies the token and normalizes its claims into a profile.
   *
   * @throws {AuthException} `auth.oauth_failed` for any token refused, `auth.service_unavailable` when the keys
   *   cannot be fetched.
   */
  verifyIdToken(input: IdTokenSignIn): Promise<OAuthProfile>
}

/** The rules a provider adds to the shared checks. */
interface ProviderRules {
  readonly name: IdTokenProvider
  readonly jwksUrl: string
  readonly issuers: readonly string[]
  /** Checks the `nonce` claim against what the client sent. */
  checkNonce(claims: Readonly<Record<string, unknown>>, nonce: string | undefined): void
  /** Builds the profile from the verified claims. */
  toProfile(
    subject: string,
    claims: Readonly<Record<string, unknown>>,
    input: IdTokenSignIn
  ): OAuthProfile
}

/** Adds the optional display name and avatar to a profile. */
function withNames(profile: OAuthProfile, name: unknown, avatar: unknown): OAuthProfile {
  if (typeof name === 'string' && name.length > 0) profile.name = name
  if (typeof avatar === 'string' && avatar.length > 0) profile.avatar = avatar
  return profile
}

/**
 * Google: the token's `nonce` is the nonce the client passed, checked when the client sends one, and the address
 * must be present and verified: `email_verified` strictly `true`.
 */
const GOOGLE_RULES: ProviderRules = {
  name: 'google',
  jwksUrl: 'https://www.googleapis.com/oauth2/v3/certs',
  issuers: ['https://accounts.google.com', 'accounts.google.com'],
  checkNonce(claims, nonce) {
    if (nonce === undefined) return
    if (typeof claims.nonce !== 'string' || !timingSafeCompare(claims.nonce, nonce)) {
      throw new IdTokenRefusal('nonce')
    }
  },
  toProfile(subject, claims, input) {
    if (typeof claims.email !== 'string' || claims.email.length === 0) {
      throw new IdTokenRefusal('email')
    }
    if (claims.email_verified !== true) throw new IdTokenRefusal('email_not_verified')
    const profile = { provider: 'google', providerId: subject, email: claims.email }
    return withNames({ ...profile, emailVerified: true }, claims.name ?? input.name, claims.picture)
  }
}

/**
 * Apple: the nonce is required, and the token's `nonce` is the SHA-256 (hex) of the raw nonce the client sends. The
 * address may be absent (it is only in the first token of an app, and a later sign-in resolves by the subject), and
 * `email_verified` is a boolean or the string `"true"`; anything else is not a verification.
 */
const APPLE_RULES: ProviderRules = {
  name: 'apple',
  jwksUrl: 'https://appleid.apple.com/auth/keys',
  issuers: ['https://appleid.apple.com'],
  checkNonce(claims, nonce) {
    if (nonce === undefined || typeof claims.nonce !== 'string') throw new IdTokenRefusal('nonce')
    if (!timingSafeCompare(claims.nonce, sha256(nonce))) throw new IdTokenRefusal('nonce')
  },
  toProfile(subject, claims, input) {
    // Only an absent claim means "no address": the default hook keeps a subject link for exactly
    // that, so a present claim that is empty or not a string is refused.
    const email = claims.email === undefined ? '' : claims.email
    if (typeof email !== 'string' || (claims.email !== undefined && email.length === 0)) {
      throw new IdTokenRefusal('email')
    }
    const verified = claims.email_verified === true || claims.email_verified === 'true'
    const profile = { provider: 'apple', providerId: subject, email }
    return withNames({ ...profile, emailVerified: email.length > 0 && verified }, input.name, '')
  }
}

/** The verifier of one provider: the shared RS256 checks, the provider's keys and its rules. */
@PinnedAll()
export class IdTokenVerifier implements OAuthIdTokenVerifier {
  private readonly logger = new Logger('IdTokenVerifier')

  /** The provider's name. */
  readonly name: IdTokenProvider

  /**
   * @param rules - The provider's URL, issuers and claim rules.
   * @param policy - The audiences and the maximum age accepted.
   * @param keys - The provider's keys.
   */
  constructor(
    private readonly rules: ProviderRules,
    private readonly policy: ClaimPolicy,
    private readonly keys: JwksClient
  ) {
    this.name = rules.name
  }

  /** {@inheritDoc OAuthIdTokenVerifier.verifyIdToken} */
  async verifyIdToken(input: IdTokenSignIn): Promise<OAuthProfile> {
    try {
      const token = decodeIdToken(input.idToken)
      const kid = readKeyId(token.header)
      const entry = await pinned(this.keys.findKey(kid))
      if (entry === undefined) throw new IdTokenRefusal('unknown_key')
      checkSignature(token, importRsaKey(entry))
      const subject = checkClaims(token.claims, this.policy, Math.floor(Date.now() / 1000))
      this.rules.checkNonce(token.claims, input.nonce ?? undefined)
      return checked(this.rules.toProfile(subject, token.claims, input))
    } catch (error: unknown) {
      if (!(error instanceof IdTokenRefusal)) throw error
      // Both closed unions: the provider this verifier was built for, and why the library refused.
      const via = this.name
      const { reason } = error
      logEvent(this.logger, 'AUTH_OAUTH_ID_TOKEN_REFUSED', { via, reason })
      throw new AuthException(AUTH_ERROR_CODES.OAUTH_FAILED)
    }
  }
}

/** The configuration the verifiers are built from. */
export interface IdTokenVerifierConfig {
  /** The audiences of Google ID tokens; no Google verifier without them. */
  readonly googleAudiences?: readonly string[]
  /** The audiences of Apple ID tokens; no Apple verifier without them. */
  readonly appleAudiences?: readonly string[]
  /** The oldest token accepted, by `iat`, in seconds. */
  readonly maxAgeSeconds?: number
  /** The bounds of the JWKS fetch and cache. */
  readonly limits?: JwksClientLimits
}

/**
 * Builds a verifier for each provider configured with audiences.
 *
 * @param config - The audiences per provider, the maximum age and the JWKS limits.
 * @returns The verifiers, by provider name.
 */
export function buildIdTokenVerifiers(config: IdTokenVerifierConfig): OAuthIdTokenVerifier[] {
  const verifiers: OAuthIdTokenVerifier[] = []
  const maxAgeSeconds = config.maxAgeSeconds ?? DEFAULT_ID_TOKEN_MAX_AGE_SECONDS
  const providers: [ProviderRules, readonly string[] | undefined][] = [
    [GOOGLE_RULES, config.googleAudiences],
    [APPLE_RULES, config.appleAudiences]
  ]
  for (const [rules, audiences] of providers) {
    if (audiences === undefined || audiences.length === 0) continue
    const keys = new JwksClient(rules.name, rules.jwksUrl, config.limits)
    const policy: ClaimPolicy = { issuers: rules.issuers, audiences: [...audiences], maxAgeSeconds }
    verifiers.push(new IdTokenVerifier(rules, policy, keys))
  }
  return verifiers
}
