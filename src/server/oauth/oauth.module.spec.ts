/**
 * Tests for OAuthModule — buildOAuthPlugins() and static module helpers.
 *
 * Strategy: pure unit tests — no NestJS DI compilation needed.
 * buildOAuthPlugins() is a pure function; the static OAuthModule helpers return plain
 * arrays/objects that can be verified without spinning up a container.
 *
 * Special setup: none — GoogleOAuthPlugin is instantiated directly via buildOAuthPlugins.
 * Its authorizeUrl() is used to inspect internal scope state through the public API.
 */

import {
  BYMAX_AUTH_HOOKS,
  BYMAX_AUTH_OPTIONS,
  BYMAX_AUTH_USER_REPOSITORY,
  GUARDED_USER_REPOSITORY
} from '../bymax-auth.constants'
import type { ResolvedOptions } from '../config/resolved-options'
import { GoogleOAuthPlugin } from './google/google-oauth.plugin'
import * as verifierModule from './id-token/id-token-verifier'
import { OAUTH_ID_TOKEN_VERIFIERS, OAUTH_PLUGINS } from './oauth.constants'
import { OAuthController } from './oauth.controller'
import {
  buildOAuthIdTokenVerifiers,
  buildOAuthPlugins,
  OAuthModule,
  oauthOptionFactories,
  oauthRegisteredProviders
} from './oauth.module'
import { AuthHooksRef } from '../utils/auth-hooks-ref'
import { OAuthCallbackFlow } from './oauth-callback-flow'
import { OAuthService } from './oauth.service'

// ---------------------------------------------------------------------------
// Shared helper — minimal options cast (only `oauth` is read by buildOAuthPlugins)
// ---------------------------------------------------------------------------

type GoogleConfig = {
  clientId?: string
  clientSecret?: string
  callbackUrl?: string
  idTokenAudiences?: string[]
  scope?: string[]
}

function makeOptions(googleConfig?: GoogleConfig): ResolvedOptions {
  return (googleConfig
    ? { oauth: { google: googleConfig } }
    : {}) as Partial<ResolvedOptions> as ResolvedOptions
}

// ---------------------------------------------------------------------------
// buildOAuthPlugins
// ---------------------------------------------------------------------------

describe('buildOAuthPlugins', () => {
  // Verifies that an empty array is returned when the oauth config group is absent —
  // prevents null-dereference when the module is compiled without any provider configured.
  it('should return an empty array when the oauth config group is absent', () => {
    expect(buildOAuthPlugins(makeOptions())).toEqual([])
  })

  // Verifies that a GoogleOAuthPlugin is instantiated when oauth.google is configured,
  // confirming the factory wires the correct plugin class for the 'google' provider name.
  it('should return a GoogleOAuthPlugin with name "google" when oauth.google is configured', () => {
    const plugins = buildOAuthPlugins(
      makeOptions({
        clientId: 'cid',
        clientSecret: 'csec',
        callbackUrl: 'https://app.example.com/cb'
      })
    )

    expect(plugins).toHaveLength(1)
    expect(plugins[0]).toBeInstanceOf(GoogleOAuthPlugin)
    expect((plugins[0] as GoogleOAuthPlugin).name).toBe('google')
  })

  // Verifies that the redirect plugin is not registered when Google is configured by audiences alone,
  // so GET oauth/google answers as for a provider that is not configured.
  it('should return no plugin when oauth.google has audiences and no redirect credentials', () => {
    expect(buildOAuthPlugins(makeOptions({ idTokenAudiences: ['ios-client'] }))).toEqual([])
  })

  // Verifies that a custom scope array from oauth.google.scope is forwarded to the plugin.
  // Without forwarding, all OAuth requests would use the default scope regardless of consumer config.
  it('should forward a custom scope array to the GoogleOAuthPlugin', () => {
    const plugins = buildOAuthPlugins(
      makeOptions({
        clientId: 'cid',
        clientSecret: 'csec',
        callbackUrl: 'https://app.example.com/cb',
        scope: ['openid', 'email']
      })
    )

    // authorizeUrl exposes the stored scope via the URL query param — the only public accessor.
    const url = (plugins[0] as GoogleOAuthPlugin).authorizeUrl('st')
    expect(new URL(url).searchParams.get('scope')).toBe('openid email')
  })

  // Verifies that the plugin uses the default scope 'openid email profile' when no custom
  // scope is specified — confirming the GoogleOAuthPlugin default is preserved end-to-end.
  it('should use the default scope when oauth.google.scope is absent', () => {
    const plugins = buildOAuthPlugins(
      makeOptions({
        clientId: 'cid',
        clientSecret: 'csec',
        callbackUrl: 'https://app.example.com/cb'
      })
    )

    const url = (plugins[0] as GoogleOAuthPlugin).authorizeUrl('st')
    expect(new URL(url).searchParams.get('scope')).toBe('openid email profile')
  })
})

