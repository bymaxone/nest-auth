/**
 * @fileoverview Shared arrangement of the `WorkspaceAdminService` specs: the actors, a workspace row and a service
 * over mocked ports.
 *
 * @layer Test
 */

import { AuthException } from '@bymax-one/nest-auth'
import { WorkspaceAdminService } from '@bymax-one/nest-auth/admin'

/** A dashboard actor of tenant `t1`, the one the tenant-scoped reads are asked for. */
export const DASH = { plane: 'dashboard', userId: 'a1', role: 'ADMIN', tenantId: 't1' } as const
/** A platform actor, the plane allowed to use the across-tenant reads. */
export const PLATFORM = { plane: 'platform', userId: 'p1', role: 'SUPER' } as const
/** Module options with workspaces on, a 30-day grace and `OWNER` as the owner role. */
export const OPTIONS = { workspaces: { deletionGraceDays: 30, roles: { ownerRole: 'OWNER' } } }
/** A well-formed active workspace of tenant `t1`, as a host repository returns it. */
export const WORKSPACE = {
  id: 'w1',
  tenantId: 't1',
  name: 'Acme',
  status: 'active',
  createdAt: new Date('2026-01-01T00:00:00.000Z'),
  deletionScheduledAt: null
}
/** A directory row over {@link WORKSPACE}: four members, two of them owners. */
export const ROW = {
  workspace: WORKSPACE,
  memberCount: 4,
  ownerUserIds: ['u1', 'u2'],
  ownerCount: 2
}
/** A count answer: five workspaces in total, counted by status. */
export const COUNTS = {
  total: 5,
  byStatus: { active: 3, pending_deletion: 1, suspended: 1, deleted: 0 }
}

/** What a spec overrides when it calls {@link setup}; every field has a working default. */
export interface Setup {
  repo?: Record<string, unknown>
  invitations?: boolean | { countPending: jest.Mock; list?: jest.Mock }
  user?: unknown
  options?: unknown
  /** A real or custom audit port to build the service over; the `audit` mock is then unused. */
  audit?: unknown
}

/** What {@link setup} returns: the service and the mocked ports it was built over. */
export interface Env {
  service: WorkspaceAdminService
  repo: Record<string, jest.Mock>
  users: { findById: jest.Mock }
  members: { listMembers: jest.Mock }
  lifecycle: { changeStatusForOperator: jest.Mock }
  access: { invalidateWorkspace: jest.Mock }
  audit: { open: jest.Mock; close: jest.Mock }
  invitations: { countPending: jest.Mock; list?: jest.Mock } | undefined
}

/** Builds the service over mocked ports, applying the overrides in `over`, and returns them with it. */
export function setup(over: Setup = {}): Env {
  const repo = {
    findById: jest.fn().mockResolvedValue(WORKSPACE),
    list: jest.fn().mockResolvedValue({ items: [ROW], nextCursor: null }),
    count: jest.fn().mockResolvedValue(COUNTS),
    listAcrossTenants: jest.fn().mockResolvedValue({ items: [ROW], nextCursor: 'c' }),
    countAcrossTenants: jest.fn().mockResolvedValue({ ...COUNTS, tenants: 2 }),
    ...over.repo
  }
  const users = {
    findById: jest.fn(async ({ id }: { id: string }) =>
      over.user !== undefined
        ? over.user
        : { id, tenantId: 't1', name: `Name ${id}`, email: `${id}@example.com`, passwordHash: 'h' }
    )
  }
  const members = { listMembers: jest.fn().mockResolvedValue({ items: [], nextCursor: null }) }
  const invitations =
    over.invitations === false
      ? undefined
      : typeof over.invitations === 'object'
        ? over.invitations
        : {
            countPending: jest.fn().mockResolvedValue(2),
            list: jest.fn().mockResolvedValue({ items: [], nextCursor: null })
          }
  const lifecycle = { changeStatusForOperator: jest.fn().mockResolvedValue('applied') }
  const access = { invalidateWorkspace: jest.fn().mockResolvedValue(undefined) }
  const close = jest.fn(async () => undefined)
  const audit = { open: jest.fn(async (_audited: unknown) => ({ close })), close }
  const service = new WorkspaceAdminService(
    (over.options ?? OPTIONS) as never,
    repo as never,
    users as never,
    members as never,
    lifecycle as never,
    access as never,
    (over.audit ?? audit) as never,
    invitations as never
  )
  const env: Env = { service, repo, users, members, lifecycle, access, audit, invitations }
  return env
}

/** Returns the response body of the `AuthException` the work throws, `undefined` when nothing is thrown; any other error is rethrown. */
export const code = async (work: Promise<unknown>): Promise<unknown> => {
  try {
    await work
  } catch (error) {
    if (error instanceof AuthException) return error.getResponse()
    throw error
  }
  return undefined
}
/** Returns the `error.code` of the exception the work throws, `undefined` when there is none. */
export const codeOf = async (work: Promise<unknown>): Promise<unknown> =>
  ((await code(work)) as { error?: { code?: string } } | undefined)?.error?.code
