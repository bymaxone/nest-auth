/**
 * @fileoverview The read cases of the user directory conformance kit: tenant isolation, the safe
 * projection, order and paging, the filters, the cursor rules and the counts.
 *
 * @layer Testing
 */

import {
  expectThat,
  sortedIds,
  type DirectoryKit,
  type DirectoryKitCase
} from './user-directory-case-kit'

const SECRET_FIELDS = ['passwordHash', 'mfaSecret', 'mfaRecoveryCodes'] as const

/** A page of two over three accounts, to force a second page. */
const PAGE_LIMIT = 2

/** The tally a record holds for a key, or `undefined` when it holds none. */
const countOf = (tally: Record<string, number>, key: string): number | undefined =>
  new Map(Object.entries(tally)).get(key)

async function tenantIsolation(kit: DirectoryKit): Promise<void> {
  const [a, b] = [kit.freshTenant(), kit.freshTenant()]
  const mine = [await kit.seed(a), await kit.seed(a)]
  await kit.seed(b)
  const found = await kit.collect({ tenantId: a })
  expectThat(
    found.every((row) => row.tenantId === a),
    "list must never return another tenant's account"
  )
  expectThat(
    sortedIds(found).join() === sortedIds(mine).join(),
    "list must return every one of the tenant's accounts"
  )
}

async function safeProjection(kit: DirectoryKit): Promise<void> {
  const tenantId = kit.freshTenant()
  await kit.seed(tenantId)
  await kit.seed(tenantId)
  const found = await kit.collect({ tenantId })
  expectThat(found.length === 2, 'list must return the accounts that were seeded')
  expectThat(
    found.every((row) => SECRET_FIELDS.every((field) => !(field in row))),
    'a listed row must not carry passwordHash, mfaSecret or mfaRecoveryCodes, not even as undefined'
  )
}

async function orderAndPaging(kit: DirectoryKit): Promise<void> {
  const tenantId = kit.freshTenant()
  const same = new Date(Date.UTC(2031, 5, 1))
  const rows = [
    await kit.seed(tenantId, { createdAt: new Date(Date.UTC(2031, 5, 2)) }),
    await kit.seed(tenantId, { createdAt: same }),
    await kit.seed(tenantId, { createdAt: same }),
    await kit.seed(tenantId)
  ]
  const first = await kit.directory.list({ tenantId, limit: PAGE_LIMIT })
  expectThat(first.items.length <= PAGE_LIMIT, 'a page must hold at most `limit` rows')
  expectThat(first.nextCursor !== null, 'a page that leaves rows behind must answer a cursor')
  const walked = await kit.collect({ tenantId, limit: PAGE_LIMIT })
  const largerIdFirst = rows
    .map((row) => row.id)
    .sort()
    .reverse()
  const expected = [...rows].sort(
    (x, y) =>
      y.createdAt.getTime() - x.createdAt.getTime() ||
      largerIdFirst.indexOf(x.id) - largerIdFirst.indexOf(y.id)
  )
  expectThat(
    walked.map((row) => row.id).join() === expected.map((row) => row.id).join(),
    'rows must come in (createdAt DESC, id DESC) order, each exactly once across the pages'
  )
}

