/**
 * @fileoverview Resolution and startup validation of the `tenants` option group.
 *
 * @layer Config
 */

import { RESERVED_TENANT_LABELS } from '../constants/reserved-tenant-labels'
import type { BymaxAuthModuleOptions } from '../interfaces/auth-module-options.interface'
import type { TenantsMode } from '../interfaces/tenants-options.interface'

/** Longest a registry answer may be cached, in seconds. */
export const TENANTS_MAX_CACHE_TTL_SECONDS = 300

/** Longest minimum wait before a scheduled deletion, in days. */
export const TENANTS_MAX_DELETION_DELAY_DAYS = 365

/** A host label: lower case ASCII letters, digits and inner hyphens, 1 to 63 characters. */
const LABEL = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/u

/**
 * The mode a resolved module holds. It carries `'enforce'` before the public {@link TenantsMode}
 * does, so the gate can be proved while the option still refuses that value.
 */
export type ResolvedTenantsMode = TenantsMode | 'enforce'

/** The tenants group with every field present. */
export interface ResolvedTenantsOptions {
  /** Whether and how the registry is consulted. */
  readonly mode: ResolvedTenantsMode
  /** Every label a tenant may not take: the built-in list plus the host's own, each once. */
  readonly reservedLabels: readonly string[]
  /** Seconds a registry answer is cached; `0` disables the cache. */
  readonly cacheTtlSeconds: number
  /** Fewest days a scheduled deletion must wait. */
  readonly minDeletionDelayDays: number
}

/** What the group holds when the host sets nothing. */
const DEFAULT_TENANTS = { mode: 'off', cacheTtlSeconds: 30, minDeletionDelayDays: 7 } as const

/**
 * Validates the group, then builds the resolved one. Everything is validated whatever the mode, so a
 * value that would fail when the mode is raised fails now.
 *
 * @param user - The `tenants` group as supplied, if any.
 * @returns The group with every field present.
 * @throws {Error} Naming the offending field.
 */
export function resolveTenants(user: BymaxAuthModuleOptions['tenants']): ResolvedTenantsOptions {
  requireOneOf('tenants.mode', user?.mode, ['off', 'observe'])
  requireInteger('tenants.cacheTtlSeconds', user?.cacheTtlSeconds, 0, TENANTS_MAX_CACHE_TTL_SECONDS)
  requireInteger(
    'tenants.minDeletionDelayDays',
    user?.minDeletionDelayDays,
    0,
    TENANTS_MAX_DELETION_DELAY_DAYS
  )
  return {
    mode: user?.mode ?? DEFAULT_TENANTS.mode,
    reservedLabels: mergeLabels(user?.reservedLabels),
    cacheTtlSeconds: user?.cacheTtlSeconds ?? DEFAULT_TENANTS.cacheTtlSeconds,
    minDeletionDelayDays: user?.minDeletionDelayDays ?? DEFAULT_TENANTS.minDeletionDelayDays
  }
}

/** Requires `value`, when set, to be one of `allowed`. */
function requireOneOf(path: string, value: unknown, allowed: readonly string[]): void {
  if (value !== undefined && (typeof value !== 'string' || !allowed.includes(value))) {
    throw new Error(
      `[BymaxAuthModule] ${path} must be ${allowed.map((a) => `'${a}'`).join(' or ')}.`
    )
  }
}

/** Requires `value`, when set, to be an integer from `min` to `max`. */
function requireInteger(path: string, value: unknown, min: number, max: number): void {
  if (
    value !== undefined &&
    (!Number.isSafeInteger(value) || (value as number) < min || (value as number) > max)
  ) {
    throw new Error(`[BymaxAuthModule] ${path} must be an integer from ${min} to ${max}.`)
  }
}

/** The built-in labels followed by the host's own, each once; refuses an entry that is not a label. */
function mergeLabels(extra: unknown): readonly string[] {
  if (extra === undefined) return RESERVED_TENANT_LABELS
  if (!Array.isArray(extra)) {
    throw new Error('[BymaxAuthModule] tenants.reservedLabels must be an array of host labels.')
  }
  const labels = new Set(RESERVED_TENANT_LABELS)
  for (const [index, label] of extra.entries()) {
    if (typeof label !== 'string' || !LABEL.test(label)) {
      throw new Error(
        `[BymaxAuthModule] tenants.reservedLabels[${index}] must be a lower-case host label.`
      )
    }
    labels.add(label)
  }
  return Object.freeze([...labels])
}
