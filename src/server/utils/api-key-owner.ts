/**
 * @fileoverview Who owns a stored API key: its level and its owner columns.
 *
 * A row that predates ownership, or one whose adapter stores no owner, has none, and that reads as
 * installation-level. Only a string counts as an owner, so `null`, an absent field and any other
 * value are all "none".
 *
 * @layer Utility
 */

import type { ApiKeyLevel, AuthApiKey } from '../interfaces/api-key-repository.interface'

/** The owner columns a new key row may carry. */
export type KeyOwner = { tenantId?: string; workspaceId?: string }

/**
 * The level of a key: `tenant` for a key with a tenant id, `installation` for one without.
 *
 * @param key - The stored key or its summary.
 * @returns The level.
 */
export function levelOf(key: Pick<AuthApiKey, 'tenantId'>): ApiKeyLevel {
  return typeof key.tenantId === 'string' ? 'tenant' : 'installation'
}

/**
 * The tenant that owns a key.
 *
 * @param key - The stored key or its summary.
 * @returns The tenant id, or `null` for an installation-level key.
 */
export function tenantOf(key: Pick<AuthApiKey, 'tenantId'>): string | null {
  return typeof key.tenantId === 'string' ? key.tenantId : null
}

/**
 * The workspace a key was issued for.
 *
 * @param key - The stored key or its summary.
 * @returns The workspace id, or `null` when it has none.
 */
export function workspaceOf(key: Pick<AuthApiKey, 'workspaceId'>): string | null {
  return typeof key.workspaceId === 'string' ? key.workspaceId : null
}

/**
 * The owner columns of a key as strings: a `null` or absent field is left out, not copied.
 *
 * @param key - The stored key.
 * @returns What a replacement row must carry to belong to the same owner.
 */
export function ownerOf(key: Pick<AuthApiKey, 'tenantId' | 'workspaceId'>): KeyOwner {
  const tenantId = tenantOf(key)
  const workspaceId = workspaceOf(key)
  return {
    ...(tenantId === null ? {} : { tenantId }),
    ...(workspaceId === null ? {} : { workspaceId })
  }
}
