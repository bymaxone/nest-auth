/**
 * @fileoverview The read cases of the user directory conformance kit: tenant isolation, the safe
 * projection, order and paging, the filters, the cursor rules and the counts.
 *
 * @layer Testing
 */

import { randomUUID } from 'node:crypto'

import type { SafeAuthUser } from '../server/interfaces/user-repository.interface'
import {
  expectThat,
  sortedIds,
  type DirectoryKit,
  type DirectoryKitCase
} from './user-directory-case-kit'
import type { UserDirectorySeed } from './user-directory-conformance.types'

/** Every key a `SafeAuthUser` may carry: a row with any other key leaks. */
const SAFE_KEYS: ReadonlySet<string> = new Set([
  'id',
  'email',
  'name',
  'role',
  'status',
  'tenantId',
  'emailVerified',
  'mfaEnabled',
  'oauthProvider',
  'oauthProviderId',
  'lastLoginAt',
  'createdAt'
])

/** Secret fields with values no safe field can hold, so a leak is found by key and by value. */
const secretsOf = (token: string): Partial<UserDirectorySeed> => ({
  passwordHash: `hash-${token}`,
  mfaSecret: `mfa-${token}`,
  mfaRecoveryCodes: [`code-${token}`]
})

/** Asserts that no row carries a key outside the safe set, nor the value of a seeded secret. */
function expectSafeRows(rows: readonly SafeAuthUser[], token: string, what: string): void {
  expectThat(
    rows.every((row) => Object.keys(row).every((key) => SAFE_KEYS.has(key))),
    `${what} must carry only the safe fields of an account, not even a secret key as undefined`
  )
  expectThat(
    rows.every((row) => !JSON.stringify(row).includes(token)),
    `${what} must not carry the value of a secret field`
  )
}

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
  const token = randomUUID()
  await kit.seed(tenantId, secretsOf(token))
  await kit.seed(tenantId, secretsOf(token))
  const found = await kit.collect({ tenantId })
  expectThat(found.length === 2, 'list must return the accounts that were seeded')
  expectSafeRows(found, token, 'a listed row')
}

async function orderAndPaging(kit: DirectoryKit): Promise<void> {
  const tenantId = kit.freshTenant()
  const same = new Date(Date.UTC(2031, 5, 1))
  const newest = await kit.seed(tenantId, { createdAt: new Date(Date.UTC(2031, 5, 2)) })
  const tiedA = await kit.seed(tenantId, { createdAt: same })
  const tiedB = await kit.seed(tenantId, { createdAt: same })
  const oldest = await kit.seed(tenantId)
  const first = await kit.directory.list({ tenantId, limit: PAGE_LIMIT })
  expectThat(first.items.length <= PAGE_LIMIT, 'a page must hold at most `limit` rows')
  expectThat(first.nextCursor !== null, 'a page that leaves rows behind must answer a cursor')
  const walked = await kit.collect({ tenantId, limit: PAGE_LIMIT })
  // The two rows that share an instant come larger id first, in the code-unit order the port names.
  const [smaller, larger] = ascending(tiedA.id, tiedB.id)
  const expected = [newest.id, larger, smaller, oldest.id]
  expectThat(
    walked.map((row) => row.id).join() === expected.join(),
    'rows must come in (createdAt DESC, id DESC) order, each exactly once across the pages'
  )
  const second = await kit.directory.list({
    tenantId,
    limit: PAGE_LIMIT,
    cursor: first.nextCursor
  })
  expectThat(
    second.nextCursor === null,
    'a final page that exactly fills the limit must answer a null cursor'
  )
}

