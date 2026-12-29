/**
 * @fileoverview Turns what a host's directory returns into the rows the administrative surface hands on.
 *
 * A host's rows are its own objects. Each field is read once, by name, and checked for its type, so a row
 * that carries a credential, or a getter that throws, can neither leak a field nor fail in the caller's
 * code. A malformed answer is a fault of the host's repository and surfaces as `auth.internal`.
 *
 * @layer Admin
 */

import { AUTH_ERROR_CODES, AuthException } from '@bymax-one/nest-auth'
import type { UserDirectoryCounts } from '@bymax-one/nest-auth'

import type { AdminUserSummary } from './account-admin.types'

/** A row before its lockout is known. */
export type UnlockedRow = Omit<AdminUserSummary, 'lockout'>

/**
 * The error for an answer the host's repository got wrong.
 *
 * @param cause - What was wrong, kept as the error's cause and never in its message.
 * @returns `auth.internal`.
 */
export function fault(cause?: unknown): AuthException {
  return new AuthException(AUTH_ERROR_CODES.INTERNAL, undefined, { cause })
}

function str(row: Record<string, unknown>, key: string): string {
  const value: unknown = Reflect.get(row, key)
  if (typeof value !== 'string' || value === '') throw fault()
  return value
}

function flag(row: Record<string, unknown>, key: string): boolean {
  const value: unknown = Reflect.get(row, key)
  if (typeof value !== 'boolean') throw fault()
  return value
}

function instant(value: unknown): string | null {
  if (value === null || value === undefined) return null
  const date = value instanceof Date ? value : new Date(value as string | number)
  // `toISOString` throws a RangeError on an invalid date, which the caller turns into `auth.internal`.
  return date.toISOString()
}

/**
 * Says whether a row names a tenant other than the one asked for. A row that names none is not another tenant's,
 * so a caller that does not pass the row on to a reader that requires the tenant asks
 * {@link isOfAnotherTenantStrict} instead.
 *
 * @param item - The row, as the host's repository answered it.
 * @param tenantId - The tenant the read was scoped to.
 * @returns `true` when the row's `tenantId` is a string other than `tenantId`.
 * @throws AuthException `auth.internal` when reading the field throws.
 */
export function isOfAnotherTenant(item: unknown, tenantId: string): boolean {
  try {
    const owner = (item as Record<string, unknown>).tenantId
    return typeof owner === 'string' && owner !== tenantId
  } catch (error) {
    throw fault(error)
  }
}

/**
 * Says whether a row names a tenant other than the one asked for, for a caller that does not pass the row on to a
 * reader that requires the tenant. A row that names no tenant is the host's fault, not another tenant's.
 *
 * @param item - The row, as the host's repository answered it.
 * @param tenantId - The tenant the read was scoped to.
 * @returns `true` when the row's `tenantId` is a string other than `tenantId`.
 * @throws AuthException `auth.internal` when the row's `tenantId` is not a string or reading it throws.
 */
export function isOfAnotherTenantStrict(item: unknown, tenantId: string): boolean {
  let owner: unknown
  try {
    owner = (item as Record<string, unknown>).tenantId
  } catch (error) {
    throw fault(error)
  }
  if (typeof owner !== 'string') throw fault()
  return owner !== tenantId
}

/**
 * Reads one account of the host's directory.
 *
 * @param item - The host's row.
 * @param scope - The tenant, or the tenants, the read was scoped to; a row outside it is a fault of the repository.
 * @param blockedStatuses - `blockedStatuses` as resolved, for `isBlocked`.
 * @returns The row without its lockout.
 * @throws {@link AuthException} `auth.internal` when the row is malformed or lies outside the scope.
 */
export function readRow(
  item: unknown,
  scope: string | readonly string[] | undefined,
  blockedStatuses: readonly string[]
): UnlockedRow {
  try {
    const row = item as Record<string, unknown>
    const own = str(row, 'tenantId')
    if (scope !== undefined && ![scope].flat().includes(own)) throw fault()
    const status = str(row, 'status')
    const provider = row['oauthProvider']
    const created = instant(row['createdAt'])
    if (created === null) throw fault()
    return {
      id: str(row, 'id'),
      tenantId: own,
      email: str(row, 'email'),
      name: typeof row['name'] === 'string' ? row['name'] : '',
      role: str(row, 'role'),
      status,
      isBlocked: blockedStatuses.some((blocked) => blocked.toLowerCase() === status.toLowerCase()),
      emailVerified: flag(row, 'emailVerified'),
      mfaEnabled: flag(row, 'mfaEnabled'),
      oauthProvider: typeof provider === 'string' && provider !== '' ? provider : null,
      lastLoginAt: instant(row['lastLoginAt']),
      createdAt: created
    }
  } catch (error) {
    throw error instanceof AuthException ? error : fault(error)
  }
}

/**
 * Reads a count: a safe non-negative integer.
 *
 * @param value - What the host answered.
 * @returns The number.
 * @throws {@link AuthException} `auth.internal` for anything else.
 */
export function count(value: unknown): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) throw fault()
  return value
}

function tally(value: unknown): Record<string, number> {
  if (typeof value !== 'object' || value === null) throw fault()
  return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, count(entry)]))
}

/**
 * Reads the counts of the host's directory.
 *
 * @param answer - What `count` or `countAcrossTenants` returned.
 * @returns The counts, each a non-negative integer.
 * @throws {@link AuthException} `auth.internal` when the answer is malformed.
 */
export function readCounts(answer: unknown): UserDirectoryCounts {
  try {
    const source = answer as Record<string, unknown>
    return {
      total: count(source['total']),
      byStatus: tally(source['byStatus']),
      byRole: tally(source['byRole']),
      emailUnverified: count(source['emailUnverified']),
      mfaEnabled: count(source['mfaEnabled'])
    }
  } catch (error) {
    throw error instanceof AuthException ? error : fault(error)
  }
}

/**
 * Reads the page envelope of the host's directory.
 *
 * @param answer - What `list` or `listAcrossTenants` returned.
 * @param limit - The page size asked for; a page longer than it is a fault.
 * @returns The rows still to be read, and the cursor.
 * @throws {@link AuthException} `auth.internal` when the answer is malformed.
 */
export function readPage(
  answer: unknown,
  limit: number
): { items: unknown[]; nextCursor: string | null } {
  try {
    const { items, nextCursor } = answer as { items: unknown; nextCursor: unknown }
    if (!Array.isArray(items) || items.length > limit) throw fault()
    if (nextCursor !== null && nextCursor !== undefined && typeof nextCursor !== 'string')
      throw fault()
    return { items: [...(items as unknown[])], nextCursor: nextCursor ?? null }
  } catch (error) {
    throw error instanceof AuthException ? error : fault(error)
  }
}
