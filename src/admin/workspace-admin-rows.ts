/**
 * @fileoverview Reads what the host's workspace repository answered, and refuses what it got wrong.
 *
 * A malformed page, row or count is `auth.internal`: the host's fault, never dropped silently. A row of
 * another tenant in a page is the same fault.
 *
 * @layer Admin
 */

import type {
  AuthMembership,
  AuthWorkspace,
  MembershipPage,
  WorkspaceDirectoryRow,
  WorkspaceStatus
} from '@bymax-one/nest-auth'

import { count, fault, readPage } from './account-admin-rows'
import { MAX_OWNERS_PER_ROW, WORKSPACE_STATUSES } from './workspace-admin-input'
import type { AdminWorkspaceChange, AdminWorkspaceCounts } from './workspace-admin.types'

export { readPage }

/**
 * The members of a summary that name the workspace itself.
 *
 * @param workspace - The workspace as stored.
 * @returns Its id, tenant, name, status and instants, the instants as ISO strings.
 */
export function workspaceFields(
  workspace: AuthWorkspace
): Pick<
  AdminWorkspaceChange,
  'id' | 'tenantId' | 'name' | 'status' | 'createdAt' | 'deletionScheduledAt'
> {
  return {
    id: workspace.id,
    tenantId: workspace.tenantId,
    name: workspace.name,
    status: workspace.status,
    createdAt: workspace.createdAt.toISOString(),
    deletionScheduledAt: workspace.deletionScheduledAt?.toISOString() ?? null
  }
}

function record(value: unknown): Record<string, unknown> {
  if (typeof value !== 'object' || value === null) throw fault()
  return value as Record<string, unknown>
}

function field(row: Record<string, unknown>, key: string): unknown {
  return Object.hasOwn(row, key) ? row[key] : undefined
}

function str(row: Record<string, unknown>, key: string): string {
  const value = field(row, key)
  if (typeof value !== 'string' || value === '') throw fault()
  return value
}

/**
 * Reads a date the host answered: a `Date`, or a value `new Date` can read (a string, a number, or an object whose
 * `valueOf` answers a number). `null` and `undefined` are refused, and so is a value whose conversion throws: the
 * host's error is the cause of `auth.internal`, never what the caller sees.
 */
function date(value: unknown): Date {
  if (value === null) throw fault()
  let time: number
  try {
    time = (value instanceof Date ? value : new Date(value as string | number)).getTime()
  } catch (error) {
    throw fault(error)
  }
  if (Number.isNaN(time)) throw fault()
  return value instanceof Date ? value : new Date(time)
}

function status(value: unknown): WorkspaceStatus {
  if (!WORKSPACE_STATUSES.includes(value as WorkspaceStatus)) throw fault()
  return value as WorkspaceStatus
}

function workspaceOf(value: unknown): AuthWorkspace {
  const row = record(value)
  const scheduled = field(row, 'deletionScheduledAt')
  return {
    id: str(row, 'id'),
    tenantId: str(row, 'tenantId'),
    name: str(row, 'name'),
    status: status(field(row, 'status')),
    createdAt: date(field(row, 'createdAt')),
    deletionScheduledAt: scheduled === null || scheduled === undefined ? null : date(scheduled)
  }
}

/**
 * Reads one row of the host's workspace list.
 *
 * @param item - The row as the host answered it.
 * @param scope - The tenant, or the tenants, the row must belong to; absent for any tenant.
 * @returns The row, validated.
 * @throws {@link AuthException} `auth.internal` for a malformed row or one outside the scope.
 */
export function readWorkspaceRow(
  item: unknown,
  scope: string | readonly string[] | undefined
): WorkspaceDirectoryRow {
  const row = record(item)
  const workspace = workspaceOf(field(row, 'workspace'))
  if (scope !== undefined && ![scope].flat().includes(workspace.tenantId)) throw fault()
  const owners = field(row, 'ownerUserIds')
  if (!Array.isArray(owners) || owners.length > MAX_OWNERS_PER_ROW) throw fault()
  // `Array.from` reads a hole as `undefined`, which the check below refuses; `map` would skip it.
  const ownerUserIds = Array.from(owners as unknown[], (owner) => {
    if (typeof owner !== 'string' || owner === '') throw fault()
    return owner
  })
  const ownerCount = count(field(row, 'ownerCount'))
  if (ownerUserIds.length > ownerCount) throw fault()
  return { workspace, memberCount: count(field(row, 'memberCount')), ownerUserIds, ownerCount }
}

/**
 * Reads the counts of the host's workspace repository: every state present, each a safe non-negative integer.
 *
 * @param answer - What `count` or `countAcrossTenants` returned.
 * @returns The total and the count of every state.
 * @throws {@link AuthException} `auth.internal` when the answer is malformed.
 */
export function readWorkspaceCounts(answer: unknown): AdminWorkspaceCounts {
  const source = record(answer)
  const byStatus = record(field(source, 'byStatus'))
  return {
    total: count(field(source, 'total')),
    byStatus: {
      active: count(field(byStatus, 'active')),
      pending_deletion: count(field(byStatus, 'pending_deletion')),
      suspended: count(field(byStatus, 'suspended')),
      deleted: count(field(byStatus, 'deleted'))
    }
  }
}

/**
 * Reads one page of memberships field by field, so nothing the host's row carries beyond `AuthMembership` reaches
 * the caller.
 *
 * @param answer - What the member service returned.
 * @param limit - The page size asked for; a longer page is a fault.
 * @returns The page, with each row rebuilt from the fields of {@link AuthMembership} and nothing else.
 * @throws {@link AuthException} `auth.internal` for a malformed page or row, or one longer than the limit.
 */
export function readMembershipPage(answer: unknown, limit: number): MembershipPage<AuthMembership> {
  const page = readPage(answer, limit)
  return { items: page.items.map(readMembership), nextCursor: page.nextCursor }
}

function readMembership(item: unknown): AuthMembership {
  const row = record(item)
  const state = field(row, 'status')
  if (state !== 'active' && state !== 'suspended') throw fault()
  const given = field(row, 'invitedByUserId')
  const inviter = given === undefined ? null : given
  if (inviter !== null && (typeof inviter !== 'string' || inviter === '')) throw fault()
  return {
    tenantId: str(row, 'tenantId'),
    workspaceId: str(row, 'workspaceId'),
    userId: str(row, 'userId'),
    role: str(row, 'role'),
    status: state,
    invitedByUserId: inviter,
    createdAt: date(field(row, 'createdAt')),
    updatedAt: date(field(row, 'updatedAt'))
  }
}
