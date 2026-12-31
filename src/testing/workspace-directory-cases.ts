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
  moveTo,
  OTHER_NAME,
  WorkspaceCaseSkipped,
  type ArrangedWorkspace as Arranged,
  type CaseKit
} from './case-kit'
import type { KitCase } from './workspace-cases'

/** The page size the cases ask for. */
const PAGE = 2

/** Every state a workspace can be in. */
const STATES = ['active', 'suspended', 'pending_deletion', 'deleted'] as const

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

/** Follows a read's cursor to its end and returns every row, so no case assumes a page is full. */
async function walkPages(
  read: (
    cursor: string | undefined
  ) => Promise<{ items: WorkspaceDirectoryRow[]; nextCursor: string | null }>
): Promise<WorkspaceDirectoryRow[]> {
  const rows: WorkspaceDirectoryRow[] = []
  let cursor: string | undefined
  for (let pages = 0; pages < 50; pages += 1) {
    const page = await read(cursor)
    rows.push(...page.items)
    if (page.nextCursor === null) return rows
    cursor = page.nextCursor
  }
  throw new Error('a list never ended: 50 pages and a cursor still returned')
}

/** Reads every page of a tenant list. */
async function listAll(
  k: CaseKit,
  tenantId: string,
  extra: Partial<ListWorkspacesParams> = {},
  limit = PAGE
): Promise<WorkspaceDirectoryRow[]> {
  const list = need(k, 'list')
  return walkPages((cursor) =>
    list({
      tenantId,
      ownerRole: k.ownerRole,
      limit,
      ...extra,
      ...(cursor === undefined ? {} : { cursor })
    })
  )
}

const idsOf = (rows: WorkspaceDirectoryRow[]): string[] => rows.map((r) => r.workspace.id)

/** Each row's tenant and id, for reads over tenants that may hold one workspace id. */
const keysOf = (rows: WorkspaceDirectoryRow[]): string[][] =>
  rows.map((r) => [r.workspace.tenantId, r.workspace.id])

/**
 * Pages of two cover every workspace of the tenant once, newest first, ties by id. A workspace of another tenant
 * is older than all of them, so a later page that reads past the tenant reaches it.
 */
async function pagesCoverAll(k: CaseKit): Promise<void> {
  await k.workspace({ tenantId: freshId() })
  await k.pause()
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
  const elsewhere = freshId()
  await k.workspace({ tenantId: elsewhere })
  await moveTo(k, (await k.workspace({ tenantId: elsewhere })).ref, 'suspended')
  const onlySuspended = idsOf(await listAll(k, k.tenantId, { statuses: ['suspended'] }))
  const onlyActive = idsOf(await listAll(k, k.tenantId, { statuses: ['active'] }))
  expectEqual(onlySuspended, [held.ref.workspaceId], 'suspended only')
  expectEqual(onlyActive, [active.ref.workspaceId], 'active only')
  const unnamed = await k.workspace()
  await rename(k, unnamed)
  await k.setStatus(unnamed.ref, 'active', 'suspended')
  const both = idsOf(await listAll(k, k.tenantId, { statuses: ['suspended'], query: 'CONFORM' }))
  expectEqual(both, [held.ref.workspaceId], 'both filters together')
}

/** Gives a workspace another name. */
async function rename(k: CaseKit, w: Arranged): Promise<void> {
  await k.ws.rename({
    ...w.ref,
    name: OTHER_NAME,
    actor: k.acting(w.ownerId),
    audit: audit.workspace(w.ref, w.ownerId, 'workspace.renamed')
  })
}

/** `query` is a case-insensitive substring of the name. */
async function queryFilter(k: CaseKit): Promise<void> {
  const made = await k.workspace()
  await rename(k, await k.workspace())
  await k.workspace({ tenantId: freshId() })
  const found = idsOf(await listAll(k, k.tenantId, { query: 'CONFORM' }))
  const none = idsOf(await listAll(k, k.tenantId, { query: `none-${freshId()}` }))
  expectEqual(found, [made.ref.workspaceId], 'a substring in another case matches')
  expectEqual(none, [], 'a string no name holds matches nothing')
}

