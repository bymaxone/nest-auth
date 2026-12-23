/**
 * @fileoverview The directory half of the in-memory workspace store: the optional reads an operator console
 * uses, over the same maps the rest of the store holds.
 *
 * @layer Testing
 */

import type { AuthMembership } from '../server/interfaces/membership-repository.interface'
import type {
  CountWorkspacesParams,
  ListWorkspacesAcrossTenantsParams,
  ListWorkspacesParams,
  WorkspaceCounts,
  WorkspaceDirectoryPage,
  WorkspaceDirectoryRow
} from '../server/interfaces/workspace-directory.interface'
import type {
  AuthWorkspace,
  IWorkspaceRepository,
  WorkspaceStatus
} from '../server/interfaces/workspace-repository.interface'
import { pageOf, scopeOf } from './in-memory-paging'

const STATUSES: readonly WorkspaceStatus[] = ['active', 'pending_deletion', 'suspended', 'deleted']

/** The most owners a row lists. */
const MAX_OWNERS = 3

type Directory = Pick<
  IWorkspaceRepository,
  'list' | 'count' | 'listAcrossTenants' | 'countAcrossTenants'
>

function rowOf(
  workspace: AuthWorkspace,
  members: Map<string, AuthMembership>,
  ownerRole: string
): WorkspaceDirectoryRow {
  const active = [...members.values()].filter(
    (m) =>
      m.tenantId === workspace.tenantId && m.workspaceId === workspace.id && m.status === 'active'
  )
  const owners = active
    .filter((m) => m.role === ownerRole)
    .sort(
      (a, b) =>
        a.createdAt.getTime() - b.createdAt.getTime() ||
        Number(a.userId > b.userId) - Number(a.userId < b.userId)
    )
  return {
    workspace: {
      ...workspace,
      createdAt: new Date(workspace.createdAt),
      deletionScheduledAt: workspace.deletionScheduledAt && new Date(workspace.deletionScheduledAt)
    },
    memberCount: active.length,
    ownerUserIds: owners.slice(0, MAX_OWNERS).map((m) => m.userId),
    ownerCount: owners.length
  }
}

function countsOf(rows: Iterable<AuthWorkspace>): WorkspaceCounts {
  const byStatus = Object.fromEntries(STATUSES.map((status) => [status, 0])) as Record<
    WorkspaceStatus,
    number
  >
  let total = 0
  for (const row of rows) {
    byStatus[row.status] += 1
    total += 1
  }
  return { total, byStatus }
}

function matches(
  row: AuthWorkspace,
  p: Pick<ListWorkspacesParams, 'query' | 'statuses'> & { workspaceId?: string | undefined }
): boolean {
  return (
    (p.workspaceId === undefined || row.id === p.workspaceId) &&
    (p.statuses === undefined || p.statuses.includes(row.status)) &&
    (p.query === undefined || row.name.toLowerCase().includes(p.query.toLowerCase()))
  )
}

/**
 * The directory reads over the store's maps. Newest first, ties by id; a cursor pages one list only.
 *
 * @param workspaces - The store's workspaces.
 * @param members - The store's memberships.
 * @returns The four optional methods.
 */
export function directoryPort(
  workspaces: Map<string, AuthWorkspace>,
  members: Map<string, AuthMembership>
): Directory {
  const page = (
    rows: AuthWorkspace[],
    p: ListWorkspacesAcrossTenantsParams,
    scope: string
  ): ReturnType<typeof pageOf<AuthWorkspace>> =>
    pageOf(rows, (w) => [-w.createdAt.getTime(), w.id], scope, p.cursor, p.limit)
  return {
    list: async (p: ListWorkspacesParams): Promise<WorkspaceDirectoryPage> => {
      const rows = [...workspaces.values()].filter(
        (w) => w.tenantId === p.tenantId && matches(w, p)
      )
      const scope = scopeOf(
        'listWorkspaces',
        p.tenantId,
        p.query ?? '',
        JSON.stringify(p.statuses ?? null),
        p.workspaceId ?? ''
      )
      const found = page(rows, p, scope)
      return {
        items: found.items.map((w) => rowOf(w, members, p.ownerRole)),
        nextCursor: found.nextCursor
      }
    },
    count: async (p: CountWorkspacesParams) =>
      countsOf([...workspaces.values()].filter((w) => w.tenantId === p.tenantId)),
    listAcrossTenants: async (
      p: ListWorkspacesAcrossTenantsParams
    ): Promise<WorkspaceDirectoryPage> => {
      const rows = [...workspaces.values()].filter(
        (w) => (p.tenantIds === undefined || p.tenantIds.includes(w.tenantId)) && matches(w, p)
      )
      const scope = scopeOf(
        'listWorkspaces',
        '*',
        p.query ?? '',
        JSON.stringify(p.statuses ?? null),
        JSON.stringify(p.tenantIds ?? null)
      )
      const found = page(rows, p, scope)
      return {
        items: found.items.map((w) => rowOf(w, members, p.ownerRole)),
        nextCursor: found.nextCursor
      }
    },
    countAcrossTenants: async () => ({
      ...countsOf(workspaces.values()),
      tenants: new Set([...workspaces.values()].map((w) => w.tenantId)).size
    })
  }
}
