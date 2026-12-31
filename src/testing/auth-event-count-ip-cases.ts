/**
 * @fileoverview The conformance cases for `countByIp`: one row per stored address, the busiest first
 * and cut at `topN`, the distinct accounts of an address, the window, the type filter, the scope, an
 * empty answer and counts that are exact beyond a page.
 *
 * @layer Testing
 */

import { randomUUID } from 'node:crypto'

import type { AuthEventIpCount } from '../server/interfaces/auth-event-repository.interface'
import {
  defineCase,
  expectThat,
  type AuthEventKit,
  type AuthEventKitCase
} from './auth-event-case-kit'

/** The offset of the first instant of a count case, one minute after the start of the day. */
const BASE = 60_000

/** The rows of a count as `ip|count|distinctUsers`, for comparing and for a failure message. */
const flat = (rows: readonly AuthEventIpCount[]): string[] =>
  rows.map((row) => `${row.ip}|${row.count}|${row.distinctUsers}`)

/** Asserts that `got` holds the `ip|count|distinctUsers` rows named, in that order when `ordered`. */
function expectIps(
  got: readonly AuthEventIpCount[],
  want: string[],
  what: string,
  ordered = false
): void {
  const have = ordered ? flat(got) : flat(got).sort()
  const need = ordered ? want : [...want].sort()
  expectThat(
    have.join() === need.join(),
    `${what}: expected ${need.join(' ')}, got ${have.join(' ')}`
  )
}

/** Appends `count` events from `ip`, each of an account of its own unless `user` names one. */
async function putFrom(
  kit: AuthEventKit,
  ip: string,
  count: number,
  user?: string | null,
  at = BASE
): Promise<void> {
  for (let index = 0; index < count; index += 1) {
    await kit.put({
      ip,
      userId: user === undefined ? randomUUID() : user,
      at: kit.instant(at + index)
    })
  }
}

/** The cases of what a group is and how the busiest are chosen. */
const groupCases: AuthEventKitCase[] = [
  defineCase('count-ip.groups-by-stored-address', async (kit) => {
    await putFrom(kit, '203.0.113.7', 2)
    await putFrom(kit, '203.0.113.8', 1)
    await putFrom(kit, 'unknown', 1)
    await putFrom(kit, '2001:db8::a', 1)
    await putFrom(kit, '2001:DB8::A', 1)
    expectIps(
      await kit.repository.countByIp({ ...kit.window, tenantId: kit.own, topN: 10 }),
      ['203.0.113.7|2|2', '203.0.113.8|1|1', 'unknown|1|1', '2001:db8::a|1|1', '2001:DB8::A|1|1'],
      'a count has one row for each stored address'
    )
  }),
  defineCase('count-ip.busiest-first', async (kit) => {
    await putFrom(kit, '203.0.113.1', 1)
    await putFrom(kit, '203.0.113.2', 3)
    await putFrom(kit, '203.0.113.3', 2)
    expectIps(
      await kit.repository.countByIp({ ...kit.window, tenantId: kit.own, topN: 10 }),
      ['203.0.113.2|3|3', '203.0.113.3|2|2', '203.0.113.1|1|1'],
      'the busiest address comes first',
      true
    )
  }),
  defineCase('count-ip.top-n', async (kit) => {
    for (const [index, ip] of [10, 11, 12, 13, 14].entries()) {
      await putFrom(kit, `203.0.113.${ip}`, 5 - index, undefined, BASE + index * 10)
    }
    expectIps(
      await kit.repository.countByIp({ ...kit.window, tenantId: kit.own, topN: 3 }),
      ['203.0.113.10|5|5', '203.0.113.11|4|4', '203.0.113.12|3|3'],
      'a count keeps the `topN` busiest addresses',
      true
    )
  }),
  defineCase('count-ip.top-n-one', async (kit) => {
    await putFrom(kit, '203.0.113.1', 1, undefined, BASE + 10)
    await putFrom(kit, '203.0.113.2', 2)
    expectIps(
      await kit.repository.countByIp({ ...kit.window, tenantId: kit.own, topN: 1 }),
      ['203.0.113.2|2|2'],
      'a `topN` of 1 gives the busiest address alone'
    )
  }),
  defineCase('count-ip.empty', async (kit) => {
    const rows = await kit.repository.countByIp({ ...kit.window, tenantId: kit.tenant(), topN: 5 })
    expectThat(Array.isArray(rows) && rows.length === 0, 'a count of nothing is an empty list')
  }),
  defineCase('count-ip.exact-beyond-a-page', async (kit) => {
    await putFrom(kit, '203.0.113.7', 250)
    expectIps(
      await kit.repository.countByIp({ ...kit.window, tenantId: kit.own, topN: 5 }),
      ['203.0.113.7|250|250'],
      'a count is exact beyond the size of a page'
    )
  })
]

