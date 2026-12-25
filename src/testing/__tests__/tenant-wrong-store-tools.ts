/**
 * @fileoverview The tools the wrong-store specs of the tenant registry kit build their registries with:
 * a correct store to start from, a run of the kit over a registry, and a list that re-pages the rows of
 * a correct store by a rule of its own.
 *
 * @layer Testing
 */

import type {
  AuthTenant,
  ITenantRegistry,
  ListTenantsParams,
  NewAuthTenant,
  TenantPage
} from '../../server/interfaces/tenant-registry.interface'
import { createInMemoryTenantRegistry } from '../in-memory-tenant-registry'
import { runTenantRegistryPortConformance } from '../tenant-registry-conformance'

/** A registry with every optional method, as the specs build their wrong stores on. */
export type FullRegistry = Required<ITenantRegistry>

/** The registry of a correct in-memory store, to override one method of. */
export const sound = (): FullRegistry => createInMemoryTenantRegistry().registry

/** The failures a run of the kit reports for a registry, by case name. */
export async function failuresOf(registry: ITenantRegistry): Promise<Record<string, string>> {
  const report = await runTenantRegistryPortConformance({ registry }, { requireAll: true })
  return Object.fromEntries(
    report.results.filter((r) => r.status === 'failed').map((r) => [r.name, r.error ?? ''])
  )
}

/** A wrong store: what is broken, the registry that breaks it, and the cases that must fail for it. */
export interface WrongStore {
  readonly name: string
  readonly make: () => FullRegistry
  /** At least one of these cases must fail, with a message that matches `message`. */
  readonly cases: readonly string[]
  readonly message: RegExp
}

/** Every row a correct registry holds, newest first. */
export async function allRows(
  base: FullRegistry,
  status?: AuthTenant['status']
): Promise<AuthTenant[]> {
  const rows: AuthTenant[] = []
  let cursor: string | undefined
  do {
    const page = await base.list({
      limit: 100,
      ...(status === undefined ? {} : { status }),
      ...(cursor === undefined ? {} : { cursor })
    })
    rows.push(...page.items)
    cursor = page.nextCursor ?? undefined
  } while (cursor !== undefined)
  return rows
}

/** How a re-paged list differs from a correct one. */
export interface Paging {
  /** Whether a row answers the search. */
  readonly matches: (row: AuthTenant, search: string) => boolean
  /** Whether the cursor keeps the filters of the call that issued it. */
  readonly cursorKeepsFilters?: boolean
}

/** The cursor of a re-paged list: where it stopped, and the filters it was issued for. */
interface Position {
  offset: number
  search: string | undefined
  status: AuthTenant['status'] | undefined
}

const encode = (position: Position): string => JSON.stringify(position)

/** The position a cursor names, or the start of a list. */
function decode(params: ListTenantsParams): Position {
  const start = { offset: 0, search: params.search, status: params.status }
  if (params.cursor === undefined) return start
  try {
    return JSON.parse(params.cursor) as Position
  } catch {
    return start
  }
}

/** A list that takes the rows of a correct registry and pages them by the given rule. */
export function repaged(base: FullRegistry, paging: Paging): FullRegistry['list'] {
  return async (params): Promise<TenantPage> => {
    const start = decode(params)
    const filters = paging.cursorKeepsFilters === true ? start : { ...start, ...asked(params) }
    const rows = (await allRows(base, filters.status)).filter(
      (row) => filters.search === undefined || paging.matches(row, filters.search)
    )
    const items = rows.slice(start.offset, start.offset + params.limit)
    const next = start.offset + params.limit
    return {
      items,
      nextCursor: next < rows.length ? encode({ ...filters, offset: next }) : null
    }
  }
}

/** The filters a call asks for, whatever its cursor says. */
const asked = (params: ListTenantsParams): Pick<Position, 'search' | 'status'> => ({
  search: params.search,
  status: params.status
})

/** The text a search is compared with, in lower case. */
export const lower = (value: string): string => value.toLowerCase()

/** A correct prefix match on the label or the name. */
export const prefixMatch = (row: AuthTenant, search: string): boolean =>
  [row.hostLabel, row.displayName].some(
    (text) => text !== null && lower(text).startsWith(lower(search))
  )

/** A tenant input whose fields a wrong store changes before it writes them. */
export type Mutate = (input: NewAuthTenant) => NewAuthTenant
