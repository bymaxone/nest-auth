/**
 * NestJS injection token for the registered OAuth provider plugin array.
 *
 * Injected into {@link OAuthService} to resolve the correct plugin at runtime.
 * The value is an `OAuthProviderPlugin[]` built by the OAuthModule factory based
 * on the consumer's `oauth` configuration block.
 *
 * @layer Constants
 */
export const OAUTH_PLUGINS = Symbol('OAUTH_PLUGINS')

/**
 * NestJS injection token for the ID-token verifiers of the native sign-in, an `OAuthIdTokenVerifier[]` built from
 * `oauth.google.idTokenAudiences` and `oauth.apple.audiences`.
 */
export const OAUTH_ID_TOKEN_VERIFIERS = Symbol('OAUTH_ID_TOKEN_VERIFIERS')
