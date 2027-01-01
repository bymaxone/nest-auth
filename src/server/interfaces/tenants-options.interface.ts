/**
 * @fileoverview The `tenants` option group: how the library uses a tenant registry.
 *
 * @layer Interfaces
 */

/**
 * How the library treats the tenant registry.
 *
 * - `'off'`: the registry is not consulted by any flow (the default).
 * - `'observe'`: each decided tenant is looked up and an unregistered one is logged and counted, never refused.
 * - `'enforce'`: a tenant that is not registered, is suspended or is pending deletion is refused, and
 *   so is a registry that cannot answer.
 */
export type TenantsMode = 'off' | 'observe' | 'enforce'

/** The `tenants` option group. Every field is optional. */
export interface TenantsOptions {
  /** Whether and how the registry is consulted. Default: `'off'`. */
  mode?: TenantsMode
  /**
   * Host labels a tenant may not take, besides the built-in list and any label that starts with `xn--`.
   * Each is a lower-case DNS label.
   * Default: none. A built-in label cannot be removed.
   */
  reservedLabels?: readonly string[]
  /** Seconds a registry answer is cached in Redis, from `0` (no cache) to `300`. Default: `30`. */
  cacheTtlSeconds?: number
  /** Fewest days a scheduled deletion must wait, from `0` to `365`. Default: `7`. */
  minDeletionDelayDays?: number
}

/** The option a module takes to use a tenant registry. */
export interface WithTenantsOption {
  /** The tenant registry group. Absent means `mode: 'off'`. */
  tenants?: TenantsOptions
}
