/**
 * @fileoverview Shared arrangement of the `WorkspaceAdminService` specs: the actors, a workspace row and a service
 * over mocked ports.
 *
 * @layer Test
 */

import { AuthException } from '@bymax-one/nest-auth'
import { WorkspaceAdminService } from '@bymax-one/nest-auth/admin'

export const DASH = { plane: 'dashboard', userId: 'a1', role: 'ADMIN', tenantId: 't1' } as const
export const PLATFORM = { plane: 'platform', userId: 'p1', role: 'SUPER' } as const
export const OPTIONS = { workspaces: { deletionGraceDays: 30, roles: { ownerRole: 'OWNER' } } }
export const WORKSPACE = {
  id: 'w1',
  tenantId: 't1',
  name: 'Acme',
  status: 'active',
  createdAt: new Date('2026-01-01T00:00:00.000Z'),
  deletionScheduledAt: null
}
export const ROW = {
  workspace: WORKSPACE,
  memberCount: 4,
  ownerUserIds: ['u1', 'u2'],
  ownerCount: 2
}
export const COUNTS = {
  total: 5,
  byStatus: { active: 3, pending_deletion: 1, suspended: 1, deleted: 0 }
}

export interface Setup {
  repo?: Record<string, unknown>
  invitations?: boolean | { countPending: jest.Mock; list?: jest.Mock }
  user?: unknown
  options?: unknown
}

/** What {@link setup} returns: the service and the mocked ports it was built over. */
export interface Env {
  service: WorkspaceAdminService
  repo: Record<string, jest.Mock>
  users: { findById: jest.Mock }
  members: { listMembers: jest.Mock }
  invitations: { countPending: jest.Mock; list?: jest.Mock } | undefined
}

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
  const service = new WorkspaceAdminService(
    (over.options ?? OPTIONS) as never,
    repo as never,
    users as never,
    members as never,
    invitations as never
  )
  const env: Env = { service, repo, users, members, invitations }
  return env
}

export const code = async (work: Promise<unknown>): Promise<unknown> => {
  try {
    await work
  } catch (error) {
    if (error instanceof AuthException) return error.getResponse()
    throw error
  }
  return undefined
}
export const codeOf = async (work: Promise<unknown>): Promise<unknown> =>
  ((await code(work)) as { error?: { code?: string } } | undefined)?.error?.code
