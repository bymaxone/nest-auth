/**
 * Reads and bounds the parameters of the tenant administrator reads.
 *
 * Layer: validation.
 *
 * Every value is untrusted: a caller may be a script or a dashboard, so nothing here trusts a type
 * annotation. Each failure is `auth.validation` and carries no echo of the value.
 */
import { TENANT_STATUSES } from '@bymax-one/nest-auth'
import type { TenantStatus } from '@bymax-one/nest-auth'

import { DEFAULT_PAGE_SIZE, MAX_PAGE_SIZE, invalid, text } from './account-admin-input'

const MAX_CURSOR = 4096
const MAX_SEARCH = 63

/** The parameters of a page read, as a caller supplies them. */
export interface TenantListInput {
  /** Only tenants in this status. */
  status?: TenantStatus
  /** Case-insensitive prefix of the host label or the display name, 1 to 63 characters. */
  search?: string
  /** The `nextCursor` of the previous page. */
  cursor?: string
  /** 1 to 100, default 25. */
  limit?: number
}

/** The page parameters after validation. */
export interface TenantPageParams {
  status?: TenantStatus
  search?: string
  cursor?: string
  limit: number
}

/**
 * Reads an own data property, never one inherited or computed.
 *
 * @param source - The object to read.
 * @param key - The property name.
 * @returns The value, or `undefined` when `source` has no such own data property.
 */
export function own(source: object, key: string): unknown {
  return Object.getOwnPropertyDescriptor(source, key)?.value
}

function objectOf(value: unknown): object {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw invalid()
  return value
}

function statusOf(value: unknown): TenantStatus | undefined {
  if (value === undefined) return undefined
  if (typeof value !== 'string' || !(TENANT_STATUSES as readonly string[]).includes(value)) {
    throw invalid()
  }
  return value as TenantStatus
}

function searchOf(value: unknown): string | undefined {
  if (value === undefined) return undefined
  const search = text(value)
  if (search.length > MAX_SEARCH) throw invalid()
  return search
}

function cursorOf(value: unknown): string | undefined {
  if (value === undefined) return undefined
  if (typeof value !== 'string' || value.length > MAX_CURSOR) throw invalid()
  return value
}

function pageSize(limit: unknown): number {
  if (limit === undefined) return DEFAULT_PAGE_SIZE
  if (typeof limit !== 'number' || !Number.isInteger(limit) || limit < 1 || limit > MAX_PAGE_SIZE) {
    throw invalid()
  }
  return limit
}

/**
 * Validates one page request.
 *
 * @param raw - The caller's parameters, after the actor is removed.
 * @returns The filters that were given, and `limit` (25 when absent).
 * @throws {@link AuthException} `auth.validation` for a non-object, an unknown status, a search above
 *   63 characters, a cursor above 4096, a `limit` outside 1..100, or a value of the wrong type.
 */
export function readTenantPage(raw: unknown): TenantPageParams {
  const input = raw === undefined ? {} : objectOf(raw)
  const status = statusOf(own(input, 'status'))
  const search = searchOf(own(input, 'search'))
  const cursor = cursorOf(own(input, 'cursor'))
  return {
    ...(status === undefined ? {} : { status }),
    ...(search === undefined ? {} : { search }),
    ...(cursor === undefined ? {} : { cursor }),
    limit: pageSize(own(input, 'limit'))
  }
}

/**
 * Validates the `tenantId` of one read.
 *
 * @param raw - The caller's input.
 * @returns The id.
 * @throws {@link AuthException} `auth.validation` unless `raw` is an object with a printable
 *   `tenantId` of 1..128 characters.
 */
export function readTenantId(raw: unknown): string {
  return text(own(objectOf(raw), 'tenantId'))
}
