/**
 * @fileoverview The conformance cases of the optional directory reads of the workspace port:
 * `list`, `count`, `listAcrossTenants` and `countAcrossTenants`.
 *
 * Each case needs the methods it reads; an adapter without them skips the case, by name.
 *
 * @layer Testing
 */

import type {
  ListWorkspacesParams,
  WorkspaceDirectoryRow
} from '../server/interfaces/workspace-directory.interface'
import type { IWorkspaceRepository } from '../server/interfaces/workspace-repository.interface'
import {
  audit,
  expectEqual,
  expectTrue,
  freshId,
  OTHER_NAME,
  WorkspaceCaseSkipped,
  type ArrangedWorkspace as Arranged,
  type CaseKit
} from './case-kit'
import type { KitCase } from './workspace-cases'

/** The page size the cases ask for. */
const PAGE = 2

type DirectoryMethod = 'list' | 'count' | 'listAcrossTenants' | 'countAcrossTenants'

/** The adapter's method bound to its repository, or the skip signal when the adapter lacks it. */
function need<M extends DirectoryMethod>(
  k: CaseKit,
  method: M
): NonNullable<IWorkspaceRepository[M]> {
  const found = k.ws[method]
  if (typeof found !== 'function') throw new WorkspaceCaseSkipped(method)
  return (found as (...args: unknown[]) => unknown).bind(k.ws) as NonNullable<
    IWorkspaceRepository[M]
  >
}

/** Reads every page of a tenant list. */
async function listAll(
  k: CaseKit,
  tenantId: string,
  extra: Partial<ListWorkspacesParams> = {},
  limit = PAGE
): Promise<WorkspaceDirectoryRow[]> {
  const list = need(k, 'list')
  const rows: WorkspaceDirectoryRow[] = []
  let cursor: string | undefined
  for (let pages = 0; pages < 50; pages += 1) {
    const page = await list({
      tenantId,
      ownerRole: k.ownerRole,
      limit,
      ...extra,
      ...(cursor === undefined ? {} : { cursor })
    })
    rows.push(...page.items)
    if (page.nextCursor === null) return rows
    cursor = page.nextCursor
  }
  throw new Error('a list never ended: 50 pages and a cursor still returned')
}

const idsOf = (rows: WorkspaceDirectoryRow[]): string[] => rows.map((r) => r.workspace.id)

/** Each row's tenant and id, for reads over tenants that may hold one workspace id. */
const keysOf = (rows: WorkspaceDirectoryRow[]): string[][] =>
  rows.map((r) => [r.workspace.tenantId, r.workspace.id])

/** Pages of two cover every workspace once, newest first, ties by id. */
async function pagesCoverAll(k: CaseKit): Promise<void> {
  const made = [await k.workspace(), await k.workspace(), await k.workspace()]
  const rows = await listAll(k, k.tenantId)
  expectEqual(
    [...idsOf(rows)].sort(),
    made.map((m) => m.ref.workspaceId).sort(),
    'every workspace once'
  )
  // One string per row that sorts newest first, then by id, with no branch to leave unmeasured. Every date after
  // 1970-01-01T00:00:00Z and before year 30000 gives 1e15 minus its time 15 digits long, so the strings compare as
  // numbers do.
  const keys = rows.map(
    (r) => `${String(1e15 - r.workspace.createdAt.getTime())}:${r.workspace.id}`
  )
  const sorted = [...keys].sort()
  expectEqual(keys, sorted, 'newest first, ties by id')
}

/** A tenant's list holds nothing of another tenant. */
async function tenantScope(k: CaseKit): Promise<void> {
  const mine = await k.workspace()
  const other = await k.workspace({ tenantId: freshId() })
  const ids = idsOf(await listAll(k, k.tenantId))
  expectTrue(ids.includes(mine.ref.workspaceId), 'the tenant lists its own workspace')
  expectTrue(!ids.includes(other.ref.workspaceId), 'the tenant never lists another tenant')
}

/** `statuses` keeps only the states named. */
async function statusesFilter(k: CaseKit): Promise<void> {
  const active = await k.workspace()
  const held = await k.workspace()
  await k.setStatus(held.ref, 'active', 'suspended')
  const onlySuspended = idsOf(await listAll(k, k.tenantId, { statuses: ['suspended'] }))
  const onlyActive = idsOf(await listAll(k, k.tenantId, { statuses: ['active'] }))
  expectEqual(onlySuspended, [held.ref.workspaceId], 'suspended only')
  expectEqual(onlyActive, [active.ref.workspaceId], 'active only')
}

/** `query` is a case-insensitive substring of the name. */
async function queryFilter(k: CaseKit): Promise<void> {
  const made = await k.workspace()
  const renamed = await k.workspace()
  await k.ws.rename({
    ...renamed.ref,
    name: OTHER_NAME,
    actor: k.acting(renamed.ownerId),
    audit: audit.workspace(renamed.ref, renamed.ownerId, 'workspace.renamed')
  })
  const found = idsOf(await listAll(k, k.tenantId, { query: 'CONFORM' }))
  const none = idsOf(await listAll(k, k.tenantId, { query: `none-${freshId()}` }))
  expectEqual(found, [made.ref.workspaceId], 'a substring in another case matches')
  expectEqual(none, [], 'a string no name holds matches nothing')
}

