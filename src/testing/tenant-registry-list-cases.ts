/**
 * @fileoverview The optional reads of the tenant registry port: the keyset list and the status counts.
 *
 * @layer Testing
 */

import {
  allOf,
  expectThat,
  must,
  type TenantKit,
  type TenantKitCase
} from './tenant-registry-case-kit'

/** Stores `count` tenants whose label and name both start with one fresh prefix, created a second apart. */
async function storeGroup(kit: TenantKit, count: number): Promise<{ tag: string; rows: string[] }> {
  const tag = `g${kit.fresh().id.slice(-9)}`
  const rows: string[] = []
  for (let n = 0; n < count; n += 1) {
    const row = await kit.store({ hostLabel: `${tag}-${n}`, displayName: `${tag} ${n}` })
    rows.push(row.id)
  }
  return { tag, rows }
}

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
      const tag = `t${kit.fresh().id.slice(-9)}`
      const at = new Date(Date.UTC(2031, 0, 1))
      const low = await kit.store({ id: `${tag}-a`, hostLabel: `${tag}-a`, createdAt: at })
      const high = await kit.store({ id: `${tag}-b`, hostLabel: `${tag}-b`, createdAt: at })
      const ids = (await kit.collect(tag)).map((row) => row.id)
      expectThat(
        ids.join() === [high.id, low.id].join(),
        'rows created at one instant must be ordered by id, largest first'
      )
    }
  },
  {
    name: 'list.paging',
    run: async (kit: TenantKit): Promise<void> => {
      const { tag, rows } = await storeGroup(kit, 5)
      const list = kit.lister()
      const seen: string[] = []
      let cursor: string | undefined
      for (let pages = 0; pages < 10; pages += 1) {
        const page = await list({
          limit: 2,
          search: tag,
          ...(cursor === undefined ? {} : { cursor })
        })
        expectThat(page.items.length <= 2, 'a page must not exceed the limit')
        seen.push(...page.items.map((row) => row.id))
        if (page.nextCursor === null) break
        cursor = page.nextCursor
      }
      expectThat(
        allOf(
          seen.length === 5,
          new Set(seen).size === 5,
          rows.every((id) => seen.includes(id))
        ),
        'paging must return every row once'
      )
    }
  },
  {
    name: 'list.malformed-cursor',
    run: async (kit: TenantKit): Promise<void> => {
      const { tag, rows } = await storeGroup(kit, 2)
      const outside = await kit.registry.findById(String(rows[0]))
      await kit.change(must(outside), { status: 'suspended', suspendedAt: new Date() })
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
    name: 'list.filter.status',
    run: async (kit: TenantKit): Promise<void> => {
      const { tag, rows } = await storeGroup(kit, 3)
      const target = await kit.registry.findById(String(rows[1]))
      expectThat(target !== null, 'the stored tenant must be found')
      await kit.change(target, { status: 'suspended', suspendedAt: new Date() })
      const suspended = await kit.collect(tag, 'suspended')
      expectThat(
        allOf(suspended.length === 1, suspended.map((r) => r.id).join() === rows[1]),
        'the status filter must keep only that status'
      )
      expectThat(
        (await kit.collect(tag, 'active')).length === 2,
        'the status filter must drop the other statuses'
      )
    }
  },
  {
    name: 'list.filter.search',
    run: async (kit: TenantKit): Promise<void> => {
      const { tag } = await storeGroup(kit, 2)
      const byLabel = await kit.collect(tag.toUpperCase())
      expectThat(
        byLabel.length === 2,
        'search must match a prefix of the label or the name, ignoring case'
      )
      expectThat(
        (await kit.collect(tag.slice(1))).length === 0,
        'search must be a prefix, not a substring'
      )
    }
  },
  {
    name: 'list.filter.search-display-name',
    run: async (kit: TenantKit): Promise<void> => {
      const tag = `n${kit.fresh().id.slice(-9)}`
      const row = await kit.store({ hostLabel: null, displayName: `${tag} Name` })
      const found = await kit.collect(tag)
      expectThat(
        allOf(found.length === 1, found.map((r) => r.id).join() === row.id),
        'search must match a tenant with no label by its name'
      )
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
      await kit.change(row, { status: 'suspended', suspendedAt: new Date() })
      const after = await count()
      expectThat(
        allOf(after.active === before.active, after.suspended === before.suspended + 1),
        'a suspended tenant must be counted once, as suspended'
      )
    }
  }
]
