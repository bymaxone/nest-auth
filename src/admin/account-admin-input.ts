/**
 * @fileoverview Validation of what a directory read takes, before any port is called.
 *
 * @layer Admin
 */

import { AUTH_ERROR_CODES, AuthException } from '@bymax-one/nest-auth'
import type { ListUsersParams } from '@bymax-one/nest-auth'

/** The most rows one page holds. A larger `limit` is refused, never clamped. */
export const MAX_PAGE_SIZE = 100

/** The page size when `limit` is absent. */
export const DEFAULT_PAGE_SIZE = 25

/** The most tenants one cross-tenant read names. */
export const MAX_TENANT_IDS = 50

/** The most values one filter list holds. */
const MAX_FILTER_VALUES = 10

/** The longest id, query, role or status accepted. */
const MAX_TEXT = 128

/** The longest cursor accepted, in characters. */
const MAX_CURSOR = 4096

const TEXT = new RegExp(`^[^\\p{Cc}\\p{Cs}]{1,${MAX_TEXT}}$`, 'u')

/** The filters and the page of a read, as the caller wrote them, before they are validated. */
export interface RawListParams {
  query?: unknown
  statuses?: unknown
  roles?: unknown
  emailVerified?: unknown
  mfaEnabled?: unknown
  cursor?: unknown
  limit?: unknown
  tenantIds?: unknown
}

/** A refusal for a parameter that is malformed or over its bound. */
export function invalid(): AuthException {
  return new AuthException(AUTH_ERROR_CODES.VALIDATION)
}

/**
 * Reads an optional options argument: absent or `null` is no options, an object that is not an array is
 * the options, and anything else would have its named parameters dropped in silence.
 *
 * @param input - What the caller passed as the options argument, or nothing.
 * @returns The object, or `undefined` when none was given.
 * @throws {@link AuthException} `auth.validation` for a string, a number, a boolean or an array.
 */
export function optionalInput(input: unknown): object | undefined {
  if (input === undefined || input === null) return undefined
  if (typeof input !== 'object' || Array.isArray(input)) throw invalid()
  return input
}

/**
 * Accepts an id, a tenant or a role: one to 128 characters with no control character.
 *
 * @param value - What the caller passed.
 * @returns The value.
 * @throws {@link AuthException} `auth.validation` otherwise.
 */
export function text(value: unknown): string {
  if (typeof value !== 'string' || !TEXT.test(value)) throw invalid()
  return value
}

function strings(value: unknown, accept: (item: string) => void): string[] | undefined {
  if (value === undefined) return undefined
  if (!Array.isArray(value) || value.length === 0 || value.length > MAX_FILTER_VALUES)
    throw invalid()
  const out = Array.from(value as unknown[], (item) => text(item))
  out.forEach(accept)
  return out
}

function flag(value: unknown): boolean | undefined {
  if (value !== undefined && typeof value !== 'boolean') throw invalid()
  return value
}

/** Reads a page size: an integer from 1 to the maximum, or the default when absent. */
export function pageSize(limit: unknown): number {
  if (limit === undefined) return DEFAULT_PAGE_SIZE
  if (typeof limit !== 'number' || !Number.isInteger(limit) || limit < 1 || limit > MAX_PAGE_SIZE) {
    throw invalid()
  }
  return limit
}

/**
 * Reads a paging cursor: a string of at most 4096 characters, or absent.
 *
 * @param value - What the caller sent.
 * @returns The cursor, or `undefined`.
 * @throws {@link AuthException} `auth.validation` for anything else.
 */
export function readCursor(value: unknown): string | undefined {
  if (value === undefined) return undefined
  if (typeof value !== 'string' || value.length > MAX_CURSOR) throw invalid()
  return value
}

/**
 * Validates the filters and the page of a directory read.
 *
 * @param raw - What the caller passed.
 * @param hierarchy - `roles.hierarchy`: every role filter must name one of its keys.
 * @returns The filters and the page, without the tenant.
 * @throws {@link AuthException} `auth.validation` when a value is malformed or over its bound.
 */
export function readListFilters(
  raw: RawListParams,
  hierarchy: Record<string, string[]>
): Omit<ListUsersParams, 'tenantId'> {
  if (typeof raw !== 'object' || raw === null) throw invalid()
  const query = raw.query === undefined ? undefined : text(raw.query)
  const statuses = strings(raw.statuses, () => undefined)
  const roles = strings(raw.roles, (role) => {
    if (!Object.hasOwn(hierarchy, role)) throw invalid()
  })
  const emailVerified = flag(raw.emailVerified)
  const mfaEnabled = flag(raw.mfaEnabled)
  // One read: a getter that answers differently per call must not pass validation with one value and
  // return another.
  const cursor = raw.cursor
  if (cursor !== undefined && (typeof cursor !== 'string' || cursor.length > MAX_CURSOR)) {
    throw invalid()
  }
  return {
    ...(query === undefined ? {} : { query }),
    ...(statuses === undefined ? {} : { statuses }),
    ...(roles === undefined ? {} : { roles }),
    ...(emailVerified === undefined ? {} : { emailVerified }),
    ...(mfaEnabled === undefined ? {} : { mfaEnabled }),
    ...(cursor === undefined ? {} : { cursor }),
    limit: pageSize(raw.limit)
  }
}

/**
 * Validates the tenants a cross-tenant read is narrowed to.
 *
 * @param value - What the caller passed.
 * @returns The tenants, or `undefined` when the read is not narrowed.
 * @throws {@link AuthException} `auth.validation` when the list is empty, over {@link MAX_TENANT_IDS} or holds a malformed id.
 */
export function readTenantIds(value: unknown): string[] | undefined {
  if (value === undefined) return undefined
  if (!Array.isArray(value) || value.length === 0 || value.length > MAX_TENANT_IDS) throw invalid()
  return Array.from(value as unknown[], (item) => text(item))
}