/** `workspaceId` narrows the page to that workspace, with its size and owner. */
async function workspaceIdFilter(k: CaseKit): Promise<void> {
  const made = await k.workspace()
  await k.workspace()
  const rows = await listAll(k, k.tenantId, { workspaceId: made.ref.workspaceId }, 5)
  expectEqual(idsOf(rows), [made.ref.workspaceId], 'only the workspace asked for')
  expectEqual(
    [rows[0]?.memberCount, rows[0]?.ownerUserIds, rows[0]?.ownerCount],
    [1, [made.ownerId], 1],
    'its size and owner'
  )
}

/** Owners are listed oldest first, at most three, and counted in full. */
async function ownersAndMembers(k: CaseKit): Promise<void> {
  const made = await k.workspace()
  const owners = [made.ownerId]
  for (let i = 0; i < 3; i += 1) {
    await k.pause()
    owners.push(await k.join(made.ref, k.ownerRole))
  }
  await k.join(made.ref, k.memberRole)
  await k.pause()
  await k.workspace()
  const [row] = await listAll(k, k.tenantId, { workspaceId: made.ref.workspaceId }, 5)
  expectEqual(row?.ownerUserIds, owners.slice(0, 3), 'three owners, oldest membership first')
  expectEqual([row?.ownerCount, row?.memberCount], [4, 5], 'the full owner and member counts')
}

/** `count` reports every state, `0` where none, and the total is their sum. */
async function countByStatus(k: CaseKit): Promise<void> {
  const count = need(k, 'count')
  const before = await count({ tenantId: k.tenantId })
  await k.workspace()
  const held = await k.workspace()
  await k.setStatus(held.ref, 'active', 'suspended')
  await k.workspace({ tenantId: freshId() })
  const after = await count({ tenantId: k.tenantId })
  expectEqual(
    Object.keys(after.byStatus).sort(),
    ['active', 'deleted', 'pending_deletion', 'suspended'],
    'every state is present'
  )
  expectEqual(
    [after.total, after.byStatus.active, after.byStatus.suspended],
    [before.total + 2, before.byStatus.active + 1, before.byStatus.suspended + 1],
    'the counts moved by what was made in this tenant only'
  )
  const sum = Object.values(after.byStatus).reduce((a, b) => a + b, 0)
  expectEqual(after.total, sum, 'the total is the sum of the states')
}

/** The across-tenants reads are not filtered to one tenant, and `tenantIds` narrows them. */
async function acrossTenants(k: CaseKit): Promise<void> {
  const listAcross = need(k, 'listAcrossTenants')
  const countAcross = need(k, 'countAcrossTenants')
  const a = await k.workspace()
  await k.pause()
  const b = await k.workspace({ tenantId: freshId(), workspaceId: a.ref.workspaceId })
  const both = await listAcross({
    ownerRole: k.ownerRole,
    limit: 100,
    tenantIds: [a.ref.tenantId, b.ref.tenantId]
  })
  expectEqual(
    keysOf(both.items),
    [
      [b.ref.tenantId, b.ref.workspaceId],
      [a.ref.tenantId, a.ref.workspaceId]
    ],
    'both tenants listed, newest first, though they hold one workspace id'
  )
  const onlyB = await listAcross({
    ownerRole: k.ownerRole,
    limit: 100,
    tenantIds: [b.ref.tenantId]
  })
  expectEqual(
    keysOf(onlyB.items),
    [[b.ref.tenantId, b.ref.workspaceId]],
    '`tenantIds` narrows the list'
  )
  await pagesOfOne(listAcross, k, [a, b])
  const counts = await countAcross()
  expectTrue(counts.tenants >= 2 && counts.total >= 2, 'the count spans tenants')
}

/**
 * Pages the two tenants one row at a time. The two pages must hold every row once and the second must end the
 * walk, so a list that ignores its cursor, ends early or never ends is caught; each row carries the size and owner
 * of its own tenant's workspace.
 */
async function pagesOfOne(
  listAcross: NonNullable<IWorkspaceRepository['listAcrossTenants']>,
  k: CaseKit,
  [a, b]: [Arranged, Arranged]
): Promise<void> {
  await k.join(a.ref, k.memberRole)
  const read = (cursor?: string): ReturnType<typeof listAcross> =>
    listAcross({
      ownerRole: k.ownerRole,
      limit: 1,
      tenantIds: [a.ref.tenantId, b.ref.tenantId],
      ...(cursor === undefined ? {} : { cursor })
    })
  const first = await read()
  const second = first.nextCursor === null ? first : await read(first.nextCursor)
  const rows = [...first.items, ...second.items]
  expectEqual(
    keysOf(rows),
    [
      [b.ref.tenantId, b.ref.workspaceId],
      [a.ref.tenantId, a.ref.workspaceId]
    ],
    'one row at a time reaches every row once'
  )
  expectEqual(second.nextCursor, null, 'the second page ends the walk')
  expectEqual(
    rows.map((r) => [r.memberCount, r.ownerUserIds]),
    [
      [1, [b.ownerId]],
      [2, [a.ownerId]]
    ],
    'each row carries the size and owner of its own tenant'
  )
}

/** The cases of the directory reads, one per rule. */
export const workspaceDirectoryCases: KitCase[] = [
  { name: 'w.list.pages-cover-all', run: pagesCoverAll },
  { name: 'w.list.tenant-scope', run: tenantScope },
  { name: 'w.list.statuses-filter', run: statusesFilter },
  { name: 'w.list.query', run: queryFilter },
  { name: 'w.list.workspace-id', run: workspaceIdFilter },
  { name: 'w.list.owners-and-members', run: ownersAndMembers },
  { name: 'w.count.by-status', run: countByStatus },
  { name: 'w.across.tenants', run: acrossTenants }
]
