/**
 * @fileoverview The native sign-in call of the client: an app hands the server the ID token its provider's SDK
 * returned (Sign in with Apple, Google Sign-In) and receives a session or the MFA challenge.
 *
 * Separate from {@link createAuthClient} on purpose, as the workspace client is: a frontend that signs in only
 * with a password or the redirect flow never imports this, so its bundler drops all of it.
 *
 * @layer Client
 */

import {
  AUTH_OAUTH_ROUTES,
  fillRoute,
  type IdTokenProvider,
  type IdTokenSignInRequest,
  type IdTokenSignInResult
} from '@bymax-one/nest-auth/shared'

import { type AuthClientConfig, parseJsonOrThrow, resolveTransport } from './createAuthClient'

/** The native sign-in call of the typed client. */
export interface IdTokenClientMethods {
  /**
   * Signs in with a provider's ID token.
   *
   * @param provider - `google` or `apple`.
   * @param input - The ID token, the raw nonce (required for Apple), the display name and the tenant.
   * @returns The session, or `{ mfaRequired: true, mfaTempToken }` for an account with a second factor.
   * @throws {AuthClientError} `auth.oauth_failed` (401) for any token refused, `auth.service_unavailable` (503)
   *   when the server cannot fetch the provider's keys.
   */
  signInWithIdToken(
    provider: IdTokenProvider,
    input: IdTokenSignInRequest
  ): Promise<IdTokenSignInResult>
}

/**
 * Creates the native sign-in client.
 *
 * @example
 * ```typescript
 * const native = createIdTokenClient({ baseUrl: 'https://api.example.com' })
 * const result = await native.signInWithIdToken('apple', { idToken, nonce: rawNonce, name })
 * if ('mfaRequired' in result) {
 *   // complete the challenge with result.mfaTempToken
 * }
 * ```
 *
 * @param config - The client configuration, as for `createAuthClient`; pass its `authFetch` to share one refresh.
 * @returns The native sign-in call.
 */
export function createIdTokenClient(config: AuthClientConfig): IdTokenClientMethods {
  const { authFetch, url } = resolveTransport(config)
  return {
    async signInWithIdToken(provider, input): Promise<IdTokenSignInResult> {
      const path = fillRoute(AUTH_OAUTH_ROUTES.token, { provider })
      // Only the fields of the request: a caller's object may carry more, and the server refuses unknown keys.
      const body = {
        idToken: input.idToken,
        nonce: input.nonce,
        name: input.name,
        tenantId: input.tenantId
      }
      const response = await authFetch(url(path), { method: 'POST', body: JSON.stringify(body) })
      return parseJsonOrThrow<IdTokenSignInResult>(response)
    }
  }
}
