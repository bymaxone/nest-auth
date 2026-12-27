/**
 * @fileoverview What every tenant write shares: how a registry failure is told, the row it answers with,
 * and the audit around it.
 *
 * @layer Admin
 */

import { AUTH_ERROR_CODES, AuthException, isTenantConflict } from '@bymax-one/nest-auth'
import type { AdminAuditActor, AuthTenant } from '@bymax-one/nest-auth'

import type { AdminAuditRunner } from './admin-audit-runner'
import { readTenant } from './tenant-admin-rows'

/**
 * The `409 auth.tenant_conflict` for one field.
 *
 * @param field - What collided: `id`, `hostLabel`, a domain, `version` or `status`.
 * @returns The error.
 */
export function tenantConflict(field: string): AuthException {
  return new AuthException(AUTH_ERROR_CODES.TENANT_CONFLICT, { field })
}

/**
 * Runs one registry call: a collision is the caller's `auth.tenant_conflict`, anything else the host's outage.
 *
 * @param call - The registry call.
 * @returns What it answered.
 * @throws {@link AuthException} `auth.tenant_conflict` or `auth.tenant_registry_unavailable`.
 */
export async function registryWrite<T>(call: () => Promise<T>): Promise<T> {
  try {
    return await call()
  } catch (error) {
    if (isTenantConflict(error)) throw tenantConflict(error.field)
    throw new AuthException(AUTH_ERROR_CODES.TENANT_REGISTRY_UNAVAILABLE, undefined, {
      cause: error
    })
  }
}

/**
 * The row the registry answered, copied; one that is not the tenant asked for is the host's fault.
 *
 * @param id - The tenant asked for.
 * @param answer - What the registry returned.
 * @returns The row.
 * @throws {@link AuthException} `auth.tenant_registry_unavailable` for another tenant's row.
 */
export function sameTenant(id: string, answer: unknown): AuthTenant {
  const row = readTenant(answer)
  if (row.id !== id) throw new AuthException(AUTH_ERROR_CODES.TENANT_REGISTRY_UNAVAILABLE)
  return row
}

/**
 * Audits and runs one write on a tenant.
 *
 * @param audit - The runner.
 * @param action - `auth.tenant.<verb>`.
 * @param actor - The caller.
 * @param id - The tenant.
 * @param details - Facts safe to keep.
 * @param run - The write.
 * @returns What it returned.
 */
export function auditedTenantWrite<T>(
  audit: AdminAuditRunner,
  action: string,
  actor: AdminAuditActor,
  id: string,
  details: Record<string, string | number | boolean | null>,
  run: () => Promise<T>
): Promise<T> {
  return audit.run({ action, actor, target: { type: 'tenant', id }, details }, run)
}
