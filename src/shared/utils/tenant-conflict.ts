/**
 * @fileoverview The typed rejection a tenant registry raises when a write collides with a unique constraint.
 *
 * It lives in the shared tree, with no framework import, so a host's registry and the library's own
 * bundles build and read the same shape. The check is structural: an `instanceof` would fail between two
 * bundled copies of this file.
 *
 * @layer Shared
 */

/** The fields of a tenant that are unique across the registry. */
export const TENANT_CONFLICT_FIELDS = ['id', 'hostLabel', 'domain'] as const

/** One of {@link TENANT_CONFLICT_FIELDS}. */
export type TenantConflictField = (typeof TENANT_CONFLICT_FIELDS)[number]

/** What a registry rejects with when `create` or `update` finds a unique value already taken. */
export interface TenantConflictError extends Error {
  /** Always `'tenant_conflict'`. */
  readonly code: 'tenant_conflict'
  /** The unique field that collided. */
  readonly field: TenantConflictField
}

/**
 * Builds the rejection for a collision on one unique field.
 *
 * @param field - The field whose value is already taken.
 * @returns An `Error` that {@link isTenantConflict} recognises.
 * @example
 * throw tenantConflict('hostLabel')
 */
export function tenantConflict(field: TenantConflictField): TenantConflictError {
  return Object.assign(new Error(`tenant ${field} is already taken`), {
    code: 'tenant_conflict' as const,
    field
  })
}

/**
 * Whether a value is a tenant conflict raised by {@link tenantConflict} or by a host that follows its shape.
 *
 * @param value - Anything a registry call rejected with.
 * @returns `true` for an `Error` whose `code` is `'tenant_conflict'` and whose `field` is a unique field.
 * @example
 * try { await registry.create(row) } catch (e) { if (isTenantConflict(e)) return e.field }
 */
export function isTenantConflict(value: unknown): value is TenantConflictError {
  if (!(value instanceof Error)) return false
  const { code, field } = value as { code?: unknown; field?: unknown }
  return code === 'tenant_conflict' && TENANT_CONFLICT_FIELDS.some((known) => known === field)
}
