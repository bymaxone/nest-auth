/**
 * @fileoverview The conformance cases for `purge`: what it deletes, how many it reports, the limit that
 * bounds a call, the tenant it is scoped to, the platform, and the unscoped call that needs the
 * adapter's `reset`.
 *
 * @layer Testing
 */

import {
  defineCase,
  expectRows,
  expectThat,
  type AuthEventKit,
  type AuthEventKitCase
} from './auth-event-case-kit'

/** The offset of the first instant of a purge case, one minute after the start of the day. */
const BASE = 60_000

/** The instant `offsetMs` after the start of the day, as the `Date` a purge takes. */
const before = (kit: AuthEventKit, offsetMs: number): Date => new Date(kit.instant(offsetMs))

/** Appends `count` events of the case's tenant a second apart from `BASE`, oldest first. */
async function putRun(kit: AuthEventKit, count: number): Promise<void> {
  for (let index = 0; index < count; index += 1) {
    await kit.put({ at: kit.instant(BASE + index * 1000) })
  }
}

/** The cases of what a purge deletes and reports. */
const deletedCases: AuthEventKitCase[] = [
  defineCase('purge.older-than-before-only', async (kit) => {
    const old = await kit.put({ at: kit.instant(BASE) })
    const atBefore = await kit.put({ at: kit.instant(BASE + 1000) })
    const newer = await kit.put({ at: kit.instant(BASE + 2000) })
    const gone = await kit.repository.purge({
      tenantId: kit.own,
      before: before(kit, BASE + 1000),
      limit: 100
    })
    expectThat(
      gone === 1,
      `a purge deletes only what is older than \`before\`, it reported ${gone}`
    )
    expectRows(
      await kit.read({ tenantId: kit.own }),
      [atBefore, newer],
      `an event at \`before\` stays, and ${old.id} goes`
    )
  }),
  defineCase('purge.returns-deleted-count', async (kit) => {
    await putRun(kit, 3)
    await kit.put({ at: kit.instant(BASE + 10_000) })
    await kit.put({ at: kit.instant(BASE + 11_000) })
    const gone = await kit.repository.purge({
      tenantId: kit.own,
      before: before(kit, BASE + 5000),
      limit: 100
    })
    const left = await kit.read({ tenantId: kit.own })
    expectThat(
      gone === 3 && left.length === 2,
      `a purge reports the rows it deleted: reported ${gone}, ${left.length} rows left of 2`
    )
  }),
  defineCase('purge.empty', async (kit) => {
    const gone = await kit.repository.purge({
      tenantId: kit.tenant(),
      before: before(kit, BASE),
      limit: 100
    })
    expectThat(gone === 0, `a purge that finds nothing reports 0, it reported ${gone}`)
  }),
  defineCase('purge.reads-agree', async (kit) => {
    await kit.put({ at: kit.instant(BASE), type: 'login_failed', reason: 'locked_out' })
    await kit.put({ at: kit.instant(BASE + 1000), type: 'login_failed', reason: 'locked_out' })
    const counts = { ...kit.window, tenantId: kit.own }
    await kit.repository.purge({ tenantId: kit.own, before: before(kit, BASE + 1000), limit: 100 })
    const byReason = await kit.repository.countByReason(counts)
    const byIp = await kit.repository.countByIp({ ...counts, topN: 10 })
    expectThat(
      byReason.length === 1 &&
        byReason[0]?.count === 1 &&
        byIp.reduce((total, row) => total + row.count, 0) === 1,
      'counts reflect a purge: one event is left'
    )
  })
]

/** The cases of the limit of a call. */
const limitCases: AuthEventKitCase[] = [
  defineCase('purge.limit', async (kit) => {
    await putRun(kit, 5)
    const call = (): Promise<number> =>
      kit.repository.purge({ tenantId: kit.own, before: before(kit, BASE + 10_000), limit: 2 })
    const first = await call()
    const left = (await kit.read({ tenantId: kit.own })).length
    const rest = [await call(), await call(), await call()]
    expectThat(
      first === 2 && left === 3 && rest.join() === '2,1,0',
      `a bounded purge deletes at most \`limit\` rows: reported ${first}, ${left} left, then ${rest.join()}`
    )
  }),
  defineCase('purge.limit-keeps-newer', async (kit) => {
    await putRun(kit, 2)
    const newer = [await kit.put({ at: kit.instant(BASE + 10_000) })]
    newer.push(await kit.put({ at: kit.instant(BASE + 11_000) }))
    newer.push(await kit.put({ at: kit.instant(BASE + 12_000) }))
    await kit.repository.purge({ tenantId: kit.own, before: before(kit, BASE + 5000), limit: 3 })
    expectRows(
      await kit.read({ tenantId: kit.own }),
      newer,
      'a bounded purge never deletes an event at or after `before`'
    )
  })
]

/** The cases of the tenant a purge is scoped to. */
const scopeCases: AuthEventKitCase[] = [
  defineCase('purge.tenant-scope', async (kit) => {
    const other = kit.tenant()
    await kit.put({ at: kit.instant(BASE) })
    const kept = await kit.put({ tenantId: other, at: kit.instant(BASE) })
    const gone = await kit.repository.purge({
      tenantId: kit.own,
      before: before(kit, BASE + 5000),
      limit: 100
    })
    expectThat(gone === 1, `a purge of one tenant deletes only its rows, it reported ${gone}`)
    expectRows(await kit.read({ tenantId: other }), [kept], 'the rows of another tenant stay')
  }),
  defineCase('purge.platform-scope', async (kit) => {
    await kit.put({ tenantId: '', plane: 'platform', userId: null, at: kit.instant(BASE) })
    const kept = await kit.put({ at: kit.instant(BASE) })
    await kit.repository.purge({ tenantId: '', before: before(kit, BASE + 5000), limit: 1000 })
    expectRows(
      await kit.read({ tenantId: kit.own }),
      [kept],
      'a purge of the empty tenant deletes platform events only'
    )
    expectRows(
      await kit.read({
        tenantId: '',
        plane: 'platform',
        to: before(kit, BASE + 5000).toISOString()
      }),
      [],
      'a purge of the empty tenant deletes the platform events older than `before`'
    )
  }),
  defineCase('purge.unscoped-all-tenants', async (kit) => {
    const reset = kit.resetter()
    await reset()
    const other = kit.tenant()
    await kit.put({ at: kit.instant(BASE) })
    await kit.put({ tenantId: other, at: kit.instant(BASE) })
    await kit.put({ tenantId: '', plane: 'platform', userId: null, at: kit.instant(BASE) })
    const gone = await kit.repository.purge({ before: before(kit, BASE + 5000), limit: 100 })
    const left = await kit.read({ tenantIds: [kit.own, other, ''] })
    expectThat(
      gone === 3 && left.length === 0,
      `a purge with no tenant deletes every tenant and the platform: reported ${gone}, ${left.length} left`
    )
  })
]

/** The purge cases, in run order. */
export const purgeCases: AuthEventKitCase[] = [...deletedCases, ...limitCases, ...scopeCases]
