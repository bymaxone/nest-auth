/**
 * @fileoverview Startup checks that a feature's flag and its repository provider agree.
 *
 * A feature that is switched on by a flag and registered by a provider is half-configured when only
 * one of the two is present: it would either do nothing or crash on first use, so the module
 * refuses to start.
 *
 * @layer Config
 */

import type { ResolvedOptions } from './resolved-options'

/**
 * Requires `apiKeys.enabled` and the API key repository provider to agree.
 *
 * @param resolved - The resolved options.
 * @param provided - Whether `BYMAX_AUTH_API_KEY_REPOSITORY` is in `extraProviders`.
 * @throws {Error} Naming whichever of the two is missing.
 */
export function assertApiKeyProvider(resolved: ResolvedOptions, provided: boolean): void {
  if (provided === resolved.apiKeys.enabled) return
  throw new Error(
    provided
      ? '[BymaxAuthModule] BYMAX_AUTH_API_KEY_REPOSITORY is provided but apiKeys.enabled ' +
          'is not true. Enable apiKeys in the useFactory return value, or remove the provider.'
      : '[BymaxAuthModule] apiKeys.enabled: true requires BYMAX_AUTH_API_KEY_REPOSITORY in ' +
          'extraProviders. Provide your IApiKeyRepository implementation.'
  )
}

/**
 * Requires `events.enabled` and the event repository provider to agree.
 *
 * @param resolved - The resolved options.
 * @param provided - Whether `BYMAX_AUTH_EVENT_REPOSITORY` is in `extraProviders`.
 * @throws {Error} Naming whichever of the two is missing.
 */
export function assertEventProvider(resolved: ResolvedOptions, provided: boolean): void {
  if (provided === resolved.events.enabled) return
  throw new Error(
    provided
      ? '[BymaxAuthModule] BYMAX_AUTH_EVENT_REPOSITORY is provided but events.enabled ' +
          'is not true. Enable events in the useFactory return value, or remove the provider.'
      : '[BymaxAuthModule] events.enabled: true requires BYMAX_AUTH_EVENT_REPOSITORY in ' +
          'extraProviders. Provide your IAuthEventRepository implementation.'
  )
}
