/**
 * @fileoverview Across-tenants lists that break the order or the cursor for rows sharing an
 * instant and an id, built over a correct store. Spec-only data for the kit's message rows.
 *
 * @layer Testing
 */

import type {
  ListUsersAcrossTenantsParams,
  UserDirectoryPage
} from '../../server/interfaces/user-directory-repository.interface'
import type { SafeAuthUser } from '../../server/interfaces/user-repository.interface'
import { withoutKey, type Base, type Mutation } from './user-directory-mutations'

type Across = NonNullable<Base['listAcrossTenants']>

/** Every row the correct across-tenants list answers for the filters, following its cursor to the end. */
async function everyRow(across: Across, p: ListUsersAcrossTenantsParams): Promise<SafeAuthUser[]> {
  const filters = withoutKey(withoutKey(p, 'cursor'), 'limit')
  const rows: SafeAuthUser[] = []
  let cursor: string | undefined
  do {
    const page: UserDirectoryPage = await across({
      ...filters,
      limit: 100,
      ...(cursor === undefined ? {} : { cursor })
    })
    rows.push(...page.items)
    cursor = page.nextCursor ?? undefined
  } while (cursor !== undefined)
  return rows
}

/** A page of `limit` rows after `offset`, its cursor naming the offset after the page. */
function pageAt(rows: readonly SafeAuthUser[], p: ListUsersAcrossTenantsParams): UserDirectoryPage {
  const from = p.cursor === undefined ? 0 : Number(p.cursor)
  const items = rows.slice(from, from + p.limit)
  return {
    items,
    nextCursor: from + items.length < rows.length ? String(from + items.length) : null
  }
}

/** An across-tenants list whose cursor names the instant and the id of the last row, and no tenant. */
export const cursorWithoutTenant: Mutation = (base) => ({
  listAcrossTenants: async (p) => {
    const rows = await everyRow(base.listAcrossTenants as Across, p)
    const at = p.cursor === undefined ? undefined : (JSON.parse(p.cursor) as [number, string])
    const after = rows.filter(
      (r) =>
        at === undefined ||
        r.createdAt.getTime() < at[0] ||
        (r.createdAt.getTime() === at[0] && r.id < at[1])
    )
    const items = after.slice(0, p.limit)
    const last = items.at(-1)
    return {
      items,
      nextCursor:
        after.length > items.length && last !== undefined
          ? JSON.stringify([last.createdAt.getTime(), last.id])
          : null
    }
  }
})

const textOrder = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0)

/** An across-tenants list that lists rows sharing an instant and an id by tenant id, the smaller first. */
export const tenantAscending: Mutation = (base) => ({
  listAcrossTenants: async (p) => {
    const rows = await everyRow(base.listAcrossTenants as Across, p)
    const ordered = [...rows].sort(
      (a, b) =>
        b.createdAt.getTime() - a.createdAt.getTime() ||
        textOrder(b.id, a.id) ||
        textOrder(a.tenantId, b.tenantId)
    )
    return pageAt(ordered, p)
  }
})
