/**
 * @fileoverview The directory kit fails on each leak in the table below: the values the two list reads and the
 * tenant count return, read over every tenant or by workspace id alone, and each filter applied without the
 * tenant. A cell that cannot apply has no row: the across-tenants list takes no `workspaceId`. The table is what
 * the kit promises; a leak outside it is not promised.
 *
 * @layer Test
 */

import { MEMBER, OWNER } from './__tests__/workspace-conformance.mutants'
import { createInMemoryWorkspaceStore } from './in-memory-workspace-store'
import type { WorkspacePortAdapter } from './workspace-conformance.types'
import { runWorkspaceDirectoryConformance } from './workspace-directory-conformance'
import type {
  ListWorkspacesAcrossTenantsParams,
  ListWorkspacesParams,
  WorkspaceCounts,
  WorkspaceDirectoryPage,
  WorkspaceDirectoryRow
} from '../server/interfaces/workspace-directory.interface'
import type {
  AuthMembership,
  IMembershipRepository
} from '../server/interfaces/membership-repository.interface'
import type { IWorkspaceRepository } from '../server/interfaces/workspace-repository.interface'

type Wrap = (ws: IWorkspaceRepository, ms: IMembershipRepository) => IWorkspaceRepository
type Field = 'memberCount' | 'ownerUserIds' | 'ownerCount'
type Status = keyof WorkspaceCounts['byStatus']

const STATES: readonly Status[] = ['active', 'suspended', 'pending_deletion', 'deleted']
const OF_COUNT = 'w.count.by-status'
const OF_ROWS = 'w.list.owners-and-members'
const OF_ACROSS = 'w.across.tenants'

const sum = (c: WorkspaceCounts['byStatus']): number =>
  c.active + c.suspended + c.pending_deletion + c.deleted

/** The across-tenants form of a tenant list's params. */
function acrossOf(p: ListWorkspacesParams): ListWorkspacesAcrossTenantsParams {
  const { tenantId, workspaceId, ...rest } = p
  void [tenantId, workspaceId]
  return rest
}

/** A count that reads `statuses` over every tenant and the rest over the tenant. */
function countReading(statuses: readonly Status[]): Wrap {
  return (ws) => ({
    ...ws,
    count: async (p) => {
      const own = await ws.count!(p)
      const all = await ws.countAcrossTenants!()
      const pick = (s: Status): number => (statuses.includes(s) ? all.byStatus[s] : own.byStatus[s])
      const byStatus = {
        active: pick('active'),
        suspended: pick('suspended'),
        pending_deletion: pick('pending_deletion'),
        deleted: pick('deleted')
      }
      return { total: sum(byStatus), byStatus }
    }
  })
}

/** A row whose `fields` are read from `all`, the memberships of its workspace id in every tenant. */
function readFrom(
  r: WorkspaceDirectoryRow,
  all: AuthMembership[],
  ownerRole: string,
  fields: readonly Field[]
): WorkspaceDirectoryRow {
  const owners = all.filter((m) => m.role === ownerRole && m.status === 'active')
  return {
    ...r,
    memberCount: fields.includes('memberCount') ? all.length : r.memberCount,
    ownerUserIds: fields.includes('ownerUserIds')
      ? owners.slice(0, 3).map((m) => m.userId)
      : r.ownerUserIds,
    ownerCount: fields.includes('ownerCount') ? owners.length : r.ownerCount
  }
}

/**
 * A list that reads the fields named from every membership of the workspace id, whatever the tenant; with
 * `severalRows`, only on a page of more than one row, as a query batched over the page does.
 */
function membersByIdOnly(
  fields: readonly Field[],
  method: 'list' | 'listAcrossTenants',
  severalRows = false
): Wrap {
  return (ws, ms) => {
    const tenants = new Set<string>()
    const widen = async (
      page: WorkspaceDirectoryPage,
      ownerRole: string
    ): Promise<WorkspaceDirectoryPage> => {
      if (severalRows && page.items.length < 2) return page
      const items: WorkspaceDirectoryRow[] = []
      for (const r of page.items) {
        const all: AuthMembership[] = []
        for (const tenantId of tenants) {
          const held = await ms.listForWorkspace({
            tenantId,
            workspaceId: r.workspace.id,
            limit: 100
          })
          all.push(...held.items)
        }
        all.sort((x, y) => x.createdAt.getTime() - y.createdAt.getTime())
        items.push(readFrom(r, all, ownerRole, fields))
      }
      return { ...page, items }
    }
    return {
      ...ws,
      createWithOwner: async (p) => {
        tenants.add(p.tenantId)
        return ws.createWithOwner(p)
      },
      ...(method === 'list'
        ? { list: async (p: ListWorkspacesParams) => widen(await ws.list!(p), p.ownerRole) }
        : {
            listAcrossTenants: async (p: ListWorkspacesAcrossTenantsParams) =>
              widen(await ws.listAcrossTenants!(p), p.ownerRole)
          })
    }
  }
}