// ---------------------------------------------------------------------------
// buildOAuthIdTokenVerifiers
// ---------------------------------------------------------------------------

describe('buildOAuthIdTokenVerifiers', () => {
  const GOOGLE = {
    clientId: 'cid',
    clientSecret: 'csec',
    callbackUrl: 'https://app.example.com/cb'
  }

  /** The verifier names built from an `oauth` block. */
  function names(oauth: object | undefined): string[] {
    const options = (oauth === undefined
      ? {}
      : { oauth }) as Partial<ResolvedOptions> as ResolvedOptions
    return buildOAuthIdTokenVerifiers(options).map((verifier) => verifier.name)
  }

  // Scenario: no oauth block, and Google configured for the redirect flow only. Expected: no verifier.
  it('builds none without ID-token audiences', () => {
    expect(names(undefined)).toEqual([])
    expect(names({ google: GOOGLE })).toEqual([])
  })

  // Scenario: Google with ID-token audiences, Apple with its audiences, and both with a maximum age. Expected: a
  // verifier per configured provider.
  it('builds a verifier per provider configured for ID tokens', () => {
    expect(names({ google: { ...GOOGLE, idTokenAudiences: ['ios'] } })).toEqual(['google'])
    expect(names({ apple: { audiences: ['com.example.app'] } })).toEqual(['apple'])
    const both = {
      google: { ...GOOGLE, idTokenAudiences: ['ios'] },
      apple: { audiences: ['com.example.app'] },
      idTokenMaxAgeSeconds: 120
    }
    expect(names(both)).toEqual(['google', 'apple'])
  })

  // Scenario: the audiences of both providers, with and without a maximum age. Expected: the builder is handed the
  // audiences, and the maximum age only when the options set one. Why: the age decides how old a token may be, and
  // the verifiers built from it hide it, so what the builder receives is where it shows.
  it('hands the audiences and the maximum age to the builder', () => {
    const spy = jest.spyOn(verifierModule, 'buildIdTokenVerifiers')
    try {
      const audiences = {
        google: { ...GOOGLE, idTokenAudiences: ['ios'] },
        apple: { audiences: ['com.example.app'] }
      }
      names({ ...audiences, idTokenMaxAgeSeconds: 120 })
      names(audiences)
      expect(spy).toHaveBeenNthCalledWith(1, {
        googleAudiences: ['ios'],
        appleAudiences: ['com.example.app'],
        maxAgeSeconds: 120
      })
      expect(spy).toHaveBeenNthCalledWith(2, {
        googleAudiences: ['ios'],
        appleAudiences: ['com.example.app']
      })
    } finally {
      spy.mockRestore()
    }
  })
})

describe('oauthOptionFactories', () => {
  // Scenario: the factories registerAsync() registers. Expected: the plugins and the verifiers,
  // each built by its builder from the resolved options.
  it('builds the plugins and the verifiers from the resolved options', () => {
    expect(oauthOptionFactories()).toEqual([
      { provide: OAUTH_PLUGINS, useFactory: buildOAuthPlugins, inject: [BYMAX_AUTH_OPTIONS] },
      {
        provide: OAUTH_ID_TOKEN_VERIFIERS,
        useFactory: buildOAuthIdTokenVerifiers,
        inject: [BYMAX_AUTH_OPTIONS]
      }
    ])
  })
})

describe('oauthRegisteredProviders', () => {
  // Scenario: what registerAsync() registers for OAuth. Expected: the factories, then the service and its flow.
  it('lists the option factories, the service and the flow', () => {
    expect(oauthRegisteredProviders()).toEqual([
      ...oauthOptionFactories(),
      OAuthService,
      OAuthCallbackFlow
    ])
  })
})

// ---------------------------------------------------------------------------
// OAuthModule.getOAuthProviders
// ---------------------------------------------------------------------------