async function filters(kit: DirectoryKit): Promise<void> {
  const tenantId = kit.freshTenant()
  const { adminRole, memberRole, activeStatus, blockedStatus } = kit.adapter.vocabulary
  const admin = await kit.seed(tenantId, { role: adminRole, name: 'Ada Lovelace' })
  const blocked = await kit.seed(tenantId, {
    status: blockedStatus,
    emailVerified: false,
    email: 'Grace.Hopper@conformance.test'
  })
  const mfa = await kit.seed(tenantId, { mfaEnabled: true, role: memberRole })
  const ids = async (query: Parameters<DirectoryKit['collect']>[0]): Promise<string> =>
    sortedIds(await kit.collect(query)).join()
  const only = (row: { id: string }): string => row.id
  expectThat(
    (await ids({ tenantId, statuses: [blockedStatus] })) === only(blocked),
    'the statuses filter must select exactly the named statuses'
  )
  expectThat(
    (await ids({ tenantId, roles: [adminRole] })) === only(admin),
    'the roles filter must select exactly the named roles'
  )
  expectThat(
    (await ids({ tenantId, emailVerified: false })) === only(blocked),
    'emailVerified false must select only unverified accounts'
  )
  expectThat(
    (await ids({ tenantId, mfaEnabled: true })) === only(mfa),
    'mfaEnabled true must select only accounts with MFA'
  )
  expectThat(
    (await ids({ tenantId, query: 'LOVELACE' })) === only(admin),
    'the query must match the name, ignoring case'
  )
  expectThat(
    (await ids({ tenantId, query: 'grace.hopper' })) === only(blocked),
    'the query must match the e-mail, ignoring case'
  )
  expectThat(
    (await ids({ tenantId, statuses: [activeStatus], roles: [memberRole] })) === only(mfa),
    'filters must combine with AND'
  )
}

async function cursorRestarts(kit: DirectoryKit): Promise<void> {
  const [a, b] = [kit.freshTenant(), kit.freshTenant()]
  const mine = [await kit.seed(a), await kit.seed(a)]
  const early = new Date(Date.UTC(2020, 0, 1))
  await kit.seed(b, { createdAt: early })
  await kit.seed(b, { createdAt: early })
  const foreign = (await kit.directory.list({ tenantId: b, limit: 1 })).nextCursor
  expectThat(foreign !== null, 'the arrangement needs a second page in the other tenant')
  for (const cursor of ['not-a-cursor', foreign]) {
    const page = await kit.directory.list({ tenantId: a, limit: 10, cursor })
    expectThat(
      page.items.every((row) => row.tenantId === a),
      'a malformed or foreign cursor must never widen the tenant'
    )
    expectThat(
      sortedIds(page.items).join() === sortedIds(mine).join(),
      'a malformed or foreign cursor must restart from the first page'
    )
  }
}

async function counts(kit: DirectoryKit): Promise<void> {
  const [tenantId, other] = [kit.freshTenant(), kit.freshTenant()]
  const { adminRole, memberRole, activeStatus, blockedStatus } = kit.adapter.vocabulary
  await kit.seed(tenantId, { role: adminRole, name: 'Counted One' })
  await kit.seed(tenantId, { status: blockedStatus, emailVerified: false, mfaEnabled: true })
  await kit.seed(tenantId)
  await kit.seed(other)
  const all = await kit.directory.count({ tenantId })
  expectThat(all.total === 3, "count must total the tenant's accounts")
  expectThat(countOf(all.byStatus, activeStatus) === 2, 'count must tally the active accounts')
  expectThat(countOf(all.byStatus, blockedStatus) === 1, 'count must tally the blocked accounts')
  expectThat(countOf(all.byRole, adminRole) === 1, 'count must tally the admins')
  expectThat(countOf(all.byRole, memberRole) === 2, 'count must tally the members')
  expectThat(all.emailUnverified === 1, 'count must tally the unverified e-mail addresses')
  expectThat(all.mfaEnabled === 1, 'count must tally the accounts with MFA')
  const named = await kit.directory.count({ tenantId, query: 'counted' })
  expectThat(named.total === 1, 'count must apply the same text filter list applies')
}

/** The read cases. */
export const readCases: DirectoryKitCase[] = [
  { name: 'read.list-tenant-isolation', run: tenantIsolation },
  { name: 'read.list-safe-projection', run: safeProjection },
  { name: 'read.list-order-and-paging', run: orderAndPaging },
  { name: 'read.list-filters', run: filters },
  { name: 'read.list-cursor-restarts', run: cursorRestarts },
  { name: 'read.count-tallies', run: counts }
]
