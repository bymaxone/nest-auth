/**
 * @fileoverview Wrong registries for the list, search and limit rules of the tenant registry kit: filters
 * that do not hold on every page, a search that matches wrongly, an order that loses or merges rows,
 * a cursor that keeps the filters of its first call, counts that miss a status, and fields cut short.
 *
 * @layer Testing
 */

import type { AuthTenant, NewAuthTenant } from '../../server/interfaces/tenant-registry.interface'
import {
  allRows,
  lower,
  prefixMatch,
  repaged,
  sound,
  type FullRegistry,
  type WrongStore
} from './tenant-wrong-store-tools'

/** A correct store whose list matches by the given rule. */
const matching = (matches: (row: AuthTenant, search: string) => boolean): FullRegistry => ({
  ...sound(),
  ...(() => {
    const base = sound()
    return { ...base, list: repaged(base, { matches }) }
  })()
})

/** Whether a cursor is one the correct store issued. */
const isCursor = (cursor: string): boolean => {
  try {
    return Array.isArray(JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')))
  } catch {
    return false
  }
}

/** A store that holds what `cut` makes of an input, and answers what it holds. */
function cutting(cut: (input: NewAuthTenant) => NewAuthTenant): FullRegistry {
  const base = sound()
  return { ...base, create: async (input) => await base.create(cut(input)) }
}

/** A store whose list runs over the rows of a correct one, ordered and cut by its own rule. */
function ordering(order: (a: AuthTenant, b: AuthTenant) => number): FullRegistry {
  const base = sound()
  return {
    ...base,
    list: async (params) => {
      const rows = (await allRows(base, params.status))
        .filter((row) => params.search === undefined || prefixMatch(row, params.search))
        .sort(order)
      const seen = seenAt(params.cursor)
      const index = seen === null ? 0 : rows.findIndex((row) => order(row, rowOf(seen)) > 0)
      const items = index < 0 ? [] : rows.slice(index, index + params.limit)
      const last = items.at(-1)
      const more = index >= 0 && index + params.limit < rows.length
      return {
        items,
        nextCursor:
          more && last !== undefined
            ? JSON.stringify([last.createdAt.toISOString(), last.id])
            : null
      }
    }
  }
}

const seenAt = (cursor: string | undefined): string[] | null => {
  try {
    return cursor === undefined ? null : (JSON.parse(cursor) as string[])
  } catch {
    return null
  }
}

const rowOf = (seen: string[]): AuthTenant =>
  ({ createdAt: new Date(String(seen[0])), id: String(seen[1]) }) as AuthTenant

const byInstant = (a: AuthTenant, b: AuthTenant): number =>
  b.createdAt.getTime() - a.createdAt.getTime()

const inLike = (search: string): RegExp =>
  new RegExp(`^${search.replaceAll('%', '.*').replaceAll('_', '.')}`, 'i')

const cutSearch =
  (length: number) =>
  (row: AuthTenant, search: string): boolean =>
    prefixMatch(row, search.slice(0, length))

const truncated =
  (length: number): ((text: string) => string) =>
  (text) =>
    text.slice(0, length)

/** The wrong stores of the list, search and limit rules. */
export const wrongLists: readonly WrongStore[] = [
  {
    name: 'a count that never counts pending_deletion',
    make: () => {
      const base = sound()
      return {
        ...base,
        countByStatus: async () => ({ ...(await base.countByStatus()), pending_deletion: 0 })
      }
    },
    cases: ['count.by-status', 'count.by-status.stored'],
    message: /pending_deletion/
  },
  {
    name: 'a search that falls back to the name only when there is no label',
    make: () =>
      matching((row, search) => lower(row.hostLabel ?? row.displayName).startsWith(lower(search))),
    cases: ['list.filter.search-display-name'],
    message: /by its name/
  },
  {
    name: 'a search that is case-sensitive on the name',
    make: () =>
      matching(
        (row, search) =>
          lower(row.hostLabel ?? '').startsWith(lower(search)) || row.displayName.startsWith(search)
      ),
    cases: ['list.filter.search-display-name-case'],
    message: /upper case|lower case/
  },
  {
    name: 'a search that takes % and _ as wildcards',
    make: () =>
      matching(
        (row, search) =>
          inLike(search).test(row.displayName) || inLike(search).test(row.hostLabel ?? '')
      ),
    cases: ['list.filter.search-literal'],
    message: /ending in/
  },
  {
    name: 'a search that fails on a trailing backslash',
    make: () => matching((row, search) => !search.endsWith('\\') && prefixMatch(row, search)),
    cases: ['list.filter.search-literal'],
    message: /ending in "\\\\"/
  },
  {
    name: 'a search that is dropped after the first page',
    make: () => {
      const base = sound()
      return {
        ...base,
        list: async (params) =>
          params.cursor === undefined
            ? await base.list(params)
            : await base.list({
                limit: params.limit,
                cursor: params.cursor,
                ...(params.status === undefined ? {} : { status: params.status })
              })
      }
    },
    cases: ['list.filter.search-pages'],
    message: /every page/
  },
  {
    name: 'a search applied to a page after it is cut',
    make: () => {
      const base = sound()
      return {
        ...base,
        list: async (params) => {
          const { search, ...rest } = params
          const page = await base.list(rest)
          return {
            ...page,
            items: page.items.filter((row) => search === undefined || prefixMatch(row, search))
          }
        }
      }
    },
    cases: ['list.filter.search-pages'],
    message: /every page|filter/
  },
  {
    name: 'a search cut to 62 characters',
    make: () => matching(cutSearch(62)),
    cases: ['limits.search-longest'],
    message: /63 characters/
  },
  {
    name: 'a cursor that keeps the filters of its first call',
    make: () => {
      const base = sound()
      return { ...base, list: repaged(base, { matches: prefixMatch, cursorKeepsFilters: true }) }
    },
    cases: ['list.cursor-keeps-filters'],
    message: /must not widen/
  },
  {
    name: 'a search with no match that still answers a cursor',
    make: () => {
      const base = sound()
      return {
        ...base,
        list: async (params) => {
          if (params.cursor === 'AA') return { items: [], nextCursor: null }
          const page = await base.list(params)
          return page.items.length === 0 ? { ...page, nextCursor: 'AA' } : page
        }
      }
    },
    cases: ['list.no-match'],
    message: /no rows and no cursor/
  },
  {
    name: 'a list ordered by the instant alone, so a tie loses a row',
    make: () => ordering(byInstant),
    cases: ['list.order-ties'],
    message: /ordered by id|across pages/
  },
  {
    name: 'a list that ties distinct ids that collate alike',
    make: () => ordering((a, b) => byInstant(a, b) || b.id.localeCompare(a.id)),
    cases: ['list.order-ties.distinct-ids'],
    message: /exactly once/
  },
  ...[
    ['id', 64, (i: NewAuthTenant, f: (t: string) => string) => ({ ...i, id: f(i.id) })],
    [
      'hostLabel',
      62,
      (i: NewAuthTenant, f: (t: string) => string) => ({
        ...i,
        hostLabel: i.hostLabel === null ? null : f(i.hostLabel)
      })
    ],
    [
      'displayName',
      100,
      (i: NewAuthTenant, f: (t: string) => string) => ({ ...i, displayName: f(i.displayName) })
    ],
    ['domains', 8, (i: NewAuthTenant) => ({ ...i, domains: i.domains.slice(0, 8) })],
    [
      'metadata',
      255,
      (i: NewAuthTenant, f: (t: string) => string) => ({
        ...i,
        metadata: Object.fromEntries(Object.entries(i.metadata).map(([k, v]) => [k, f(v)]))
      })
    ]
  ].map(([field, length, apply]): WrongStore => ({
    name: `a store that cuts ${String(field)} to ${String(length)}`,
    make: () =>
      cutting((input) =>
        (apply as (i: NewAuthTenant, f: (t: string) => string) => NewAuthTenant)(
          input,
          truncated(Number(length))
        )
      ),
    cases: ['limits.hold-largest-values'],
    message: new RegExp(`differs in ${String(field)}`)
  }))
]