/** `workspaceId` narrows the page to that workspace, with its size and owner. */
async function workspaceIdFilter(k: CaseKit): Promise<void> {
  const made = await k.workspace()
  await k.workspace()
  await k.workspace({ tenantId: freshId(), workspaceId: made.ref.workspaceId })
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
  await k.pause()
  await k.workspace({ tenantId: freshId(), workspaceId: made.ref.workspaceId })
  await k.pause()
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
  const plain = await listAll(k, k.tenantId, {}, 5)
  const inPage = plain.find((r) => r.workspace.id === made.ref.workspaceId)
  expectEqual(
    [inPage?.memberCount, inPage?.ownerUserIds, inPage?.ownerCount],
    [5, owners.slice(0, 3), 4],
    'the same size and owners in the plain list'
  )
}

/** `count` reports every state, `0` where none, and the total is their sum. */
async function countByStatus(k: CaseKit): Promise<void> {
  const count = need(k, 'count')
  const before = await count({ tenantId: k.tenantId })
  await k.workspace()
  const held = await k.workspace()
  await k.setStatus(held.ref, 'active', 'suspended')
  const elsewhere = freshId()
  for (const status of STATES)
    await moveTo(k, (await k.workspace({ tenantId: elsewhere })).ref, status)
  const sharing = await k.workspace({ tenantId: freshId(), workspaceId: held.ref.workspaceId })
  await moveTo(k, sharing.ref, 'deleted')
  const after = await count({ tenantId: k.tenantId })
  expectEqual(
    Object.keys(after.byStatus).sort(),
    ['active', 'deleted', 'pending_deletion', 'suspended'],
    'every state is present'
  )
  expectEqual(
    [
      after.total,
      after.byStatus.active,
      after.byStatus.suspended,
      after.byStatus.pending_deletion,
      after.byStatus.deleted
    ],
    [
      before.total + 2,
      before.byStatus.active + 1,
      before.byStatus.suspended + 1,
      before.byStatus.pending_deletion,
      before.byStatus.deleted
    ],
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
  await k.join(a.ref, k.memberRole)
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
  expectEqual(
    both.items.map((r) => [r.memberCount, r.ownerUserIds, r.ownerCount]),
    [
      [1, [b.ownerId], 1],
      [2, [a.ownerId], 1]
    ],
    'the size and owner of each tenant on one page'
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
    rows.map((r) => [r.memberCount, r.ownerUserIds, r.ownerCount]),
    [
      [1, [b.ownerId], 1],
      [2, [a.ownerId], 1]
    ],
    'each row carries the size and owner of its own tenant'
  )
}

/** The across-tenants filters keep rows of the tenants named, whatever filter is set. */
async function acrossFilters(k: CaseKit): Promise<void> {
  const listAcross = need(k, 'listAcrossTenants')
  const a = await k.workspace()
  const b = await k.workspace({ tenantId: freshId() })
  await moveTo(k, b.ref, 'suspended')
  await rename(k, b)
  await k.workspace({ tenantId: freshId() })
  const c = await k.workspace({ tenantId: freshId() })
  await moveTo(k, c.ref, 'suspended')
  const read = async (extra: Partial<ListWorkspacesParams>, only = [a, b]): Promise<string[][]> =>
    keysOf(
      await walkPages((cursor) =>
        listAcross({
          ownerRole: k.ownerRole,
          limit: 100,
          tenantIds: only.map((w) => w.ref.tenantId),
          ...extra,
          ...(cursor === undefined ? {} : { cursor })
        })
      )
    )
  const mine = [[a.ref.tenantId, a.ref.workspaceId]]
  expectEqual(
    await read({ statuses: ['suspended'] }),
    [[b.ref.tenantId, b.ref.workspaceId]],
    'suspended only'
  )
  expectEqual(await read({ statuses: ['active'] }), mine, 'active only')
  expectEqual(await read({ query: 'CONFORM' }), mine, 'the name filter')
  expectEqual(await read({ statuses: ['suspended'] }, [a]), [], 'a filter keeps the tenants named')
  expectEqual(
    await read({ statuses: ['suspended'], query: 'CONFORM' }),
    [],
    'both filters together'
  )
  const named = [a, b, c]
  expectEqual(
    (await read({}, named)).map(String).sort(),
    named.map((w) => String([w.ref.tenantId, w.ref.workspaceId])).sort(),
    'three tenants named'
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
  { name: 'w.across.tenants', run: acrossTenants },
  { name: 'w.across.filters', run: acrossFilters }
]
