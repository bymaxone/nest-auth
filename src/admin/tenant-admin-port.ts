/**
 * @fileoverview How the tenant administration reaches the registry the host bound: the port must be
 * there, the method must be implemented, and a failure of the host's code is never echoed.
 *
 * @layer Admin
 */

import { AUTH_ERROR_CODES, AuthException } from '@bymax-one/nest-auth'
import type { ITenantRegistry } from '@bymax-one/nest-auth'

/** The optional registry methods the administration calls. */
export type RegistryMethod = 'list' | 'countByStatus' | 'create' | 'update'

/**
 * Requires a bound registry.
 *
 * @param registry - What the host bound, if anything.
 * @returns The registry.
 * @throws {@link AuthException} `auth.feature_not_configured` when none is bound.
 */
export function requireRegistry(registry: ITenantRegistry | null | undefined): ITenantRegistry {
  if (registry == null) {
    throw new AuthException(AUTH_ERROR_CODES.FEATURE_NOT_CONFIGURED, { missing: ['registry'] })
  }
  return registry
}

/**
 * Requires an optional method of the registry, bound to it.
 *
 * @param registry - What the host bound, if anything.
 * @param name - The method's name, for the refusal.
 * @param pick - Reads the method off the registry.
 * @returns The method, bound to the registry.
 * @throws {@link AuthException} `auth.feature_not_configured` naming what is missing.
 */
export function requireMethod<F extends (...args: never[]) => unknown>(
  registry: ITenantRegistry | null | undefined,
  name: RegistryMethod,
  pick: (registry: ITenantRegistry) => F | undefined
): F {
  const bound = requireRegistry(registry)
  const method = pick(bound)
  if (typeof method !== 'function') {
    throw new AuthException(AUTH_ERROR_CODES.FEATURE_NOT_CONFIGURED, { missing: [name] })
  }
  return method.bind(bound) as F
}

/**
 * Runs one registry call; the host's failure becomes `auth.tenant_registry_unavailable` with the
 * original as `cause`.
 *
 * @param call - The call.
 * @returns What it returned.
 * @throws {@link AuthException} `auth.tenant_registry_unavailable`.
 */
export async function askRegistry<T>(call: () => Promise<T>): Promise<T> {
  try {
    return await call()
  } catch (error) {
    throw new AuthException(AUTH_ERROR_CODES.TENANT_REGISTRY_UNAVAILABLE, undefined, {
      cause: error
    })
  }
}
