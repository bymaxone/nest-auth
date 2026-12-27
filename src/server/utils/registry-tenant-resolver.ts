/**
 * @fileoverview `registryTenantResolver`: a `tenantIdResolver` that answers from the tenant
 * registry, and the private slot that ties each one to the module instance that serves it.
 *
 * The resolver is an ordinary function, so it passes every check a host-written resolver passes.
 * It reaches the registry through a slot kept in a module-scoped `WeakMap` keyed by the function
 * itself: one call, one function, one slot, so two modules in one process each build their own
 * resolver and neither can read the other's registry. A wrapper around the resolver has no slot
 * and fails on its first request, with a message naming the cause.
 *
 * @layer Utils
 */

import { AUTH_ERROR_CODES } from '../errors/auth-error-codes'
import { AuthException } from '../errors/auth-exception'
import type { TenantResolverRequest } from '../interfaces/auth-module-options.interface'
import { normaliseHost } from './normalise-host'
import { pinned } from './settle'

/** What the bound gate offers the resolver: the owner of a normalised host. */
export interface HostResolver {
  resolveHost(host: string, baseDomain: string): Promise<{ readonly id: string } | null>
}

/** Options of {@link registryTenantResolver}. */
export interface RegistryTenantResolverConfig {
  /** The domain the tenants' host labels live under, e.g. `app.example.com`. */
  readonly baseDomain: string
}

/** The binding of one resolver: the gate that serves it, once a module has started. */
export interface RegistryResolverSlot {
  readonly baseDomain: string
  gate: HostResolver | null
}

type Resolver = (req: TenantResolverRequest) => Promise<string>

const SLOTS = new WeakMap<object, RegistryResolverSlot>()

/**
 * The slot of a resolver made by {@link registryTenantResolver}.
 *
 * @param resolver - The value the host passed as `tenantIdResolver`.
 * @returns The slot, or `undefined` for any other function, a wrapped one included.
 */
export function registrySlotOf(resolver: unknown): RegistryResolverSlot | undefined {
  return typeof resolver === 'function' ? SLOTS.get(resolver) : undefined
}

/**
 * Builds a `tenantIdResolver` that maps the request host to a tenant id through the registry.
 *
 * A host under `baseDomain` is looked up by its single label; any other host is looked up as a
 * custom domain. An IP address, the bare base domain, a reserved label, a malformed host and a
 * host nobody owns all answer `auth.tenant_not_found`, in `observe` mode too. The resolver needs
 * `tenants.mode` other than `off` and the `BYMAX_AUTH_TENANT_REGISTRY` provider, and refuses to
 * boot without them. Pass it to `tenantIdResolver` as it is: a wrapper cannot be bound.
 *
 * @param config - The base domain.
 * @returns A resolver to pass as `tenantIdResolver`.
 * @throws {Error} When `baseDomain` is not a bare host name.
 * @example
 * ```ts
 * BymaxAuthModule.registerAsync({
 *   useFactory: () => ({
 *     tenants: { mode: 'observe' },
 *     tenantIdResolver: registryTenantResolver({ baseDomain: 'app.example.com' })
 *   })
 * })
 * ```
 */
export function registryTenantResolver(config: RegistryTenantResolverConfig): Resolver {
  const given: unknown = config.baseDomain
  const base = typeof given === 'string' ? normaliseHost(given) : null
  if (base === null || base.port !== null || base.host.startsWith('[')) {
    throw new Error('[BymaxAuthModule] registryTenantResolver baseDomain must be a bare host name')
  }
  const slot: RegistryResolverSlot = { baseDomain: base.host, gate: null }
  const resolver: Resolver = async (req) => {
    const gate = slot.gate
    if (gate === null) {
      throw new AuthException(AUTH_ERROR_CODES.FEATURE_NOT_CONFIGURED, {
        reason:
          'registryTenantResolver is not bound to a started module; pass it to tenantIdResolver ' +
          'directly, never wrapped'
      })
    }
    const host = normaliseHost(req.hostname)
    const tenant = host === null ? null : await pinned(gate.resolveHost(host.host, slot.baseDomain))
    if (tenant === null) throw new AuthException(AUTH_ERROR_CODES.TENANT_NOT_FOUND)
    return tenant.id
  }
  SLOTS.set(resolver, slot)
  return resolver
}
