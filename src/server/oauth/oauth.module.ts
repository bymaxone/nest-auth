/**
 * Dynamic OAuth module for @bymax-one/nest-auth.
 *
 * Registers `OAuthService`, `OAuthController`, and the configured provider plugins
 * (e.g. `GoogleOAuthPlugin`) based on the resolved options. Imported conditionally
 * by `BymaxAuthModule` when the `oauth` configuration block is present.
 *
 * @remarks
 * **Dependency sharing:** `OAuthService` depends on `AuthRedisService`,
 * `TokenManagerService`, `SessionService`, and the injection tokens
 * `BYMAX_AUTH_OPTIONS`, `BYMAX_AUTH_USER_REPOSITORY`, and `BYMAX_AUTH_HOOKS`.
 * These are resolved from the importing module's (`BymaxAuthModule`) scope — they
 * must be exported by `BymaxAuthModule` and available in the DI container when
 * `OAuthModule` providers are resolved.
 *
 * **Integration pattern:** `BymaxAuthModule` registers `OAuthController` and `OAuthService`
 * in its own `controllers`/`providers` arrays, and builds the provider plugins through
 * {@link buildOAuthPlugins} — the seam that actually carries the wiring. Everything stays in
 * one DI scope, which avoids the circular-dependency problem a sub-module hits when it tries
 * to import providers that only exist in the parent.
 *
 * `OAuthModule` below is NOT on that path: it exists for standalone use and testing, where
 * the consumer supplies every external dependency (`AuthRedisService`, `TokenManagerService`,
 * `SessionService`, and the injection tokens) themselves.
 *
 * @layer Module
 */

import { Module, type DynamicModule, type Provider } from '@nestjs/common'

import {
  BYMAX_AUTH_HOOKS,
  BYMAX_AUTH_OPTIONS,
  BYMAX_AUTH_USER_REPOSITORY,
  GUARDED_USER_REPOSITORY
} from '../bymax-auth.constants'
import type { ResolvedOptions } from '../config/resolved-options'
import type { IAuthHooks } from '../interfaces/auth-hooks.interface'
import type { OAuthProviderPlugin } from '../interfaces/oauth-provider.interface'
import { AuthHooksRef, type HooksSource } from '../utils/auth-hooks-ref'
import { guardedViewProvider } from '../utils/host-read'
import { USER_REPOSITORY_CONTRACT } from '../utils/repository-contracts'
import { GoogleOAuthPlugin } from './google/google-oauth.plugin'
import { hasGoogleRedirectCredentials } from './google/google-redirect-credentials'
import { buildIdTokenVerifiers } from './id-token/id-token-verifier'
import type { OAuthIdTokenVerifier } from './id-token/id-token-verifier'
import { OAuthCallbackFlow } from './oauth-callback-flow'
import { OAUTH_ID_TOKEN_VERIFIERS, OAUTH_PLUGINS } from './oauth.constants'
import { OAuthController } from './oauth.controller'
import { OAuthService } from './oauth.service'

// ---------------------------------------------------------------------------
// Internal helpers
// ---------------------------------------------------------------------------

/**
 * Builds the list of {@link OAuthProviderPlugin} instances from the resolved options.
 *
 * Extracted as a pure function so the plugin construction logic is unit-testable
 * and reusable by both `register()` and `getOAuthProviders()`.
 *
 * @param options - Fully resolved module options.
 * @returns Array of configured provider plugin instances (empty when `oauth` is absent).
 */
export function buildOAuthPlugins(options: ResolvedOptions): OAuthProviderPlugin[] {
  const plugins: OAuthProviderPlugin[] = []

  const googleCfg = options.oauth?.google
  if (hasGoogleRedirectCredentials(googleCfg)) {
    plugins.push(
      new GoogleOAuthPlugin({
        clientId: googleCfg.clientId,
        clientSecret: googleCfg.clientSecret,
        callbackUrl: googleCfg.callbackUrl,
        // Forward custom scopes when specified; plugin defaults to ['openid', 'email', 'profile'].
        ...(googleCfg.scope ? { scope: googleCfg.scope } : {})
      })
    )
  }

  return plugins
}

/**
 * The OAuth providers `BymaxAuthModule.registerAsync()` builds once the options resolve: the plugins
 * and the ID-token verifiers, each a factory over `BYMAX_AUTH_OPTIONS`.
 *
 * @returns The two factory providers.
 */
export function oauthOptionFactories(): Provider[] {
  return [
    { provide: OAUTH_PLUGINS, useFactory: buildOAuthPlugins, inject: [BYMAX_AUTH_OPTIONS] },
    {
      provide: OAUTH_ID_TOKEN_VERIFIERS,
      useFactory: buildOAuthIdTokenVerifiers,
      inject: [BYMAX_AUTH_OPTIONS]
    }
  ]
}

