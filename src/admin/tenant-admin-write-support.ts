/**
 * @fileoverview What every tenant write shares: how a registry failure is told, the row it answers with,
 * and the audit around it.
 *
 * A write opens its audit record, calls the registry once or more, checks the row the registry answered
 * against what the port promises, overwrites the cache and closes the record. The answer of the host is
 * boxed before it is read, because returning the host's object from an async function would read its
 * `then` once more, outside any `try`.
 *
 * @layer Admin
 */

import { AUTH_ERROR_CODES, AuthException, isTenantConflict } from '@bymax-one/nest-auth'
import type {
  AdminAuditActor,
  AuthTenant,
  TenantGateService,
  TenantStatus
} from '@bymax-one/nest-auth'

import type { AdminAuditRecord, AdminAuditRunner } from './admin-audit-runner'
import { readTenant } from './tenant-admin-rows'

/**
 * What the row a write answers must be: its id, its version and, when named, its status and instants.
 * An instant is compared by its epoch milliseconds, `null` for none.
 */
export interface PromisedRow {
  readonly id: string
  readonly version: number
  readonly status?: TenantStatus
  readonly suspendedAt?: Date | null | undefined
  readonly deletionScheduledFor?: Date | null | undefined
}

/** Whether a stored instant is the one promised, to the millisecond. */
function sameInstant(stored: Date | null, promised: Date | null): boolean {
  return stored === null || promised === null
    ? stored === promised
    : stored.getTime() === promised.getTime()
}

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
 * Records `requested` for a write on one tenant.
 *
 * @param audit - The audit runner.
 * @param action - The action name.
 * @param actor - The caller.
 * @param id - The tenant.
 * @param details - Facts for the trail.
 * @returns The record, to be closed once the write ends.
 * @throws {@link AuthException} `auth.audit_unavailable` or `auth.audit_failed`; nothing has run then.
 */
export function openWrite(
  audit: AdminAuditRunner,
  action: string,
  actor: AdminAuditActor,
  id: string,
  details: Record<string, string | number | boolean | null>
): Promise<AdminAuditRecord> {
  return audit.open({ action, actor, target: { type: 'tenant', id }, details })
}

/**
 * Runs one registry write: a collision is the caller's `auth.tenant_conflict`, anything else the host's
 * outage. A collision closes the record `failed`: the registry refused the write. Any other rejection
 * closes it `failed` with `outcomeUnknown: true`, because the registry may have stored the row.
 *
 * @param call - The registry call.
 * @param record - The open audit record.
 * @returns The answer, boxed.
 * @throws {@link AuthException} `auth.tenant_conflict` or `auth.tenant_registry_unavailable`.
 */
export async function registryWrite<T>(
  call: () => Promise<T>,
  record: AdminAuditRecord
): Promise<{ answer: T }> {
  try {
    return { answer: await call() }
  } catch (error) {
    if (isTenantConflict(error)) {
      await record.close('failed')
      throw tenantConflict(error.field)
    }
    await record.close('failed', { outcomeUnknown: true })
    throw new AuthException(AUTH_ERROR_CODES.TENANT_REGISTRY_UNAVAILABLE, undefined, {
      cause: error
    })
  }
}

/**
 * Closes the record `failed` and throws when `refuse` names a refusal for what the registry resolved;
 * the registry stored nothing then, as far as the port says.
 *
 * @param record - The open audit record.
 * @param answer - What the registry resolved.
 * @param refuse - Names the refusal for an answer, or `null`.
 * @throws The refusal.
 */
export async function refuseAnswer(
  record: AdminAuditRecord,
  answer: unknown,
  refuse: (answer: unknown) => AuthException | null
): Promise<void> {
  const refusal = refuse(answer)
  if (refusal === null) return
  await record.close('failed')
  throw refusal
}

/**
 * Checks the row the registry answered against what the port promises, overwrites the cache and closes
 * the record. A wrong or malformed answer closes `failed` with `registryAnswered: true`, because the
 * library cannot tell what is stored, and leaves the cache alone. A correct row whose cache overwrite
 * fails closes `succeeded` with `cacheUpdated: false`, and the caller still gets the fault.
 *
 * @param gate - The tenant gate that owns the cache, when there is one.
 * @param record - The open audit record.
 * @param answer - What the registry resolved.
 * @param expected - The id, version and, when named, status and instants the row must have.
 * @param created - `true` for the write that created the tenant.
 * @returns A copy of the row.
 * @throws {@link AuthException} `auth.tenant_registry_unavailable` or `auth.internal`.
 */
export async function concludeWrite(
  gate: TenantGateService | undefined,
  record: AdminAuditRecord,
  answer: unknown,
  expected: PromisedRow,
  created = false
): Promise<AuthTenant> {
  let row: AuthTenant
  try {
    row = promisedRow(answer, expected)
  } catch (error) {
    await record.close('failed', { registryAnswered: true })
    throw error
  }
  try {
    await gate?.remember(row, created)
  } catch (error) {
    await record.close('succeeded', { cacheUpdated: false })
    throw error
  }
  await record.close('succeeded')
  return row
}

/**
 * Reads a row the registry answered and requires it to be the row of `expected`. One the port does not
 * promise is the host's fault.
 *
 * @param answer - What the registry resolved.
 * @param expected - The id, version and, when named, status and instants the row must have.
 * @returns A copy of the row.
 * @throws {@link AuthException} `auth.tenant_registry_unavailable` for another id, version, status or instant;
 *   `auth.internal` for a malformed row.
 */
export function promisedRow(answer: unknown, expected: PromisedRow): AuthTenant {
  const row = readTenant(answer)
  const wrong =
    row.id !== expected.id ||
    row.version !== expected.version ||
    (expected.status !== undefined && row.status !== expected.status) ||
    (expected.suspendedAt !== undefined && !sameInstant(row.suspendedAt, expected.suspendedAt)) ||
    (expected.deletionScheduledFor !== undefined &&
      !sameInstant(row.deletionScheduledFor, expected.deletionScheduledFor))
  if (wrong) throw new AuthException(AUTH_ERROR_CODES.TENANT_REGISTRY_UNAVAILABLE)
  return row
}
