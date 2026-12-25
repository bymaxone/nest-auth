/**
 * @fileoverview The optional reads of the tenant registry port: the keyset list, its cursor and status
 * filter, and the status counts. The search filter has its own file.
 *
 * @layer Testing
 */

import { allOf, expectThat, type TenantKit, type TenantKitCase } from './tenant-registry-case-kit'
import { storeGroup, suspendedNow } from './tenant-registry-list-helpers'

/** The cases that list a registry: ordering, paging, the cursor, and the status and search filters on every page. */
export const listCases: readonly TenantKitCase[] = [
  {
    name: 'list.order',
    run: async (kit: TenantKit): Promise<void> => {
      const { tag, rows } = await storeGroup(kit, 3)
      const ids = (await kit.collect(tag)).map((row) => row.id)
      expectThat(ids.join() === [...rows].reverse().join(), 'list must return the newest first')
    }
  },
  {
    name: 'list.order-ties',
    run: async (kit: TenantKit): Promise<void> => {
      const tag = String(kit.fresh().hostLabel)
      const at = new Date(Date.UTC(2031, 0, 1))
      const low = await kit.store({ id: `${tag}-a`, hostLabel: `${tag}-a`, createdAt: at })
      const high = await kit.store({ id: `${tag}-b`, hostLabel: `${tag}-b`, createdAt: at })
      const pages = await kit.pages(tag, 1)
      expectThat(
        pages
          .flat()
          .map((row) => row.id)
          .join() === [high.id, low.id].join(),
        'rows created at one instant must be ordered by id, largest first, across pages of one row'
      )
    }
  },
  {
    name: 'list.order-ties.distinct-ids',
    run: async (kit: TenantKit): Promise<void> => {
      const tag = String(kit.fresh().hostLabel)
      const at = new Date(Date.UTC(2031, 0, 1))
      const ids = [`${tag}-\u00e9`, `${tag}-e\u0301`]
      for (const [n, id] of ids.entries()) {
        await kit.store({ id, hostLabel: `${tag}-${n}`, createdAt: at })
      }
      const seen = (await kit.pages(tag, 1)).flat().map((row) => row.id)
      expectThat(
        allOf(
          seen.length === 2,
          ids.every((id) => seen.includes(id))
        ),
        'two distinct ids that look alike must each come back exactly once, never merged as a tie'
      )
    }
  },
  {
    name: 'list.paging',
    run: async (kit: TenantKit): Promise<void> => {
      const { tag, rows } = await storeGroup(kit, 5)
      const pages = await kit.pages(tag, 2)
      expectThat(
        pages.map((page) => page.length).join() === '2,2,1',
        'five rows paged two at a time must come as pages of 2, 2 and 1 rows'
      )
      const seen = pages.flat().map((row) => row.id)
      expectThat(
        rows.every((id) => seen.includes(id)),
        'paging must return every row once'
      )
    }
  },
  {
    name: 'list.malformed-cursor',
    run: async (kit: TenantKit): Promise<void> => {
      const { tag, rows } = await storeGroup(kit, 2, (n) => (n === 0 ? suspendedNow() : {}))
      const page = await kit.lister()({
        limit: 10,
        search: tag,
        status: 'active',
        cursor: '!not-a-cursor!'
      })
      expectThat(
        page.items.map((row) => row.id).join() === String(rows[1]),
        'a malformed cursor must restart from the first page, with the filters still applied'
      )
    }
  },
  {
    name: 'list.last-page-has-no-cursor',
    run: async (kit: TenantKit): Promise<void> => {
      const { tag } = await storeGroup(kit, 2)
      const page = await kit.lister()({ limit: 2, search: tag })
      expectThat(
        allOf(page.items.length === 2, page.nextCursor === null),
        'a page that holds the last row must have no cursor'
      )
    }
  },
  {
    name: 'list.no-match',
    run: async (kit: TenantKit): Promise<void> => {
      const { tag } = await storeGroup(kit, 2)
      const none = await kit.lister()({ limit: 5, search: `${tag}-no-such` })
      expectThat(
        allOf(none.items.length === 0, none.nextCursor === null),
        'a search that matches nothing must return no rows and no cursor'
      )
      const other = await kit.lister()({ limit: 5, search: tag, status: 'pending_deletion' })
      expectThat(
        allOf(other.items.length === 0, other.nextCursor === null),
        'a status that no row of the search holds must return no rows and no cursor'
      )
    }
  },
  {
    name: 'list.cursor-keeps-filters',
    run: async (kit: TenantKit): Promise<void> => {
      const { tag, rows } = await storeGroup(kit, 4, (n) => (n % 2 === 0 ? suspendedNow() : {}))
      const first = await kit.lister()({ limit: 1, search: tag })
      expectThat(first.nextCursor !== null, 'the arrangement must leave a second page')
      const rest = await kit.lister()({
        limit: 10,
        search: tag,
        status: 'active',
        cursor: String(first.nextCursor)
      })
      expectThat(
        rest.items.map((row) => row.id).join() === String(rows[1]),
        'a cursor taken without a status filter must not widen a list that asks for one'
      )
    }
  },
  {
    name: 'list.filter.status',
    run: async (kit: TenantKit): Promise<void> => {
      const { tag, rows } = await storeGroup(kit, 3, (n) => (n === 1 ? suspendedNow() : {}))
      const suspended = await kit.collect(tag, 'suspended')
      expectThat(
        suspended.map((r) => r.id).join() === rows[1],
        'the status filter must keep only that status'
      )
      expectThat(
        (await kit.collect(tag, 'active')).length === 2,
        'the status filter must drop the other statuses'
      )
    }
  },
  {
    name: 'list.filter.status-pages',
    run: async (kit: TenantKit): Promise<void> => {
      const { tag, rows } = await storeGroup(kit, 6, (n) => (n % 2 === 0 ? suspendedNow() : {}))
      // Three pages of one row for each status, so a filter lost on a later page, or kept for one status
      // only, changes the rows the walk returns.
      const expected = {
        active: [rows[5], rows[3], rows[1]],
        suspended: [rows[4], rows[2], rows[0]]
      } as const
      for (const status of ['active', 'suspended'] as const) {
        const pages = await kit.pages(tag, 1, status)
        expectThat(
          pages
            .flat()
            .map((row) => row.id)
            .join() === expected[status].join(),
          'the status filter must apply to every page, not only the first'
        )
        expectThat(
          pages.every((page) => page.length === 1),
          'every page must hold `limit` rows of the filter, never fewer'
        )
      }
    }
  },
  {
    name: 'count.by-status',
    run: async (kit: TenantKit): Promise<void> => {
      const count = kit.counter()
      const before = await count()
      expectThat(
        [before.active, before.suspended, before.pending_deletion].every(
          (n) => typeof n === 'number'
        ),
        'countByStatus must carry a number for every status'
      )
      const row = await kit.store()
      const suspended = await kit.change(row, { status: 'suspended', suspendedAt: new Date() })
      const mid = await count()
      expectThat(
        allOf(mid.active === before.active, mid.suspended === before.suspended + 1),
        'a suspended tenant must be counted once, as suspended'
      )
      await kit.change(suspended, {
        status: 'pending_deletion',
        deletionScheduledFor: new Date(Date.UTC(2032, 0, 1))
      })
      const after = await count()
      expectThat(
        allOf(
          after.suspended === mid.suspended - 1,
          after.pending_deletion === mid.pending_deletion + 1,
          after.active === mid.active
        ),
        'a tenant scheduled for deletion must leave its previous status and be counted as pending_deletion'
      )
    }
  },
  {
    name: 'count.by-status.stored',
    run: async (kit: TenantKit): Promise<void> => {
      const count = kit.counter()
      const before = await count()
      await kit.store({
        status: 'pending_deletion',
        suspendedAt: new Date(Date.UTC(2031, 0, 1)),
        deletionScheduledFor: new Date(Date.UTC(2032, 0, 1))
      })
      const after = await count()
      expectThat(
        allOf(
          after.pending_deletion === before.pending_deletion + 1,
          after.active === before.active,
          after.suspended === before.suspended
        ),
        'a tenant stored as pending_deletion must be counted once, as pending_deletion'
      )
    }
  }
]
