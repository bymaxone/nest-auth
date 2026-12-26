/**
 * @fileoverview The read cases of the platform user conformance kit: the safe projection, order and
 * paging, the limit bounds, the filters, the cursor rule and the counts.
 *
 * @layer Testing
 */

import { randomUUID } from 'node:crypto'

import type { SafeAuthPlatformUser } from '../server/interfaces/platform-user-repository.interface'
import {
  expectThat,
  isListedInOrder,
  sortedIds,
  type PlatformKit,
  type PlatformKitCase
} from './platform-user-case-kit'

/** Every key a `SafeAuthPlatformUser` may carry: a row with any other key leaks. */
const SAFE_KEYS: ReadonlySet<string> = new Set([
  'id',
  'email',
  'name',
  'role',
  'status',
  'mfaEnabled',
  'platformId',
  'lastLoginAt',
  'updatedAt',
  'createdAt'
])

/** A page of two over four accounts, to force a second page. */
const PAGE_LIMIT = 2

/** The tally a record holds for a key, or `undefined` when it holds none. */
const countOf = (tally: Record<string, number>, key: string): number | undefined =>
  new Map(Object.entries(tally)).get(key)

/** Asserts that no row carries a key outside the safe set, nor the value of a seeded secret. */
function expectSafeRows(rows: readonly SafeAuthPlatformUser[], token: string): void {
  expectThat(
    rows.every((row) => Object.keys(row).every((key) => SAFE_KEYS.has(key))),
    'a listed row must carry only the safe fields of an account, not even a secret key as undefined'
  )
  expectThat(
    rows.every((row) => !JSON.stringify(row).includes(token)),
    'a listed row must not carry the value of a secret field'
  )
}

async function safeProjection(kit: PlatformKit): Promise<void> {
  const token = randomUUID()
  const secrets = {
    passwordHash: `hash-${token}`,
    mfaSecret: `mfa-${token}`,
    mfaRecoveryCodes: [`code-${token}`]
  }
  await kit.seed(secrets)
  await kit.seed(secrets)
  const found = await kit.collect()
  expectThat(found.length === 2, 'list must return the accounts that were seeded')
  expectSafeRows(found, token)
}

async function orderAndPaging(kit: PlatformKit): Promise<void> {
  const same = new Date(Date.UTC(2031, 5, 1))
  const rows = [
    await kit.seed(),
    await kit.seed({ createdAt: same }),
    await kit.seed({ createdAt: same }),
    await kit.seed()
  ]
  const first = await kit.list()({ limit: PAGE_LIMIT })
  expectThat(first.items.length <= PAGE_LIMIT, 'a page must hold at most `limit` rows')
  expectThat(first.nextCursor !== null, 'a page that leaves rows behind must answer a cursor')
  const walked = await kit.collect({ limit: PAGE_LIMIT })
  expectThat(
    isListedInOrder(walked, rows),
    'rows must come in (createdAt DESC, id DESC) order, each exactly once across the pages'
  )
  const whole = await kit.collect()
  expectThat(
    walked.map((row) => row.id).join() === whole.map((row) => row.id).join(),
    'the order must be the same with a limit of 100 as with small pages'
  )
  const second = await kit.list()({ limit: PAGE_LIMIT, cursor: first.nextCursor })
  expectThat(
    second.nextCursor === null,
    'a final page that exactly fills the limit must answer a null cursor'
  )
}

/** A tie of three at one instant, with a newer and an older account, walked at three page sizes. */
async function tieAcrossPages(kit: PlatformKit): Promise<void> {
  const tie = new Date(Date.UTC(2031, 5, 1))
  const instants = [new Date(Date.UTC(2029, 0, 1)), tie, tie, tie, new Date(Date.UTC(2032, 0, 1))]
  const rows = []
  for (const createdAt of instants) rows.push(await kit.seed({ createdAt }))
  expectThat(
    rows.map((row) => Number(row.createdAt)).join() === instants.map(Number).join(),
    'seed must store the createdAt it was given, or the tie is not a tie'
  )
  for (const limit of [1, 2, 3]) {
    const walked = await kit.collect({ limit })
    expectThat(
      isListedInOrder(walked, rows),
      `accounts created at one instant must each appear once, in order, when the page boundary falls inside the tie (limit ${String(limit)})`
    )
  }
}

/** Every page of every filtered, paged and cursor read, held to the safe projection. */
async function safeWhenFiltered(kit: PlatformKit): Promise<void> {
  const { activeStatus, blockedStatus } = kit.adapter.vocabulary
  const token = randomUUID()
  const secrets = {
    passwordHash: `hash-${token}`,
    mfaSecret: `mfa-${token}`,
    mfaRecoveryCodes: [`code-${token}`]
  }
  for (let count = 0; count < 3; count += 1) await kit.seed(secrets)
  // Blocked accounts that the query `staff` does not match, so the reads below count them by status only.
  for (let count = 0; count < 2; count += 1)
    await kit.seed({
      ...secrets,
      status: blockedStatus,
      name: `other ${String(count)}`,
      email: `other-${randomUUID()}@conformance.test`
    })
  const reads = [
    { read: { query: 'staff' }, limit: 1, rows: 3 },
    { read: { statuses: [activeStatus] }, limit: 1, rows: 3 },
    { read: { query: 'staff', statuses: [activeStatus] }, limit: 1, rows: 3 },
    { read: { query: 'staff' }, limit: 2, rows: 3 },
    { read: { statuses: [activeStatus, blockedStatus] }, limit: 2, rows: 5 },
    { read: { query: 'other ' }, limit: 1, rows: 2 },
    { read: { query: 'other-' }, limit: 1, rows: 2 }
  ]
  for (const { read, limit, rows } of reads) {
    const pages = await kit.pages({ ...read, limit })
    expectThat(
      pages.length === Math.ceil(rows / limit) &&
        pages.flatMap((page) => page.items).length === rows,
      'a filtered read must return the accounts that match, one page at a time'
    )
    expectSafeRows(
      pages.flatMap((page) => page.items),
      token
    )
  }
}

