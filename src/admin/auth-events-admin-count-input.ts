/**
 * @fileoverview Validation of what a count of the authentication event log takes, before any port is called.
 *
 * @layer Admin
 */

import type { AuthEventType } from '@bymax-one/nest-auth'

import { invalid } from './account-admin-input'
import { entries } from './audit-export-input'
import { readTenantIds, readTypes, readWindow } from './auth-events-admin-input'

/** The most addresses one count of addresses shows. */
export const MAX_TOP_N = 50

/** How many addresses a count shows when `topN` is absent. */
export const DEFAULT_TOP_N = 10

/** The types a count of addresses reads when the caller names none: the ones that say an address misbehaved. */
const ADDRESS_TYPES: readonly AuthEventType[] = ['login_failed', 'lockout']

/** The keys every count accepts. Any other key is refused, so a misspelled filter never widens a count. */
const SHARED_KEYS: readonly string[] = ['from', 'to', 'types']

/** Which count a query is for. */
export interface CountKind {
  /** The count spans tenants: it takes `tenantIds` and refuses `tenantId`. */
  across: boolean
  /** The count is of addresses: it takes `topN` and defaults the types. */
  byIp: boolean
}

/** What the count side of the `events` options bounds. */
export interface CountBounds {
  maxWindowMs: number
  /** The types the host records. */
  types: readonly AuthEventType[]
}

/** A count that passed validation. */
export interface CountQuery {
  /** The window as the store receives it. */
  from: string
  to: string
  /** The types the store is asked for, or `undefined` for every type. Empty when no default type is recorded. */
  types: AuthEventType[] | undefined
  /** The window, as instants. */
  fromMs: number
  toMs: number
  /** The tenant the caller named, for the service to check against the actor; `undefined` when it is not a string. */
  tenantId: string | undefined
  /** The tenants a count across tenants named; `undefined` when it named none. */
  tenantIds: string[] | undefined
  /** How many addresses to show; `DEFAULT_TOP_N` when absent. */
  topN: number
}

/** The keys a count of this kind accepts. */
function keysOf(kind: CountKind): ReadonlySet<string> {
  const keys = new Set([...SHARED_KEYS, kind.across ? 'tenantIds' : 'tenantId'])
  if (kind.byIp) keys.add('topN')
  return keys
}

/** The number of addresses to show: an integer from 1 to 50, or the default when absent. */
function readTopN(value: unknown): number {
  if (value === undefined) return DEFAULT_TOP_N
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1 || value > MAX_TOP_N) {
    throw invalid()
  }
  return value
}

/** The types of a count: the caller's, else for a count of addresses the recorded ones among the default pair. */
function typesOf(
  value: unknown,
  kind: CountKind,
  bounds: CountBounds
): AuthEventType[] | undefined {
  if (value !== undefined) return readTypes(value)
  return kind.byIp ? ADDRESS_TYPES.filter((type) => bounds.types.includes(type)) : undefined
}

/**
 * Validates the window, the types and the size of a count of the event log.
 *
 * @param raw - What the caller passed, including the tenant, which the service reads itself.
 * @param bounds - The count side of the `events` options.
 * @param kind - Which count it is.
 * @returns The query.
 * @throws {@link AuthException} `auth.validation` for a key that is not a parameter, a window that is empty, wider than
 *   `maxWindowMs` or not made of instants, a type outside the vocabulary or repeated, a `topN` that is not an integer
 *   from 1 to 50, or a list of tenants that is empty, longer than 50, repeats a tenant or holds a malformed id.
 */
export function readCountQuery(raw: unknown, bounds: CountBounds, kind: CountKind): CountQuery {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw invalid()
  const read = entries(raw, keysOf(kind))
  const { fromMs, toMs } = readWindow(read, bounds)
  const tenantId = read.get('tenantId')
  return {
    from: new Date(fromMs).toISOString(),
    to: new Date(toMs).toISOString(),
    types: typesOf(read.get('types'), kind, bounds),
    fromMs,
    toMs,
    tenantId: typeof tenantId === 'string' ? tenantId : undefined,
    tenantIds: kind.across ? readTenantIds(read.get('tenantIds')) : undefined,
    topN: kind.byIp ? readTopN(read.get('topN')) : DEFAULT_TOP_N
  }
}
