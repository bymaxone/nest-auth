/**
 * @fileoverview The conformance cases for the order and the paging of a read: newest first, at most
 * `limit` rows, a cursor that ends on the last page, ties that keep one order, a cursor that survives
 * appends and purges between pages and stays small, and the shape and copies of what a read returns.
 *
 * @layer Testing
 */

import { randomUUID } from 'node:crypto'

import type { AuthEventRecord } from '../server/interfaces/auth-event-repository.interface'
import {
  defineCase,
  expectOrder,
  expectThat,
  sortedIds,
  type AuthEventKit,
  type AuthEventKitCase
} from './auth-event-case-kit'

/** The offset of the first instant of a paging case, one minute after the start of the day. */
const BASE = 60_000

/** The keys of a returned row. */
const ROW_KEYS = [
  'at',
  'email',
  'id',
  'ip',
  'plane',
  'reason',
  'sessionFamily',
  'tenantId',
  'type',
  'userAgent',
  'userId',
  'via'
]

/** The cursor of a page that is not the last, which a store that has none fails the case at. */
function cursorAfter(page: { nextCursor: string | null }): string {
  expectThat(page.nextCursor !== null, 'a page that is not the last has a cursor')
  return String(page.nextCursor)
}

/** Appends `count` events a second apart, the first at `BASE`, and returns them oldest first. */
async function putRun(kit: AuthEventKit, count: number): Promise<AuthEventRecord[]> {
  const sent: AuthEventRecord[] = []
  for (let index = 0; index < count; index += 1) {
    sent.push(await kit.put({ at: kit.instant(BASE + index * 1000) }))
  }
  return sent
}

/** Appends `count` events that share one instant and returns them. */
async function putTies(kit: AuthEventKit, count: number): Promise<AuthEventRecord[]> {
  const sent: AuthEventRecord[] = []
  for (let index = 0; index < count; index += 1) sent.push(await kit.put({ at: kit.instant(BASE) }))
  return sent
}

/** The ids of every row of the case's tenant, read with pages of `limit`. */
async function idsByPages(kit: AuthEventKit, limit: number): Promise<string[]> {
  const pages = await kit.pages({ tenantId: kit.own, limit })
  return pages.flatMap((page) => page.items.map((row) => row.id))
}

/** The newest-first cases and the cases of one page. */
const orderCases: AuthEventKitCase[] = [
  defineCase('list.order.newest-first', async (kit) => {
    const middle = await kit.put({ at: kit.instant(BASE + 2000) })
    const newest = await kit.put({ at: kit.instant(BASE + 3000) })
    const oldest = await kit.put({ at: kit.instant(BASE + 1000) })
    expectOrder(
      await kit.read({ tenantId: kit.own }),
      [newest, middle, oldest],
      'events appended out of order come back newest first'
    )
  }),
  defineCase('list.page.limit', async (kit) => {
    await putRun(kit, 5)
    const mine = { ...kit.window, tenantId: kit.own }
    const two = await kit.repository.list({ ...mine, limit: 2 })
    const one = await kit.repository.list({ ...mine, limit: 1 })
    const all = await kit.repository.list({ ...mine, limit: 100 })
    expectThat(two.items.length === 2 && two.nextCursor !== null, 'a page of limit 2 is full')
    expectThat(one.items.length === 1 && one.nextCursor !== null, 'a page of limit 1 is full')
    expectThat(all.items.length === 5 && all.nextCursor === null, 'a page over every row holds all')
  }),
  defineCase('list.page.last-page-has-no-cursor', async (kit) => {
    await putRun(kit, 4)
    const mine = { ...kit.window, tenantId: kit.own }
    const exact = await kit.repository.list({ ...mine, limit: 4 })
    expectThat(exact.nextCursor === null, 'a page that holds the final row has no cursor')
    const first = await kit.repository.list({ ...mine, limit: 2 })
    const last = await kit.repository.list({
      ...mine,
      limit: 2,
      cursor: cursorAfter(first)
    })
    expectThat(
      last.items.length === 2 && last.nextCursor === null,
      'the last page holds the final rows and no cursor, and no empty page follows'
    )
  }),
  defineCase('list.page.every-row-once', async (kit) => {
    const sent = await putRun(kit, 7)
    expectOrder(
      (await idsByPages(kit, 2)).map((id) => ({ id })),
      [...sent].reverse(),
      'pages of 2 give every row once, in the order of one large page'
    )
  }),
  defineCase('list.page.empty', async (kit) => {
    const page = await kit.repository.list({ ...kit.window, tenantId: kit.tenant(), limit: 10 })
    expectThat(
      Array.isArray(page.items) && page.items.length === 0 && page.nextCursor === null,
      'a window with no event answers an empty page and no cursor'
    )
  })
]

