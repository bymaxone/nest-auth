/**
 * @fileoverview The conformance cases for `countByReason`: one row per type and reason, a null reason
 * for a type that carries none, the window, the type filter, the scope, the plane that is not a group,
 * an empty answer and counts that are exact beyond a page.
 *
 * @layer Testing
 */

import type { AuthEventReasonCount } from '../server/interfaces/auth-event-repository.interface'
import {
  defineCase,
  expectThat,
  type AuthEventKit,
  type AuthEventKitCase
} from './auth-event-case-kit'

/** The offset of the first instant of a count case, one minute after the start of the day. */
const BASE = 60_000

/** The rows of a count as `type|reason|count`, sorted, for comparing and for a failure message. */
const flat = (rows: readonly AuthEventReasonCount[]): string[] =>
  rows.map((row) => `${row.type}|${row.reason ?? 'null'}|${row.count}`).sort()

/** Asserts that `got` holds exactly the `type|reason|count` rows named, which are given sorted. */
function expectCounts(got: readonly AuthEventReasonCount[], want: string[], what: string): void {
  expectThat(
    flat(got).join() === want.join(),
    `${what}: expected ${want.join(' ')}, got ${flat(got).join(' ')}`
  )
}

/** Appends `count` events of one type and reason for the case's tenant, a millisecond apart from `at`. */
async function putMany(
  kit: AuthEventKit,
  count: number,
  type: 'login_failed' | 'login' | 'sessions_revoked',
  reason: string | null,
  at = BASE
): Promise<void> {
  for (let index = 0; index < count; index += 1) {
    await kit.put({ type, reason, at: kit.instant(at + index) })
  }
}

/** The cases of what a group is. */
const groupCases: AuthEventKitCase[] = [
  defineCase('count-reason.groups', async (kit) => {
    await putMany(kit, 2, 'login_failed', 'invalid_credentials')
    await putMany(kit, 1, 'login_failed', 'locked_out')
    await putMany(kit, 3, 'sessions_revoked', 'logout')
    expectCounts(
      await kit.repository.countByReason({ ...kit.window, tenantId: kit.own }),
      [
        'login_failed|invalid_credentials|2',
        'login_failed|locked_out|1',
        'sessions_revoked|logout|3'
      ],
      'a count has one row for each type and reason'
    )
  }),
  defineCase('count-reason.null-reason', async (kit) => {
    await putMany(kit, 2, 'login', null)
    expectCounts(
      await kit.repository.countByReason({ ...kit.window, tenantId: kit.own }),
      ['login|null|2'],
      'a type that carries no reason counts under a null reason'
    )
  }),
  defineCase('count-reason.plane-is-not-a-group', async (kit) => {
    const spot = kit.spot()
    await putMany(kit, 1, 'login_failed', 'locked_out', spot.at)
    await kit.put({
      tenantId: '',
      plane: 'platform',
      userId: null,
      type: 'login_failed',
      reason: 'locked_out',
      at: kit.instant(spot.at)
    })
    expectCounts(
      await kit.repository.countByReason({ ...spot.window, tenantIds: [kit.own, ''] }),
      ['login_failed|locked_out|2'],
      'the plane of an event is not a group of a count'
    )
  }),
  defineCase('count-reason.empty', async (kit) => {
    const rows = await kit.repository.countByReason({ ...kit.window, tenantId: kit.tenant() })
    expectThat(
      Array.isArray(rows) && rows.length === 0,
      'a count of nothing is an empty list, with no row of zero'
    )
  }),
  defineCase('count-reason.exact-beyond-a-page', async (kit) => {
    await putMany(kit, 250, 'login_failed', 'invalid_credentials')
    expectCounts(
      await kit.repository.countByReason({ ...kit.window, tenantId: kit.own }),
      ['login_failed|invalid_credentials|250'],
      'a count is exact beyond the size of a page'
    )
  })
]

/** The cases of the window, the types and the scope of a count. */
const readCases: AuthEventKitCase[] = [
  defineCase('count-reason.window', async (kit) => {
    await putMany(kit, 1, 'login', null, BASE - 1000)
    await putMany(kit, 1, 'login', null, BASE)
    await putMany(kit, 1, 'login', null, BASE + 1000)
    await putMany(kit, 1, 'login', null, BASE + 2000)
    expectCounts(
      await kit.repository.countByReason({
        tenantId: kit.own,
        from: kit.instant(BASE),
        to: kit.instant(BASE + 2000)
      }),
      ['login|null|2'],
      'a count takes `from` and leaves `to`'
    )
  }),
  defineCase('count-reason.types', async (kit) => {
    await putMany(kit, 2, 'login', null)
    await putMany(kit, 1, 'sessions_revoked', 'logout')
    const mine = { ...kit.window, tenantId: kit.own }
    expectCounts(
      await kit.repository.countByReason({ ...mine, types: ['sessions_revoked'] }),
      ['sessions_revoked|logout|1'],
      'a count restricted to types counts those types'
    )
    expectCounts(
      await kit.repository.countByReason(mine),
      ['login|null|2', 'sessions_revoked|logout|1'],
      'a count with no types counts every type'
    )
  }),
  defineCase('count-reason.scope', async (kit) => {
    const other = kit.tenant()
    const spot = kit.spot()
    await putMany(kit, 2, 'login', null, spot.at)
    await kit.put({ tenantId: other, type: 'login', at: kit.instant(spot.at) })
    await kit.put({ tenantId: '', plane: 'platform', userId: null, at: kit.instant(spot.at) })
    const read = (scope: object): Promise<AuthEventReasonCount[]> =>
      kit.repository.countByReason({ ...spot.window, ...scope })
    expectCounts(
      await read({ tenantId: kit.own }),
      ['login|null|2'],
      'a tenant counts its own events'
    )
    expectCounts(await read({ tenantId: '' }), ['login|null|1'], 'the empty tenant is the platform')
    expectCounts(await read({ tenantIds: [kit.own, other] }), ['login|null|3'], 'tenants add up')
    const every = await read({})
    expectThat(
      every.reduce((total, row) => total + row.count, 0) >= 4,
      'a count with no tenant reads every tenant and the platform'
    )
  })
]

/** The `countByReason` cases, in run order. */
export const countReasonCases: AuthEventKitCase[] = [...groupCases, ...readCases]
