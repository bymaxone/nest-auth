/**
 * @fileoverview The `list` rules that need no search: a list without a search, with and without a status,
 * paged one row at a time, and a cursor that keeps its place while a newer tenant is created. They arrange
 * rows newer than every row a database can hold, so they run on a database that already holds rows.
 *
 * @layer Testing
 */

import { expectThat, type TenantKit, type TenantKitCase } from './tenant-registry-case-kit'
import { suspendedNow, storeGroup } from './tenant-registry-list-helpers'
import { storeNewest } from './tenant-registry-state-helpers'

/** The ids of the rows a list returns, in order. */
const idsOf = (rows: readonly { id: string }[]): string => rows.map((row) => row.id).join()

/** The cases of a list without a search, and of a cursor that must keep its place. */
export const noSearchCases: readonly TenantKitCase[] = [
  {
    name: 'list.no-search',
    run: async (kit: TenantKit): Promise<void> => {
      const rows = await storeNewest(kit, 3)
      const page = await kit.lister()({ limit: 3 })
      expectThat(
        idsOf(page.items) === idsOf([...rows].reverse()),
        'a list without a search must return the newest rows first'
      )
    }
  },
  {
    name: 'list.no-search.status',
    run: async (kit: TenantKit): Promise<void> => {
      const rows = await storeNewest(kit, 3, (n) => (n === 1 ? suspendedNow() : {}))
      const [oldest, middle, newest] = rows.map((row) => row.id)
      const suspended = await kit.lister()({ limit: 1, status: 'suspended' })
      expectThat(
        idsOf(suspended.items) === String(middle),
        'a list without a search must keep only the rows of the status'
      )
      const active = await kit.lister()({ limit: 2, status: 'active' })
      expectThat(
        idsOf(active.items) === [newest, oldest].join(),
        'a list without a search must drop the rows of the other statuses'
      )
    }
  },
  {
    name: 'list.no-search.status-pages',
    run: async (kit: TenantKit): Promise<void> => {
      const rows = await storeNewest(kit, 4, (n) => (n % 2 === 0 ? suspendedNow() : {}))
      const seen: string[] = []
      let cursor: string | undefined
      for (let page = 0; page < 2; page += 1) {
        const answer = await kit.lister()({
          limit: 1,
          status: 'suspended',
          ...(cursor === undefined ? {} : { cursor })
        })
        seen.push(idsOf(answer.items))
        cursor = answer.nextCursor ?? undefined
      }
      expectThat(
        seen.join() === [rows[2], rows[0]].map((row) => String(row?.id)).join(),
        'following the cursor of a list with a status and no search must keep the status on every page'
      )
    }
  },
  {
    name: 'list.no-search.pages',
    run: async (kit: TenantKit): Promise<void> => {
      const rows = await storeNewest(kit, 3)
      const seen: string[] = []
      let cursor: string | undefined
      for (let page = 0; page < 3; page += 1) {
        const answer = await kit.lister()({ limit: 1, ...(cursor === undefined ? {} : { cursor }) })
        expectThat(answer.items.length === 1, 'a page of one row must hold one row')
        seen.push(String(answer.items[0]?.id))
        cursor = answer.nextCursor ?? undefined
        expectThat(
          page === 2 || cursor !== undefined,
          'a list that holds more rows must give a cursor'
        )
      }
      expectThat(
        seen.join() === idsOf([...rows].reverse()),
        'following the cursor of a list without a search must return each newest row once, in order'
      )
    }
  },
  {
    name: 'list.keyset-while-writing',
    run: async (kit: TenantKit): Promise<void> => {
      const { tag, rows } = await storeGroup(kit, 3)
      const first = await kit.lister()({ limit: 1, search: tag })
      expectThat(first.nextCursor !== null, 'the arrangement must leave a second page')
      await kit.store({ hostLabel: `${tag}-newer` })
      const older = await kit.lister()({ limit: 10, search: tag, cursor: String(first.nextCursor) })
      expectThat(
        idsOf(first.items) + ',' + idsOf(older.items) === [...rows].reverse().join(),
        'a cursor taken before a newer tenant was created must return every older row exactly once'
      )
    }
  }
]