/** A tenant list that reads every tenant whenever every filter named is set. */
function listLeakingWith(...filters: ('statuses' | 'query' | 'workspaceId')[]): Wrap {
  const filter = filters.includes('workspaceId') ? 'workspaceId' : 'statuses'
  return (ws) => ({
    ...ws,
    list: async (p) => {
      if (filters.some((f) => p[f] === undefined)) return ws.list!(p)
      if (filter !== 'workspaceId') return ws.listAcrossTenants!(acrossOf(p))
      const { cursor, ...rest } = acrossOf(p)
      void cursor
      const page = await ws.listAcrossTenants!({ ...rest, limit: 100 })
      return { ...page, items: page.items.filter((r) => r.workspace.id === p.workspaceId) }
    }
  })
}

const keyOf = (r: WorkspaceDirectoryRow): string =>
  JSON.stringify([r.workspace.tenantId, r.workspace.id])

/** Every row of every tenant, newest first. */
async function everyRow(ws: IWorkspaceRepository): Promise<WorkspaceDirectoryRow[]> {
  return (await ws.listAcrossTenants!({ ownerRole: OWNER, limit: 100 })).items
}

/** A count whose states are read from every workspace that holds the id of one of the tenant's. */
const countJoiningById: Wrap = (ws) => ({
  ...ws,
  count: async (p) => {
    const rows = await everyRow(ws)
    const ids = new Set(
      rows.filter((r) => r.workspace.tenantId === p.tenantId).map((r) => r.workspace.id)
    )
    const n = (s: Status): number =>
      rows.filter((r) => ids.has(r.workspace.id) && r.workspace.status === s).length
    const byStatus = {
      active: n('active'),
      suspended: n('suspended'),
      pending_deletion: n('pending_deletion'),
      deleted: n('deleted')
    }
    return { total: sum(byStatus), byStatus }
  }
})

/** A tenant list that pages by its own cursor, and reads every tenant from the second page on. */
const cursorDroppingTenant: Wrap = (ws) => ({
  ...ws,
  list: async (p) => {
    const { cursor, ...base } = acrossOf(p)
    if (cursor === undefined) {
      const page = await ws.list!(p)
      const last = page.items[page.items.length - 1]
      return last === undefined || page.nextCursor === null
        ? page
        : { ...page, nextCursor: keyOf(last) }
    }
    const rows = (await ws.listAcrossTenants!({ ...base, limit: 100 })).items
    const from = rows.findIndex((r) => keyOf(r) === cursor) + 1
    const items = rows.slice(from, from + p.limit)
    const last = items[items.length - 1]
    return {
      items,
      nextCursor: last === undefined || from + p.limit >= rows.length ? null : keyOf(last)
    }
  }
})

/** An across-tenants list that drops what `drop` says it drops. */
function acrossDropping(
  drop: (p: ListWorkspacesAcrossTenantsParams) => ListWorkspacesAcrossTenantsParams
): Wrap {
  return (ws) => ({ ...ws, listAcrossTenants: async (p) => ws.listAcrossTenants!(drop(p)) })
}

const withoutStatuses = (
  p: ListWorkspacesAcrossTenantsParams
): ListWorkspacesAcrossTenantsParams => {
  const { statuses, ...rest } = p
  void statuses
  return rest
}
const withoutQuery = (p: ListWorkspacesAcrossTenantsParams): ListWorkspacesAcrossTenantsParams => {
  const { query, ...rest } = p
  void query
  return rest
}
const withoutTenants = (
  p: ListWorkspacesAcrossTenantsParams
): ListWorkspacesAcrossTenantsParams => {
  const { tenantIds, ...rest } = p
  void tenantIds
  return rest
}

const FIELDS: readonly (readonly Field[])[] = [['memberCount'], ['ownerUserIds'], ['ownerCount']]

