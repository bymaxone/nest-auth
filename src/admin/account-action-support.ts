/**
 * @fileoverview What every administrative action on one account does around its own work: name the
 * tenant and the account, read the target row, run between the audit events, and read the result.
 *
 * Plain functions over the services the caller already holds, so an action class keeps its own
 * constructor and every action reads the target the same way.
 *
 * @layer Admin
 */

import { AUTH_ERROR_CODES, AuthException } from '@bymax-one/nest-auth'
import type { AdminAuditActor, AuthService, IUserRepository } from '@bymax-one/nest-auth'

import { text } from './account-admin-input'
import { readRow } from './account-admin-rows'
import type { UnlockedRow } from './account-admin-rows'
import type { AdminUserSummary } from './account-admin.types'
import { assertActor } from './admin-actor'
import type { AdminActorInput } from './admin-actor'
import type { AdminAuditRunner } from './admin-audit-runner'

/** The tenant and the account an action names. */
export interface AccountRef {
  tenantId: string
  userId: string
}

/** The tenant and the account an action names, after the caller was checked against the tenant. */
export interface ScopedAccount extends AccountRef {
  caller: AdminAuditActor
}

/**
 * Validates the names an action was given and checks the caller against the tenant.
 *
 * @param ref - The tenant and the account, as the caller wrote them.
 * @param actor - The caller.
 * @returns The validated names and the actor the audit records.
 * @throws {@link AuthException} `auth.validation` for a malformed name, `auth.forbidden` for a caller who
 *   may not act in the tenant.
 */
export function scopeOf(ref: AccountRef, actor: AdminActorInput): ScopedAccount {
  const tenantId = text(Reflect.get(Object(ref), 'tenantId'))
  const caller = assertActor(actor, { tenantId })
  return { tenantId, userId: text(Reflect.get(Object(ref), 'userId')), caller }
}

/**
 * Runs `run` between the audit events of `action` on one account.
 *
 * @param audit - The runner that records `requested` before and the outcome after.
 * @param action - The audit action name.
 * @param caller - The actor the audit records.
 * @param target - The account the action names.
 * @param details - Facts safe to keep in the trail.
 * @param run - The work; it does not start when `requested` cannot be recorded.
 * @returns What `run` returned.
 */
export function auditedRun<T>(
  audit: AdminAuditRunner,
  action: string,
  caller: AdminAuditActor,
  target: AccountRef,
  details: Record<string, string> | undefined,
  run: () => Promise<T>
): Promise<T> {
  return audit.run(
    {
      action,
      actor: caller,
      target: { type: 'user', id: target.userId, tenantId: target.tenantId },
      details
    },
    run
  )
}

/**
 * The blocked statuses a guarded write hands the directory: `blockedStatuses`, plus the exact spelling
 * this module writes for a suspension when the list does not hold that string and the row just read
 * holds `statuses.active` or `statuses.suspended` exactly. A directory that compares exactly then still
 * counts every account this module suspended as blocked, whatever case the list uses. For a row in any
 * other status the list goes through unchanged. A row holding one of the two spellings does not prove
 * the column can hold the other, so both `statuses` entries must be spellings the column can hold: with
 * `active: 'ACTIVE'` and the default `suspended` over an upper-case enum, the appended `'suspended'`
 * is still rejected.
 *
 * @param blocked - The authentication module's `blockedStatuses`.
 * @param statuses - The active and suspended spellings this module writes.
 * @param rowStatus - The status of the row read for the current attempt.
 */
export function blockedForDirectory(
  blocked: readonly string[],
  statuses: { readonly active: string; readonly suspended: string },
  rowStatus: string
): readonly string[] {
  const spelledHere = rowStatus === statuses.active || rowStatus === statuses.suspended
  return !spelledHere || blocked.includes(statuses.suspended)
    ? blocked
    : [...blocked, statuses.suspended]
}

/**
 * Reads the account an action targets, scoped to its tenant.
 *
 * @param users - The guarded user repository.
 * @param blockedStatuses - The authentication module's `blockedStatuses`.
 * @param tenantId - The tenant.
 * @param userId - The account.
 * @returns The row.
 * @throws {@link AuthException} `auth.user_not_found` when the account is absent or the row's id is not
 * the one asked for; `auth.internal` for a row of another tenant, which is a repository fault because
 * `findById` is scoped to the tenant.
 */
export async function readTargetRow(
  users: IUserRepository,
  blockedStatuses: readonly string[],
  tenantId: string,
  userId: string
): Promise<UnlockedRow> {
  const found = await users.findById({ id: userId, tenantId })
  if (found === null || found === undefined)
    throw new AuthException(AUTH_ERROR_CODES.USER_NOT_FOUND)
  const row = readRow(found, tenantId, blockedStatuses)
  if (row.id !== userId) throw new AuthException(AUTH_ERROR_CODES.USER_NOT_FOUND)
  return row
}

/**
 * Reads the account as it stands, with its lockout state.
 *
 * @param users - The guarded user repository.
 * @param auth - The authentication service, which holds the lockout counter.
 * @param blockedStatuses - The authentication module's `blockedStatuses`.
 * @param tenantId - The tenant.
 * @param userId - The account.
 * @returns The account summary.
 */
export async function readSummary(
  users: IUserRepository,
  auth: AuthService,
  blockedStatuses: readonly string[],
  tenantId: string,
  userId: string
): Promise<AdminUserSummary> {
  const row = await readTargetRow(users, blockedStatuses, tenantId, userId)
  const seconds = await auth.getAccountLockoutSeconds(row.email, tenantId)
  return { ...row, lockout: { isLocked: seconds > 0, retryAfterSeconds: Math.max(0, seconds) } }
}

/** The refusal a port answer other than `ok` and the lost-race answer stands for. */
export function refusal(answer: unknown): AuthException {
  if (answer === 'not_found') return new AuthException(AUTH_ERROR_CODES.USER_NOT_FOUND)
  if (answer === 'last_admin') return new AuthException(AUTH_ERROR_CODES.LAST_ADMIN)
  return new AuthException(AUTH_ERROR_CODES.INTERNAL)
}