/** The cases of the distinct accounts of an address. */
const userCases: AuthEventKitCase[] = [
  defineCase('count-ip.distinct-users', async (kit) => {
    const [first, second] = [randomUUID(), randomUUID()]
    await putFrom(kit, '203.0.113.7', 2, first)
    await putFrom(kit, '203.0.113.7', 1, second, BASE + 10)
    await putFrom(kit, '203.0.113.7', 2, null, BASE + 20)
    expectIps(
      await kit.repository.countByIp({ ...kit.window, tenantId: kit.own, topN: 5 }),
      ['203.0.113.7|5|2'],
      'a repeated account counts once and an event with no account counts for none'
    )
  }),
  defineCase('count-ip.distinct-per-address', async (kit) => {
    const [first, second] = [randomUUID(), randomUUID()]
    await putFrom(kit, '203.0.113.7', 1, first)
    await putFrom(kit, '203.0.113.7', 1, second, BASE + 10)
    await putFrom(kit, '203.0.113.8', 1, first, BASE + 20)
    expectIps(
      await kit.repository.countByIp({ ...kit.window, tenantId: kit.own, topN: 5 }),
      ['203.0.113.7|2|2', '203.0.113.8|1|1'],
      'the accounts of an address are counted for that address'
    )
  }),
  defineCase('count-ip.same-id-in-two-tenants', async (kit) => {
    const [first, second] = [kit.tenant(), kit.tenant()]
    const [user, ip, spot] = [randomUUID(), `conformance-${randomUUID()}`, kit.spot()]
    for (const [tenantId, offset] of [
      [first, 0],
      [first, 1],
      [second, 2]
    ] as const) {
      await kit.put({ tenantId, userId: user, ip, at: kit.instant(spot.at + offset) })
    }
    const rows = await kit.repository.countByIp({
      ...spot.window,
      tenantIds: [first, second],
      topN: 100
    })
    expectIps(
      rows.filter((row) => row.ip === ip),
      [`${ip}|3|2`],
      'one id in two tenants is two accounts, and its repeated events count once'
    )
  }),
  defineCase('count-ip.same-id-on-two-planes', async (kit) => {
    const [user, ip, spot] = [randomUUID(), `conformance-${randomUUID()}`, kit.spot()]
    for (const [plane, offset] of [
      ['dashboard', 0],
      ['platform', 1],
      ['platform', 2]
    ] as const) {
      await kit.put({ plane, tenantId: '', userId: user, ip, at: kit.instant(spot.at + offset) })
    }
    const rows = await kit.repository.countByIp({ ...spot.window, tenantId: '', topN: 100 })
    expectIps(
      rows.filter((row) => row.ip === ip),
      [`${ip}|3|2`],
      'one id on the dashboard plane and on the platform plane is two accounts'
    )
  })
]

/** The cases of the window, the types and the scope of a count. */
const readCases: AuthEventKitCase[] = [
  defineCase('count-ip.window', async (kit) => {
    await putFrom(kit, '203.0.113.7', 1, undefined, BASE - 1000)
    await putFrom(kit, '203.0.113.7', 1, undefined, BASE)
    await putFrom(kit, '203.0.113.7', 1, undefined, BASE + 1000)
    await putFrom(kit, '203.0.113.7', 1, undefined, BASE + 2000)
    expectIps(
      await kit.repository.countByIp({
        tenantId: kit.own,
        from: kit.instant(BASE),
        to: kit.instant(BASE + 2000),
        topN: 5
      }),
      ['203.0.113.7|2|2'],
      'a count takes `from` and leaves `to`'
    )
  }),
  defineCase('count-ip.types', async (kit) => {
    await putFrom(kit, '203.0.113.7', 2)
    await kit.put({ ip: '203.0.113.8', type: 'logout', at: kit.instant(BASE) })
    const mine = { ...kit.window, tenantId: kit.own, topN: 5 }
    expectIps(
      await kit.repository.countByIp({ ...mine, types: ['logout'] }),
      [`203.0.113.8|1|1`],
      'a count restricted to types counts those types'
    )
    expectIps(
      await kit.repository.countByIp(mine),
      ['203.0.113.7|2|2', '203.0.113.8|1|1'],
      'a count with no types counts every type'
    )
  }),
  defineCase('count-ip.scope', async (kit) => {
    const other = kit.tenant()
    const spot = kit.spot()
    await putFrom(kit, '203.0.113.7', 2, undefined, spot.at)
    await kit.put({ tenantId: other, ip: '203.0.113.8', at: kit.instant(spot.at) })
    await kit.put({
      tenantId: '',
      plane: 'platform',
      userId: null,
      ip: '203.0.113.9',
      at: kit.instant(spot.at)
    })
    const read = (scope: object): Promise<AuthEventIpCount[]> =>
      kit.repository.countByIp({ ...spot.window, ...scope, topN: 100 })
    expectIps(
      await read({ tenantId: kit.own }),
      ['203.0.113.7|2|2'],
      'a tenant counts its own events'
    )
    expectIps(await read({ tenantId: '' }), ['203.0.113.9|1|0'], 'the empty tenant is the platform')
    expectIps(
      await read({ tenantIds: [kit.own, other] }),
      ['203.0.113.7|2|2', '203.0.113.8|1|1'],
      'tenants add up'
    )
    expectThat(
      (await read({})).length >= 3,
      'a count with no tenant reads every tenant and the platform'
    )
  })
]

/** The `countByIp` cases, in run order. */
export const countIpCases: AuthEventKitCase[] = [...groupCases, ...userCases, ...readCases]
