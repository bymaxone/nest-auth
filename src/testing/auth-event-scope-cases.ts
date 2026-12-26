/**
 * @fileoverview The conformance cases for the scope of a read: one tenant, several tenants, the platform
 * plane's empty tenant, no tenant at all, and the plane filter. An event of one tenant is never returned
 * for another, and the empty tenant is a tenant like any other.
 *
 * @layer Testing
 */

import type { AuthEventRecord } from '../server/interfaces/auth-event-repository.interface'
import {
  defineCase,
  expectRows,
  expectThat,
  rowOf,
  type AuthEventKit,
  type AuthEventKitCase
} from './auth-event-case-kit'

/** Appends one event for each of `tenants` and returns them in the same order. */
async function onePerTenant(
  kit: AuthEventKit,
  tenants: readonly string[]
): Promise<AuthEventRecord[]> {
  const sent: AuthEventRecord[] = []
  for (const tenantId of tenants) sent.push(await kit.put({ tenantId }))
  return sent
}

/** Whether no row of `rows` is one of `others`. */
const hasNoneOf = (rows: readonly { id: string }[], others: readonly { id: string }[]): boolean =>
  rows.every((row) => others.every((other) => other.id !== row.id))

/** The scope cases, in run order. */
export const scopeCases: AuthEventKitCase[] = [
  defineCase('list.scope.tenant-isolation', async (kit) => {
    const mine = await kit.put()
    await kit.put({ tenantId: kit.tenant() })
    expectRows(
      await kit.read({ tenantId: kit.own }),
      [mine],
      'a read of one tenant returns that tenant only'
    )
  }),
  defineCase('list.scope.platform-tenant-is-a-tenant', async (kit) => {
    const platform = await kit.put({ tenantId: '' })
    const dashboard = await kit.put()
    const rows = await kit.read({ tenantId: '' })
    rowOf(rows, platform.id, 'the platform event of a read of the empty tenant')
    expectThat(
      rows.every((row) => row.tenantId === '') && hasNoneOf(rows, [dashboard]),
      'the empty tenant names the platform plane, never an absent tenant'
    )
  }),
  defineCase('list.scope.tenant-excludes-platform', async (kit) => {
    const platform = await kit.put({ tenantId: '' })
    const mine = await kit.put()
    const rows = await kit.read({ tenantId: kit.own })
    expectRows(rows, [mine], 'a read of a tenant returns that tenant only')
    expectThat(hasNoneOf(rows, [platform]), 'a read of a tenant never returns the platform plane')
  }),
  defineCase('list.scope.tenant-ids', async (kit) => {
    const [first, second, third] = [kit.own, kit.tenant(), kit.tenant()]
    const [a, b, c] = await onePerTenant(kit, [first, second, third])
    const platform = await kit.put({ tenantId: '' })
    expectRows(
      await kit.read({ tenantIds: [first, second] }),
      [a, b] as AuthEventRecord[],
      'a read of two tenants returns those two only'
    )
    const withPlatform = await kit.read({ tenantIds: [first, ''] })
    rowOf(withPlatform, platform.id, 'the platform event of a read that lists the empty tenant')
    rowOf(withPlatform, (a as AuthEventRecord).id, 'the event of the listed tenant')
    expectThat(
      hasNoneOf(withPlatform, [b, c] as AuthEventRecord[]),
      'a read that lists two tenants returns no third'
    )
  }),
  defineCase('list.scope.fifty-tenants', async (kit) => {
    const tenants = Array.from({ length: 50 }, () => kit.tenant())
    const sent = await onePerTenant(kit, tenants)
    expectRows(await kit.read({ tenantIds: tenants }), sent, 'a read of fifty tenants')
  }),
  defineCase('list.scope.unscoped-spans-everything', async (kit) => {
    const sent = await onePerTenant(kit, [kit.own, kit.tenant(), ''])
    const rows = await kit.read()
    for (const record of sent) rowOf(rows, record.id, `an event of tenant "${record.tenantId}"`)
  }),
  defineCase('list.scope.plane', async (kit) => {
    const scope = { tenantIds: [kit.own, ''] }
    const dashboard = await kit.put()
    const platform = await kit.put({ tenantId: '' })
    const onPlatform = await kit.read({ ...scope, plane: 'platform' })
    rowOf(onPlatform, platform.id, 'the platform event of a platform read')
    expectThat(
      onPlatform.every((row) => row.plane === 'platform'),
      'a read of the platform plane returns no dashboard event'
    )
    const onDashboard = await kit.read({ ...scope, plane: 'dashboard' })
    rowOf(onDashboard, dashboard.id, 'the dashboard event of a dashboard read')
    expectThat(
      onDashboard.every((row) => row.plane === 'dashboard'),
      'a read of the dashboard plane returns no platform event'
    )
  }),
  defineCase('list.scope.plane-and-tenant', async (kit) => {
    await onePerTenant(kit, [kit.own, ''])
    const dashboardOfPlatform = await kit.read({ tenantId: '', plane: 'dashboard' })
    expectThat(dashboardOfPlatform.length === 0, 'the empty tenant holds no dashboard event')
    const platformOfTenant = await kit.read({ tenantId: kit.own, plane: 'platform' })
    expectThat(platformOfTenant.length === 0, 'a tenant holds no platform event')
  })
]
