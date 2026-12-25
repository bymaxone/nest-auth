/**
 * @fileoverview What the list and search cases of the tenant registry kit arrange with: tenants stored in
 * a group under one label prefix, some of them already suspended.
 *
 * @layer Testing
 */

import type { NewAuthTenant } from '../server/interfaces/tenant-registry.interface'
import type { TenantKit } from './tenant-registry-case-kit'

/** A tenant that is stored suspended, so a case needs no `update` to arrange it. */
export const suspendedNow = (): Partial<NewAuthTenant> => ({
  status: 'suspended',
  suspendedAt: new Date()
})

/**
 * Stores `count` tenants whose labels start with one fresh prefix, created a second apart. `over` gives
 * the fields of the one at each position, so a case can store some of them suspended.
 */
export async function storeGroup(
  kit: TenantKit,
  count: number,
  over: (n: number) => Partial<NewAuthTenant> = () => ({})
): Promise<{ tag: string; rows: string[] }> {
  const tag = String(kit.fresh().hostLabel)
  const rows: string[] = []
  for (let n = 0; n < count; n += 1) {
    const row = await kit.store({ hostLabel: `${tag}-${n}`, ...over(n) })
    rows.push(row.id)
  }
  return { tag, rows }
}
