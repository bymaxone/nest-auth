/**
 * @fileoverview An in-memory implementation of the tenant registry port, for tests and as a reference
 * for what a host's transactional registry must answer.
 *
 * NOT FOR PRODUCTION: it keeps everything in process memory, loses it on restart and is not shared
 * between processes. Every call runs to completion without awaiting anything, so each is atomic with
 * respect to the others, the property a host gets from unique constraints and a transaction.
 *
 * @layer Testing
 */

import type {
  AuthTenant,
  ITenantRegistry,
  ListTenantsParams,
  NewAuthTenant,
  TenantPage,
  TenantPatch,
  TenantUpdateFailure
} from '../server/interfaces/tenant-registry.interface'
import { TENANT_STATUSES, type TenantStatus } from '../shared/constants/tenant-statuses'
import { tenantConflict } from '../shared/utils/tenant-conflict'
import type { TenantRegistryPortAdapter } from './tenant-registry-conformance.types'

/** The registry and the handles a test uses around it. */
export interface InMemoryTenantRegistry {
  /** The registry port, with every optional method present. */
  registry: Required<ITenantRegistry>
  /** Forgets every tenant. */
  reset: () => Promise<void>
  /** The adapter the conformance kit takes, over this registry. */
  adapter: TenantRegistryPortAdapter
}

/** A row the registry holds is never handed out: a caller changes the copy. */
const copy = (row: AuthTenant): AuthTenant => ({
  ...row,
  domains: [...row.domains],
  createdAt: new Date(row.createdAt.getTime()),
  suspendedAt: row.suspendedAt === null ? null : new Date(row.suspendedAt.getTime()),
  deletionScheduledFor:
    row.deletionScheduledFor === null ? null : new Date(row.deletionScheduledFor.getTime()),
  metadata: { ...row.metadata }
})

const fold = (value: string): string => value.toLowerCase()

/** Orders two ids by their UTF-16 code units: exact and total, so two distinct ids never tie. */
const compareIds = (a: string, b: string): number => ([a, b].sort()[0] === a ? -1 : 1)

/** Newest first, ties broken by the larger id first. */
const newestFirst = (a: AuthTenant, b: AuthTenant): number =>
  b.createdAt.getTime() - a.createdAt.getTime() || compareIds(b.id, a.id)

const encodeCursor = (row: AuthTenant): string =>
  Buffer.from(JSON.stringify([row.createdAt.getTime(), row.id])).toString('base64url')

/** The position a cursor names, or `null` for a malformed one. */
function decodeCursor(cursor: string): { at: number; id: string } | null {
  try {
    const parsed: unknown = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'))
    if (!Array.isArray(parsed) || parsed.length !== 2) return null
    const [at, id] = parsed as unknown[]
    return typeof at === 'number' && typeof id === 'string' ? { at, id } : null
  } catch {
    return null
  }
}

/** Whether a row sorts after the position, in the list order. */
const isAfter = (row: AuthTenant, at: { at: number; id: string }): boolean =>
  row.createdAt.getTime() < at.at || (row.createdAt.getTime() === at.at && row.id < at.id)

/** Whether a row passes the filters of a list. */
function matches(row: AuthTenant, params: ListTenantsParams): boolean {
  if (params.status !== undefined && row.status !== params.status) return false
  if (params.search === undefined) return true
  const prefix = fold(params.search)
  return (
    (row.hostLabel !== null && fold(row.hostLabel).startsWith(prefix)) ||
    fold(row.displayName).startsWith(prefix)
  )
}

type Rows = Map<string, AuthTenant>

/** The unique-value checks over the rows held. */
function uniqueness(rows: Rows): {
  assertFree: (id: string | null, label: string | null, domains: readonly string[]) => void
} {
  /** The id of another tenant that holds this label, or domain, case-insensitively. */
  const holderOf = (
    kind: 'hostLabel' | 'domain',
    value: string,
    except: string | null
  ): string | undefined => {
    const wanted = fold(value)
    for (const row of rows.values()) {
      if (row.id === except) continue
      if (
        kind === 'hostLabel'
          ? row.hostLabel !== null && fold(row.hostLabel) === wanted
          : row.domains.some((d) => fold(d) === wanted)
      )
        return row.id
    }
    return undefined
  }
  return {
    /** Throws the conflict for the first unique value another tenant holds. */
    assertFree: (id: string | null, label: string | null, domains: readonly string[]): void => {
      if (label !== null && holderOf('hostLabel', label, id) !== undefined)
        throw tenantConflict('hostLabel')
      if (domains.some((domain) => holderOf('domain', domain, id) !== undefined))
        throw tenantConflict('domain')
    }
  }
}

