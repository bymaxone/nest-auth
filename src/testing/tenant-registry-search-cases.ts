/**
 * @fileoverview The search filter of the tenant registry port's list: a case-insensitive prefix of the
 * label or of the display name, on every page, with the characters a database treats as wildcards taken
 * literally.
 *
 * @layer Testing
 */

import { allOf, expectThat, type TenantKit, type TenantKitCase } from './tenant-registry-case-kit'
import { storeGroup } from './tenant-registry-list-helpers'
import { shouted } from './tenant-registry-write-helpers'

/** The ids a search finds, in the order the list returns them. */
async function found(kit: TenantKit, search: string): Promise<string> {
  return (await kit.collect(search)).map((row) => row.id).join()
}

/** The cases of the search filter. */
export const searchCases: readonly TenantKitCase[] = [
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
      const tag = String(kit.fresh().hostLabel)
      const row = await kit.store({ hostLabel: null, displayName: `${tag} Name` })
      expectThat(
        (await found(kit, tag)) === row.id,
        'search must match a tenant with no label by its name'
      )
      const labelled = String(kit.fresh().hostLabel)
      const named = await kit.store({ displayName: `${labelled} Name` })
      expectThat(
        allOf(named.hostLabel !== null, (await found(kit, labelled)) === named.id),
        'search must match a tenant that has a label by its name when the label does not match'
      )
    }
  },
  {
    name: 'list.filter.search-display-name-case',
    run: async (kit: TenantKit): Promise<void> => {
      const upper = String(kit.fresh().hostLabel)
      const loud = await kit.store({ displayName: `${shouted(upper)} Name` })
      expectThat(
        (await found(kit, upper)) === loud.id,
        'a lower-case search must match a name written in upper case'
      )
      const lower = String(kit.fresh().hostLabel)
      const quiet = await kit.store({ displayName: `${lower} name` })
      expectThat(
        (await found(kit, shouted(lower))) === quiet.id,
        'an upper-case search must match a name written in lower case'
      )
    }
  },
  {
    name: 'list.filter.search-pages',
    run: async (kit: TenantKit): Promise<void> => {
      const tag = String(kit.fresh().hostLabel)
      const matching: string[] = []
      for (let n = 0; n < 3; n += 1) {
        matching.push((await kit.store({ hostLabel: `${tag}-${n}` })).id)
        await kit.store()
      }
      const pages = await kit.pages(tag, 1)
      expectThat(
        pages
          .flat()
          .map((row) => row.id)
          .join() === [...matching].reverse().join(),
        'the search filter must apply to every page, not only the first'
      )
      expectThat(
        pages.every((page) => page.length === 1),
        'every page of a search must hold `limit` matching rows, never fewer'
      )
    }
  },
  {
    name: 'list.filter.search-literal',
    run: async (kit: TenantKit): Promise<void> => {
      const tag = String(kit.fresh().hostLabel)
      const stored = new Map<string, string>()
      for (const mark of ['%', '_', '\\', 'a']) {
        stored.set(mark, (await kit.store({ displayName: `${tag}${mark}x` })).id)
      }
      for (const [mark, id] of stored) {
        expectThat(
          (await found(kit, `${tag}${mark}`)) === id,
          `a search ending in ${JSON.stringify(mark)} must match only a name that has it there`
        )
      }
    }
  }
]
