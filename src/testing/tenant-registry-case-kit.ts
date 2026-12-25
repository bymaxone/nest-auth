/**
 * @fileoverview What every tenant registry conformance case is written with: the skip signal, the
 * assertion, and the kit that arranges fresh tenants through the adapter.
 *
 * @layer Testing
 */

import { randomUUID } from 'node:crypto'

import type {
  AuthTenant,
  ITenantRegistry,
  NewAuthTenant,
  TenantPatch
} from '../server/interfaces/tenant-registry.interface'
import { isTenantConflict, type TenantConflictField } from '../shared/utils/tenant-conflict'
import type { TenantRegistryPortAdapter } from './tenant-registry-conformance.types'

/** The upper bound on the pages one collection follows, so an adapter whose cursor never ends fails instead of hanging. */
const MAX_PAGES = 200

/**
 * Thrown by a case that needs an optional method the adapter does not provide, while `requireAll` is
 * off. `runTenantRegistryPortConformance` reports it as skipped.
 */
export class TenantRegistryCaseSkipped extends Error {
  /** @param method - The optional method the case needs. */
  constructor(method: string) {
    super(`needs the optional \`${method}\``)
    this.name = 'TenantRegistryCaseSkipped'
  }
}

/** Rejects with a message naming the rule when the condition does not hold. */
export function expectThat(condition: boolean, message: string): asserts condition {
  if (!condition) throw new Error(message)
}

/** Every condition holds. A function, so a case reads each one without a branch of its own. */
export function allOf(...conditions: boolean[]): boolean {
  return conditions.every(Boolean)
}

/** The row a lookup returned, or a failure naming the missing row. */
export function must<T>(value: T | null): T {
  expectThat(value !== null, 'a stored tenant was expected, and the lookup returned null')
  return value
}

/** The epoch milliseconds of an instant, or `null` for none. */
export function timeOf(value: Date | null): number | null {
  return value === null ? null : value.getTime()
}

/** What a case arranges with and asserts through. */
export interface TenantKit {
  /** The registry under test. */
  registry: ITenantRegistry
  /** A tenant no other case and no earlier run has used, with the given fields over defaults. Not stored. */
  fresh: (over?: Partial<NewAuthTenant>) => NewAuthTenant
  /** Stores a fresh tenant (through `create`, else `seed`, else the skip) and returns the stored row. */
  store: (over?: Partial<NewAuthTenant>) => Promise<AuthTenant>
  /** The optional `create`, or the skip. */
  creator: () => NonNullable<ITenantRegistry['create']>
  /** The optional `update`, or the skip. */
  updater: () => NonNullable<ITenantRegistry['update']>
  /** The optional `list`, or the skip. */
  lister: () => NonNullable<ITenantRegistry['list']>
  /** The optional `countByStatus`, or the skip. */
  counter: () => NonNullable<ITenantRegistry['countByStatus']>
  /** Writes a patch against the stored version and returns the new row; the case fails on any other answer. */
  change: (row: AuthTenant, patch: TenantPatch) => Promise<AuthTenant>
  /** Every page `list` returns for a search and an optional status, `limit` rows at a time, following the cursor to the end. */
  pages: (search: string, limit: number, status?: AuthTenant['status']) => Promise<AuthTenant[][]>
  /** Every row `list` returns for a search, following the cursor to the end. */
  collect: (search: string, status?: AuthTenant['status']) => Promise<AuthTenant[]>
  /** What a call rejected with, or a failure when it resolved. */
  rejection: (call: Promise<unknown>) => Promise<unknown>
  /** The unique field a call's conflict names, or a failure when it did not reject with one. */
  conflictOf: (call: Promise<unknown>) => Promise<TenantConflictField>
}

/** The optional method the adapter has, or the skip (a failure under `requireAll`). */
function needMethod<T>(requireAll: boolean, method: string, found: T | undefined): T {
  if (found !== undefined) return found
  if (requireAll) throw new Error(`the adapter has no \`${method}\`, and requireAll is set`)
  throw new TenantRegistryCaseSkipped(method)
}