/** The lookups over the rows held. */
function lookups(
  rows: Rows
): Pick<ITenantRegistry, 'findById' | 'findByHostLabel' | 'findByDomain'> {
  const find = (match: (row: AuthTenant) => boolean): AuthTenant | null => {
    for (const row of rows.values()) if (match(row)) return copy(row)
    return null
  }
  return {
    findById: async (id: string): Promise<AuthTenant | null> => {
      const row = rows.get(id)
      return row === undefined ? null : copy(row)
    },
    findByHostLabel: async (label) =>
      find((row) => row.hostLabel !== null && fold(row.hostLabel) === fold(label)),
    findByDomain: async (domain) => find((row) => row.domains.some((d) => fold(d) === fold(domain)))
  }
}

/** The patch laid over a row, with the version bumped. */
const patched = (current: AuthTenant, patch: TenantPatch): AuthTenant =>
  copy({
    ...current,
    ...(patch.displayName === undefined ? {} : { displayName: patch.displayName }),
    ...(patch.hostLabel === undefined ? {} : { hostLabel: patch.hostLabel }),
    ...(patch.domains === undefined ? {} : { domains: patch.domains }),
    ...(patch.metadata === undefined ? {} : { metadata: patch.metadata }),
    ...(patch.status === undefined ? {} : { status: patch.status }),
    ...(patch.suspendedAt === undefined ? {} : { suspendedAt: patch.suspendedAt }),
    ...(patch.deletionScheduledFor === undefined
      ? {}
      : { deletionScheduledFor: patch.deletionScheduledFor }),
    version: current.version + 1
  })

/** The writes over the rows held. */
function writes(rows: Rows): Required<Pick<ITenantRegistry, 'create' | 'update'>> {
  const { assertFree } = uniqueness(rows)
  return {
    create: async (input: NewAuthTenant): Promise<AuthTenant> => {
      if (rows.has(input.id)) throw tenantConflict('id')
      assertFree(null, input.hostLabel, input.domains)
      const row = copy({ ...input, version: 1 })
      rows.set(row.id, row)
      return copy(row)
    },
    update: async (
      id: string,
      expectedVersion: number,
      patch: TenantPatch
    ): Promise<AuthTenant | TenantUpdateFailure> => {
      const current = rows.get(id)
      if (current === undefined) return 'not_found'
      if (current.version !== expectedVersion) return 'stale'
      const next = patched(current, patch)
      assertFree(id, next.hostLabel, next.domains)
      rows.set(id, next)
      return copy(next)
    }
  }
}

/** The list and the status counts over the rows held. */
function reads(rows: Rows): Required<Pick<ITenantRegistry, 'list' | 'countByStatus'>> {
  return {
    list: async (params: ListTenantsParams): Promise<TenantPage> => {
      // A malformed cursor restarts from the first page; the filters still apply, so it never widens the scope.
      const position = params.cursor === undefined ? null : decodeCursor(params.cursor)
      const after = [...rows.values()]
        .filter((row) => matches(row, params))
        .sort(newestFirst)
        .filter((row) => position === null || isAfter(row, position))
      const items = after.slice(0, params.limit).map(copy)
      const last = items.at(-1)
      return {
        items,
        nextCursor: after.length > items.length && last !== undefined ? encodeCursor(last) : null
      }
    },
    countByStatus: async (): Promise<Record<TenantStatus, number>> => {
      const counts = Object.fromEntries(TENANT_STATUSES.map((s) => [s, 0])) as Record<
        TenantStatus,
        number
      >
      for (const row of rows.values()) counts[row.status] += 1
      return counts
    }
  }
}

/**
 * Creates an empty in-memory tenant registry.
 *
 * @returns The registry, its reset, and the adapter for `runTenantRegistryPortConformance`.
 * @example
 * const { registry } = createInMemoryTenantRegistry()
 * await registry.create({ id: 'acme', hostLabel: 'acme', ... })
 */
export function createInMemoryTenantRegistry(): InMemoryTenantRegistry {
  const rows: Rows = new Map()
  const registry: Required<ITenantRegistry> = { ...lookups(rows), ...writes(rows), ...reads(rows) }
  const reset = async (): Promise<void> => {
    rows.clear()
  }
  return { registry, reset, adapter: { registry, reset } }
}