const LEAKS: ReadonlyArray<readonly [string, Wrap, string, string?]> = [
  ['a count that reads every tenant', countReading(STATES), OF_COUNT],
  ...STATES.map(
    (s) => [`a count that reads ${s} over every tenant`, countReading([s]), OF_COUNT] as const
  ),
  [
    'a count whose total reads every tenant',
    (ws) => ({
      ...ws,
      count: async (p) => ({
        ...(await ws.count!(p)),
        total: (await ws.countAcrossTenants!()).total
      })
    }),
    OF_COUNT
  ],
  [
    'a list that reads every tenant',
    (ws) => ({ ...ws, list: async (p) => ws.listAcrossTenants!(acrossOf(p)) }),
    'w.list.tenant-scope'
  ],
  [
    'a list that reads every tenant when `statuses` is set',
    listLeakingWith('statuses'),
    'w.list.statuses-filter'
  ],
  ['a list that reads every tenant when `query` is set', listLeakingWith('query'), 'w.list.query'],
  [
    'a list that reads every tenant when `statuses` and `query` are set together',
    listLeakingWith('statuses', 'query'),
    'w.list.statuses-filter',
    'both filters together'
  ],
  [
    'a list that reads every tenant once a cursor is present',
    cursorDroppingTenant,
    'w.list.pages-cover-all',
    'every workspace once'
  ],
  [
    'a count whose states join the workspace id alone',
    countJoiningById,
    OF_COUNT,
    'the counts moved by what was made in this tenant only'
  ],
  ...FIELDS.map(
    (f) =>
      [
        `a list whose ${f[0]} reads by workspace id alone on a page of several rows`,
        membersByIdOnly(f, 'list', true),
        OF_ROWS,
        'the same size and owners in the plain list'
      ] as const
  ),
  ...FIELDS.map(
    (f) =>
      [
        `an across list whose ${f[0]} reads by workspace id alone on a page of several rows`,
        membersByIdOnly(f, 'listAcrossTenants', true),
        OF_ACROSS,
        'the size and owner of each tenant on one page'
      ] as const
  ),
  [
    'an across list that reads every tenant when `statuses` and `query` are set together',
    acrossDropping((p) =>
      p.statuses !== undefined && p.query !== undefined ? withoutTenants(p) : p
    ),
    'w.across.filters',
    'both filters together'
  ],
  [
    'an across list that reads every tenant when three are named',
    acrossDropping((p) => ((p.tenantIds?.length ?? 0) >= 3 ? withoutTenants(p) : p)),
    'w.across.filters',
    'three tenants named'
  ],
  [
    'a list that reads the workspace id over every tenant',
    listLeakingWith('workspaceId'),
    'w.list.workspace-id'
  ],
  ...FIELDS.map(
    (f) =>
      [
        `a list whose ${f[0]} reads by workspace id alone`,
        membersByIdOnly(f, 'list'),
        OF_ROWS
      ] as const
  ),
  ...FIELDS.map(
    (f) =>
      [
        `an across list whose ${f[0]} reads by workspace id alone`,
        membersByIdOnly(f, 'listAcrossTenants'),
        OF_ACROSS
      ] as const
  ),
  ['an across list that ignores the tenants named', acrossDropping(withoutTenants), OF_ACROSS],
  [
    'an across list that ignores `statuses`',
    acrossDropping(withoutStatuses),
    'w.across.filters',
    'suspended only'
  ],
  [
    'an across list that ignores `statuses` when it names active',
    acrossDropping((p) => (p.statuses?.includes('active') === true ? withoutStatuses(p) : p)),
    'w.across.filters',
    'active only'
  ],
  [
    'an across list that ignores `query`',
    acrossDropping(withoutQuery),
    'w.across.filters',
    'the name filter'
  ],
  [
    'an across list that reads every tenant when a filter is set',
    acrossDropping((p) =>
      p.statuses === undefined && p.query === undefined ? p : withoutTenants(p)
    ),
    'w.across.filters',
    'suspended only'
  ],
  [
    'an across list that reads every tenant when one is named',
    acrossDropping((p) => (p.tenantIds?.length === 1 ? withoutTenants(p) : p)),
    'w.across.filters',
    'a filter keeps the tenants named'
  ]
]

describe('the directory kit against adapters that leak across tenants', () => {
  // Scenario: a read leaks one value across tenants, or by workspace id alone. Expected: the case that guards it fails.
  it.each(LEAKS.map(([n, w, c, t = '']) => [n, w, c, t] as const))(
    'fails on %s',
    async (_name, wrap, caseName, sentence) => {
      const store = createInMemoryWorkspaceStore()
      const adapter: WorkspacePortAdapter = {
        workspaces: wrap(store.workspaces, store.memberships),
        memberships: store.memberships,
        ownerRole: OWNER,
        memberRole: MEMBER,
        reset: store.reset,
        hooks: { suspendMembership: store.suspendMembership, enforcesOwnerCap: true }
      }

      const report = await runWorkspaceDirectoryConformance(adapter, { requireAll: true })

      const result = report.results.find((r) => r.name === caseName)
      expect(result?.status).toBe('failed')
      expect(result?.error).toContain(sentence)
    }
  )
})