describe('OAuthModule.getOAuthProviders', () => {
  // Verifies the providers returned: the OAUTH_PLUGINS value provider, OAuthService, its flow, the guarded view of
  // the host's user repository and the hooks reference that OAuthService injects. Any deviation would cause
  // injection errors when a host module spreads them or when the module is registered on its own.
  it('should return the OAUTH_PLUGINS value provider, OAuthService, its flow, the guarded user repository and the hooks reference', () => {
    const providers = OAuthModule.getOAuthProviders(makeOptions())

    expect(providers).toHaveLength(6)

    // First element must be the OAUTH_PLUGINS value provider.
    const first = providers[0] as { provide: symbol; useValue: unknown }
    expect(first.provide).toBe(OAUTH_PLUGINS)
    expect(Array.isArray(first.useValue)).toBe(true)

    // Second element is the ID-token verifiers, empty when no provider accepts ID tokens.
    expect(providers[1]).toEqual({ provide: OAUTH_ID_TOKEN_VERIFIERS, useValue: [] })

    // Third element must be the OAuthService class (constructor shorthand).
    expect(providers[2]).toBe(OAuthService)

    // Fourth element is the flow the controller delegates to.
    expect(providers[3]).toBe(OAuthCallbackFlow)

    // Fifth element must build the guarded view from the host's own repository token.
    const fifth = providers[4] as { provide: symbol; inject: symbol[] }
    expect(fifth.provide).toBe(GUARDED_USER_REPOSITORY)
    expect(fifth.inject).toEqual([BYMAX_AUTH_USER_REPOSITORY])

    // Sixth element is the hooks reference, built from the host's optional hooks binding.
    const sixth = providers[5] as { provide: unknown; inject: unknown[] }
    expect(sixth.provide).toBe(AuthHooksRef)
    expect(sixth.inject).toEqual([{ token: BYMAX_AUTH_HOOKS, optional: true }])
  })

  // Verifies that the OAUTH_PLUGINS.useValue contains a GoogleOAuthPlugin when google is configured,
  // confirming that getOAuthProviders calls buildOAuthPlugins correctly with the provided options.
  it('should populate OAUTH_PLUGINS.useValue with a GoogleOAuthPlugin when google is configured', () => {
    const providers = OAuthModule.getOAuthProviders(
      makeOptions({
        clientId: 'cid',
        clientSecret: 'csec',
        callbackUrl: 'https://app.example.com/cb'
      })
    )

    const first = providers[0] as { provide: symbol; useValue: unknown[] }
    expect(first.useValue).toHaveLength(1)
    expect(first.useValue[0]).toBeInstanceOf(GoogleOAuthPlugin)
  })
})

// ---------------------------------------------------------------------------
// OAuthModule.getOAuthControllers
// ---------------------------------------------------------------------------

describe('OAuthModule.getOAuthControllers', () => {
  // Verifies that the array contains exactly OAuthController — BymaxAuthModule spreads this
  // into its controllers array, so any deviation breaks OAuth route registration.
  it('should return an array containing only OAuthController', () => {
    const controllers = OAuthModule.getOAuthControllers()

    expect(controllers).toHaveLength(1)
    expect(controllers[0]).toBe(OAuthController)
  })
})

// ---------------------------------------------------------------------------
// OAuthModule.register
// ---------------------------------------------------------------------------

describe('OAuthModule.register', () => {
  // Verifies the module class reference — NestJS uses this to identify the module
  // in the dependency graph when OAuthModule is imported standalone.
  it('should return a DynamicModule with module: OAuthModule', () => {
    const dm = OAuthModule.register(makeOptions())

    expect(dm.module).toBe(OAuthModule)
  })

  // Verifies that OAuthService is included in exports so standalone consumers can inject it
  // after importing OAuthModule.register().
  it('should export OAuthService', () => {
    const dm = OAuthModule.register(makeOptions())

    expect(dm.exports).toContain(OAuthService)
  })

  // Verifies that OAuthController is in the controllers array — required for OAuth
  // route handlers to be registered when the module is used standalone.
  it('should include OAuthController in the controllers array', () => {
    const dm = OAuthModule.register(makeOptions())

    expect(dm.controllers).toContain(OAuthController)
  })

  // Verifies that the providers array includes the OAUTH_PLUGINS value provider
  // so OAuthService can inject the plugin array on DI resolution.
  it('should include the OAUTH_PLUGINS value provider in the providers array', () => {
    const dm = OAuthModule.register(makeOptions())

    const hasPluginsProvider = (dm.providers ?? []).some(
      (p) =>
        typeof p === 'object' &&
        p !== null &&
        'provide' in p &&
        (p as { provide: unknown }).provide === OAUTH_PLUGINS
    )
    expect(hasPluginsProvider).toBe(true)
  })
})