/** The cases of rows that share an instant and of a cursor between pages. */
const cursorCases: AuthEventKitCase[] = [
  defineCase('list.page.ties-across-pages', async (kit) => {
    const sent = await putTies(kit, 5)
    const got = await idsByPages(kit, 2)
    expectThat(
      sortedIds(got.map((id) => ({ id }))).join() === sortedIds(sent).join(),
      'rows that share an instant and straddle a page are neither dropped nor repeated'
    )
  }),
  defineCase('list.page.tie-order-deterministic', async (kit) => {
    await putTies(kit, 6)
    const whole = await idsByPages(kit, 100)
    for (const limit of [1, 2, 3, 6, 6]) {
      expectThat(
        (await idsByPages(kit, limit)).join() === whole.join(),
        `rows that share an instant keep one order, with pages of ${limit}`
      )
    }
  }),
  defineCase('list.page.cursor-survives-append', async (kit) => {
    const sent = await putRun(kit, 6)
    const mine = { ...kit.window, tenantId: kit.own }
    const first = await kit.repository.list({ ...mine, limit: 2 })
    await kit.put({ at: kit.instant(BASE + 10_000) })
    await kit.put({ at: kit.instant(BASE + 11_000) })
    const rest = await kit.repository.list({
      ...mine,
      limit: 100,
      cursor: cursorAfter(first)
    })
    expectOrder(
      rest.items,
      [...sent].reverse().slice(2),
      'events appended after a page change nothing in the rest of its stream'
    )
  }),
  defineCase('list.page.cursor-survives-purge', async (kit) => {
    const other = kit.tenant()
    await kit.put({ tenantId: other, at: kit.instant(BASE + 5000) })
    await kit.put({ at: kit.instant(BASE + 4000) })
    const third = await kit.put({ tenantId: other, at: kit.instant(BASE + 3000) })
    const fourth = await kit.put({ tenantId: other, at: kit.instant(BASE + 2000) })
    await kit.put({ at: kit.instant(BASE + 1000) })
    const both = { ...kit.window, tenantIds: [kit.own, other] }
    const first = await kit.repository.list({ ...both, limit: 2 })
    await kit.repository.purge({
      tenantId: kit.own,
      before: new Date(Date.parse(kit.instant(BASE + 4000)) + 1),
      limit: 100
    })
    const rest = await kit.repository.list({
      ...both,
      limit: 100,
      cursor: cursorAfter(first)
    })
    expectOrder(
      rest.items,
      [third, fourth],
      'a purge of the row a cursor points at loses nothing of the rest'
    )
  }),
  defineCase('list.page.cursor-small', async (kit) => {
    const user = randomUUID()
    const shared = {
      type: 'login_failed',
      reason: 'locked_out',
      userId: user,
      email: `${user}@conformance.test`,
      sessionFamily: user
    } as const
    await kit.put(shared)
    await kit.put(shared)
    const tenantIds = [kit.own, ...Array.from({ length: 49 }, () => kit.tenant())]
    const page = await kit.repository.list({
      ...kit.window,
      tenantIds,
      types: ['login_failed'],
      reasons: ['locked_out'],
      userId: user,
      email: shared.email,
      ip: '203.0.113.7',
      sessionFamily: user,
      plane: 'dashboard',
      limit: 1
    })
    expectThat(
      typeof page.nextCursor === 'string' &&
        page.nextCursor.length > 0 &&
        page.nextCursor.length <= 1024,
      'a cursor is not empty and has at most 1,024 characters, whatever the read asked for'
    )
  })
]

/** The cases of what a read returns. */
const returnedCases: AuthEventKitCase[] = [
  defineCase('list.row-shape', async (kit) => {
    await kit.put()
    const [row] = await kit.read({ tenantId: kit.own })
    expectThat(
      row !== undefined &&
        Object.keys(row).sort().join() === ROW_KEYS.join() &&
        Object.values(row).every((value) => value !== undefined),
      'a returned row has the twelve fields of an event and no other, none undefined'
    )
  }),
  defineCase('list.copy-out', async (kit) => {
    const sent = await kit.put()
    const mine = { ...kit.window, tenantId: kit.own, limit: 10 }
    const first = await kit.repository.list(mine)
    for (const row of first.items) row.type = 'unlock'
    first.items.length = 0
    const again = await kit.repository.list(mine)
    expectThat(
      again.items.length === 1 && again.items[0]?.type === sent.type,
      'changing a row or the array a read returned changes nothing stored'
    )
  }),
  defineCase('list.signal-accepted', async (kit) => {
    const sent = await kit.put()
    const mine = { ...kit.window, tenantId: kit.own, limit: 10 }
    const page = await kit.repository.list(mine, { signal: new AbortController().signal })
    expectOrder(
      page.items,
      [sent],
      'a read given a signal that is not aborted reads as without one'
    )
  })
]

/** The order, paging, shape, copy and signal cases, in run order. */
export const pageCases: AuthEventKitCase[] = [...orderCases, ...cursorCases, ...returnedCases]