async function limitBounds(kit: DirectoryKit): Promise<void> {
  const tenantId = kit.freshTenant()
  const rows = [await kit.seed(tenantId), await kit.seed(tenantId), await kit.seed(tenantId)]
  const one = await kit.directory.list({ tenantId, limit: 1 })
  expectThat(one.items.length === 1, 'a limit of 1 must return one row')
  expectThat(one.nextCursor !== null, 'a limit of 1 over several accounts must answer a cursor')
  const stepped = await kit.collect({ tenantId, limit: 1 })
  expectThat(
    sortedIds(stepped).join() === sortedIds(rows).join(),
    'a limit of 1 must walk every account exactly once'
  )
  const widest = await kit.directory.list({ tenantId, limit: 100 })
  expectThat(
    sortedIds(widest.items).join() === sortedIds(rows).join(),
    'a limit of 100 must be honored and return every account when fewer exist'
  )
  expectThat(widest.nextCursor === null, 'a limit of 100 over fewer accounts must answer no cursor')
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

async function acrossTenantsList(kit: DirectoryKit): Promise<void> {
  const [a, b, c] = [kit.freshTenant(), kit.freshTenant(), kit.freshTenant()]
  const [token, secret] = [randomUUID(), randomUUID()]
  // Fixed, distinct instants, so the order of the pages is the one the port names and not the clock's.
  const at = (day: number): { createdAt: Date } => ({ createdAt: new Date(Date.UTC(2031, 2, day)) })
  const named = { name: `Across ${token}`, ...secretsOf(secret) }
  // When the adapter can store a chosen id, the older the account the larger its id, so an order by id
  // (the tie-break) cannot pass for the order by instant. Otherwise the ids are the adapter's own.
  const ids = [randomUUID(), randomUUID(), randomUUID(), randomUUID()].sort().reverse()
  const place = async (tenantId: string, day: number): Promise<SafeAuthUser> => {
    const id = ids[day - 1] as string
    return kit.adapter.seedWithId === undefined
      ? await kit.seed(tenantId, { ...named, ...at(day) })
      : await kit.seedWithId(tenantId, id, { ...named, ...at(day) })
  }
  const inA = [await place(a, 1), await place(a, 4)]
  const inB = await place(b, 3)
  const inC = await place(c, 2)
  const narrowed = await kit.collectAcross({ tenantIds: [a, b], query: token, limit: 2 })
  expectThat(
    sortedIds(narrowed).join() === sortedIds([...inA, inB]).join(),
    "listAcrossTenants must return exactly the named tenants' accounts, each once across the pages"
  )
  expectThat(
    keysOf(narrowed).join() === keysOf([inA[1], inB, inA[0]] as SafeAuthUser[]).join(),
    'listAcrossTenants must list newest first across the tenants and across the pages'
  )
  const every = await kit.collectAcross({ query: token })
  expectThat(
    sortedIds(every).join() === sortedIds([...inA, inB, inC]).join(),
    'listAcrossTenants must read every tenant when no tenantIds is given'
  )
  expectThat(
    keysOf(every).join() === keysOf([inA[1], inB, inC, inA[0]] as SafeAuthUser[]).join(),
    'listAcrossTenants must list newest first when no tenantIds is given'
  )
  expectSafeRows(every, secret, 'an across-tenants row')
}

/** The `tenant/id` of rows, in the order given. */
const keysOf = (rows: readonly SafeAuthUser[]): string[] => rows.map((r) => `${r.tenantId}/${r.id}`)

/** The two texts, the smaller first, in the code-unit order the directory lists by. */
const ascending = (a: string, b: string): [string, string] => [a, b].sort() as [string, string]

async function acrossTenantsTie(kit: DirectoryKit): Promise<void> {
  const [lo, hi] = ascending(kit.freshTenant(), kit.freshTenant())
  const ids = Array.from({ length: 5 }, () => randomUUID())
    .sort()
    .reverse()
  const asked = [lo, hi]
  const token = randomUUID()
  const tied = { name: `Tie ${token}`, createdAt: new Date(Date.UTC(2031, 0, 1)) }
  // An account of a third tenant exists first, so a list that ignores `tenantIds` answers it. The read also
  // comes before the tied rows so an adapter without `listAcrossTenants` is reported for that method.
  await kit.seed(kit.freshTenant())
  const before = await kit.collectAcross({ tenantIds: asked, limit: 1 })
  expectThat(
    before.length === 0,
    'listAcrossTenants must not return an account of a tenant not asked for'
  )
  // The ids alternate which tenant stores first, then the second tenant's rows follow in the opposite id
  // order, so neither storage order, oldest or newest first, nor tenant before id is the order the port names.
  const first = ids.map((id, i) => [id, i % 2 === 0 ? lo : hi] as const)
  for (const [id, tenantId] of first) await kit.seedWithId(tenantId, id, tied)
  for (const [id, tenantId] of [...first].reverse()) {
    await kit.seedWithId(tenantId === lo ? hi : lo, id, tied)
  }
  const expected = ids.flatMap((id) => [`${hi}/${id}`, `${lo}/${id}`])
  for (const limit of [1, 100]) {
    const keys = keysOf(await kit.collectAcross({ tenantIds: asked, query: token, limit }))
    expectThat(
      [...keys].sort().join() === [...expected].sort().join(),
      'listAcrossTenants must return accounts that share an instant, each once, when a page ends between them'
    )
    expectThat(
      keys.join() === expected.join(),
      'listAcrossTenants must list accounts that share an instant by id, then by tenant id, each the larger first'
    )
  }
}

async function acrossTenantsCount(kit: DirectoryKit): Promise<void> {
  const [a, b, c] = [kit.freshTenant(), kit.freshTenant(), kit.freshTenant()]
  const { adminRole, memberRole } = kit.adapter.vocabulary
  const token = randomUUID()
  const named = { name: `Counted ${token}` }
  await kit.seed(a, { ...named, role: adminRole })
  await kit.seed(a, { ...named, mfaEnabled: true })
  await kit.seed(b, { ...named, emailVerified: false })
  await kit.seed(c)
  const all = await kit.countAcross()({ query: token })
  expectThat(all.total === 3, 'countAcrossTenants must total the matching accounts of every tenant')
  expectThat(countOf(all.byRole, adminRole) === 1, 'countAcrossTenants must tally the admins')
  expectThat(countOf(all.byRole, memberRole) === 2, 'countAcrossTenants must tally the members')
  expectThat(
    all.emailUnverified === 1 && all.mfaEnabled === 1,
    'countAcrossTenants must tally the unverified and the MFA accounts'
  )
  expectThat(all.tenants >= 2, 'countAcrossTenants must count the tenants that hold a match')
}

/** The read cases. */
export const readCases: DirectoryKitCase[] = [
  { name: 'read.list-tenant-isolation', run: tenantIsolation },
  { name: 'read.list-safe-projection', run: safeProjection },
  { name: 'read.list-order-and-paging', run: orderAndPaging },
  { name: 'read.list-limit-bounds', run: limitBounds },
  { name: 'read.list-filters', run: filters },
  { name: 'read.list-cursor-restarts', run: cursorRestarts },
  { name: 'read.count-tallies', run: counts },
  { name: 'read.across-tenants-list', run: acrossTenantsList },
  {
    name: 'read.across-tenants-tie',
    run: acrossTenantsTie,
    applies: (adapter) => adapter.seedWithId !== undefined
  },
  { name: 'read.across-tenants-count', run: acrossTenantsCount }
]