/** Matches older than the accounts the filter leaves out, read through a page smaller than the newer rows. */
async function filterBeforeLimit(kit: PlatformKit): Promise<void> {
  const { blockedStatus } = kit.adapter.vocabulary
  for (let count = 0; count < 3; count += 1) {
    await kit.seed({ name: `needle ${String(count)}`, status: blockedStatus })
  }
  for (let count = 0; count < 4; count += 1) await kit.seed()
  const filters = [{ query: 'needle' }, { statuses: [blockedStatus] }]
  for (const filter of filters) {
    const pages = await kit.pages({ ...filter, limit: 2 })
    expectThat(
      pages.map((page) => page.items.length).join() === '2,1',
      'a filter must apply before the page is cut: a page holds `limit` rows unless it is the last'
    )
  }
}

async function limitBounds(kit: PlatformKit): Promise<void> {
  const rows = [await kit.seed(), await kit.seed(), await kit.seed()]
  const one = await kit.list()({ limit: 1 })
  expectThat(one.items.length === 1, 'a limit of 1 must return one row')
  expectThat(one.nextCursor !== null, 'a limit of 1 over several accounts must answer a cursor')
  const stepped = await kit.collect({ limit: 1 })
  expectThat(
    sortedIds(stepped).join() === sortedIds(rows).join(),
    'a limit of 1 must walk every account exactly once'
  )
  const widest = await kit.list()({ limit: 100 })
  expectThat(
    sortedIds(widest.items).join() === sortedIds(rows).join(),
    'a limit of 100 must be honored and return every account when fewer exist'
  )
  expectThat(widest.nextCursor === null, 'a limit of 100 over fewer accounts must answer no cursor')
}

async function filters(kit: PlatformKit): Promise<void> {
  const { adminRole, memberRole, activeStatus, blockedStatus } = kit.adapter.vocabulary
  const named = await kit.seed({ role: adminRole, name: 'Ada Lovelace' })
  const blocked = await kit.seed({
    status: blockedStatus,
    role: memberRole,
    email: 'Grace.Hopper@conformance.test'
  })
  await kit.seed()
  const ids = async (query: Parameters<PlatformKit['collect']>[0]): Promise<string> =>
    sortedIds(await kit.collect(query)).join()
  expectThat(
    (await ids({ statuses: [blockedStatus] })) === blocked.id,
    'the statuses filter must select exactly the named statuses'
  )
  expectThat(
    (await ids({ query: 'LOVELACE' })) === named.id,
    'the query must match the name, ignoring case'
  )
  expectThat(
    (await ids({ query: 'grace.hopper' })) === blocked.id,
    'the query must match the e-mail, ignoring case'
  )
  expectThat(
    (await ids({ query: 'lovelace', statuses: [blockedStatus] })) === '',
    'the query and the statuses must combine with AND'
  )
  expectThat(
    (await ids({ query: 'hopper', statuses: [activeStatus, blockedStatus] })) === blocked.id,
    'an account that matches the query and one of the statuses must be returned'
  )
  expectThat(
    (await ids({ query: 'lovelace', statuses: [activeStatus, blockedStatus] })) === named.id,
    'a query that matches one account must not return the others the statuses allow'
  )
}

async function cursorRestarts(kit: PlatformKit): Promise<void> {
  const mine = [await kit.seed(), await kit.seed(), await kit.seed()]
  const page = await kit.list()({ limit: 10, cursor: 'not-a-cursor' })
  expectThat(
    sortedIds(page.items).join() === sortedIds(mine).join(),
    'a malformed cursor must restart from the first page'
  )
}

async function countTallies(kit: PlatformKit): Promise<void> {
  const { adminRole, memberRole, activeStatus, blockedStatus } = kit.adapter.vocabulary
  await kit.seed({ role: adminRole })
  await kit.seed({ status: blockedStatus })
  await kit.seed()
  const all = await kit.count()()
  expectThat(all.total === 3, 'count must total the accounts')
  expectThat(countOf(all.byStatus, activeStatus) === 2, 'count must tally the active accounts')
  expectThat(countOf(all.byStatus, blockedStatus) === 1, 'count must tally the blocked accounts')
  expectThat(countOf(all.byRole, adminRole) === 1, 'count must tally the admins')
  expectThat(countOf(all.byRole, memberRole) === 2, 'count must tally the members')
}

/** The read cases. */
export const readCases: PlatformKitCase[] = [
  { name: 'read.list-safe-projection', run: safeProjection },
  { name: 'read.list-order-and-paging', run: orderAndPaging },
  { name: 'read.list-tie-across-pages', run: tieAcrossPages },
  { name: 'read.list-safe-when-filtered', run: safeWhenFiltered },
  { name: 'read.list-filter-before-limit', run: filterBeforeLimit },
  { name: 'read.list-limit-bounds', run: limitBounds },
  { name: 'read.list-filters', run: filters },
  { name: 'read.list-cursor-restarts', run: cursorRestarts },
  { name: 'read.count-tallies', run: countTallies }
]