/**
 * Every provider `BymaxAuthModule.registerAsync()` registers for OAuth: the option factories, the service and the
 * flow its controller delegates to.
 *
 * @returns The providers, in registration order.
 */
export function oauthRegisteredProviders(): Provider[] {
  return [...oauthOptionFactories(), OAuthService, OAuthCallbackFlow]
}

/**
 * Builds the ID-token verifiers of the native sign-in: Google when `oauth.google.idTokenAudiences` is set, Apple
 * when `oauth.apple` is.
 *
 * @param options - Fully resolved module options.
 * @returns The verifiers; empty when neither provider accepts ID tokens.
 */
export function buildOAuthIdTokenVerifiers(options: ResolvedOptions): OAuthIdTokenVerifier[] {
  const oauth = options.oauth
  return buildIdTokenVerifiers({
    ...(oauth?.google?.idTokenAudiences ? { googleAudiences: oauth.google.idTokenAudiences } : {}),
    ...(oauth?.apple ? { appleAudiences: oauth.apple.audiences } : {}),
    ...(oauth?.idTokenMaxAgeSeconds === undefined
      ? {}
      : { maxAgeSeconds: oauth.idTokenMaxAgeSeconds })
  })
}

/**
 * The hooks reference of a standalone assembly: it answers with whatever the host bound to
 * `BYMAX_AUTH_HOOKS`, or with no hooks when nothing is bound. `BymaxAuthModule` does not use it; it
 * registers the lazy {@link AuthHooksRef} instead.
 *
 * @returns The factory provider for {@link AuthHooksRef}.
 */
function standaloneHooksRef(): Provider {
  return {
    provide: AuthHooksRef,
    inject: [{ token: BYMAX_AUTH_HOOKS, optional: true }],
    useFactory: (hooks: IAuthHooks | null | undefined): HooksSource => {
      const bound = hooks ?? null
      return { get: () => bound }
    }
  }
}

// ---------------------------------------------------------------------------
// OAuthModule
// ---------------------------------------------------------------------------

/**
 * Dynamic OAuth feature module.
 *
 * For **standalone or test** assembly only. `BymaxAuthModule` does not use this class: it
 * registers `OAuthController` and `OAuthService` directly and builds the plugins through
 * {@link buildOAuthPlugins}. Reach for this when you are wiring OAuth into a module of your
 * own and supplying every external dependency yourself.
 *
 * @example
 * ```typescript
 * // Standalone assembly:
 * imports: [OAuthModule.register(resolvedOptions)]
 *
 * // …or spread the pieces into a module you already have:
 * providers: [...OAuthModule.getOAuthProviders(resolvedOptions), ...otherProviders],
 * controllers: [...OAuthModule.getOAuthControllers(), ...otherControllers]
 * ```
 */
@Module({})
export class OAuthModule {
  /**
   * Returns the provider array for inclusion in a host module's own `providers`.
   *
   * Includes `OAUTH_PLUGINS` (value provider), `OAuthService`, the hooks reference `OAuthService` reads (it
   * answers with the host's optional `BYMAX_AUTH_HOOKS`, or no hooks when none is bound) and the guarded view of
   * the host's user repository that `OAuthService` reads, built from the repository the host provides under
   * `BYMAX_AUTH_USER_REPOSITORY`.
   * All other dependencies (`AuthRedisService`, etc.) are expected to be present in the parent module's own
   * providers array.
   *
   * @param options - Fully resolved options from `resolveOptions()`.
   * @returns Provider array ready to be spread into a parent module's `providers`.
   */
  static getOAuthProviders(options: ResolvedOptions): Provider[] {
    return [
      { provide: OAUTH_PLUGINS, useValue: buildOAuthPlugins(options) },
      { provide: OAUTH_ID_TOKEN_VERIFIERS, useValue: buildOAuthIdTokenVerifiers(options) },
      OAuthService,
      OAuthCallbackFlow,
      guardedViewProvider(
        BYMAX_AUTH_USER_REPOSITORY,
        GUARDED_USER_REPOSITORY,
        USER_REPOSITORY_CONTRACT
      ),
      standaloneHooksRef()
    ]
  }

  /**
   * Returns the controller array for inclusion in a host module's own `controllers`.
   *
   * @returns Controller array containing `OAuthController`.
   */
  static getOAuthControllers(): (typeof OAuthController)[] {
    return [OAuthController]
  }

  /**
   * Standalone registration for testing or direct module import scenarios.
   *
   * The caller must provide all external dependencies (see module remarks).
   *
   * @param options - Fully resolved options from `resolveOptions()`.
   * @returns A fully configured `DynamicModule`.
   */
  static register(options: ResolvedOptions): DynamicModule {
    return {
      module: OAuthModule,
      providers: OAuthModule.getOAuthProviders(options),
      controllers: OAuthModule.getOAuthControllers(),
      exports: [OAuthService]
    }
  }
}