/** A generator of tenants no other case and no earlier run has used. */
function freshTenants(): TenantKit['fresh'] {
  let sequence = 0
  return (over = {}) => {
    sequence += 1
    const token = randomUUID().replaceAll('-', '').slice(0, 12)
    return {
      id: `conformance-${token}`,
      hostLabel: `c${token}`,
      domains: [`${token}.conformance.test`],
      displayName: `Conformance ${token}`,
      status: 'active',
      createdAt: new Date(Date.UTC(2030, 0, 1, 0, 0, sequence)),
      suspendedAt: null,
      deletionScheduledFor: null,
      metadata: {},
      ...over
    }
  }
}

/** What a call rejected with, or a failure when it resolved. */
async function rejectionOf(call: Promise<unknown>): Promise<unknown> {
  try {
    await call
  } catch (error) {
    return error
  }
  throw new Error('the call resolved, and a rejection was required')
}

/** What a followed list asks for: the search, the page size and the status filter. */
interface ListQuery {
  search: string
  limit: number
  status: AuthTenant['status'] | undefined
}

/** Every page a list returns for a query, following the cursor to the end. */
async function pagesFrom(
  list: NonNullable<ITenantRegistry['list']>,
  { search, limit, status }: ListQuery
): Promise<AuthTenant[][]> {
  const pages: AuthTenant[][] = []
  let cursor: string | undefined
  for (const _page of Array.from({ length: MAX_PAGES })) {
    const page = await list({
      limit,
      search,
      ...(status === undefined ? {} : { status }),
      ...(cursor === undefined ? {} : { cursor })
    })
    pages.push(page.items)
    if (page.nextCursor === null) return pages
    cursor = page.nextCursor
  }
  throw new Error(`the cursor did not end within ${MAX_PAGES} pages`)
}

/** Builds the kit of one case over the adapter. */
export function makeTenantKit(adapter: TenantRegistryPortAdapter, requireAll: boolean): TenantKit {
  const { registry } = adapter
  const needs = <T>(method: string, found: T | undefined): T =>
    needMethod(requireAll, method, found)
  const fresh = freshTenants()
  const creator = (): NonNullable<ITenantRegistry['create']> =>
    needs('create', registry.create?.bind(registry))
  const updater = (): NonNullable<ITenantRegistry['update']> =>
    needs('update', registry.update?.bind(registry))
  const lister = (): NonNullable<ITenantRegistry['list']> =>
    needs('list', registry.list?.bind(registry))
  return {
    registry,
    fresh,
    store: async (over): Promise<AuthTenant> => {
      const row = fresh(over)
      const arrange =
        registry.create === undefined && adapter.seed !== undefined
          ? adapter.seed.bind(adapter)
          : creator()
      return await arrange(row)
    },
    creator,
    updater,
    lister,
    counter: () => needs('countByStatus', registry.countByStatus?.bind(registry)),
    change: async (row, patch): Promise<AuthTenant> => {
      const answer = await updater()(row.id, row.version, patch)
      expectThat(
        typeof answer !== 'string',
        `update answered '${String(answer)}' for the stored version`
      )
      return answer
    },
    pages: async (search, limit, status): Promise<AuthTenant[][]> =>
      await pagesFrom(lister(), { search, limit, status }),
    collect: async (search, status): Promise<AuthTenant[]> =>
      (await pagesFrom(lister(), { search, limit: 100, status })).flat(),
    rejection: rejectionOf,
    conflictOf: async (call): Promise<TenantConflictField> => {
      const error = await rejectionOf(call)
      expectThat(
        isTenantConflict(error),
        'a unique collision must reject with tenantConflict(field)'
      )
      return error.field
    }
  }
}

/** A case of the kit: the name a report shows and the run that arranges, acts and asserts. */
export type TenantKitCase = { name: string; run: (kit: TenantKit) => Promise<void> }
