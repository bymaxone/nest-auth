/**
 * Projects what a tenant registry answered to the shapes the tenant administration returns.
 *
 * Layer: projection.
 *
 * A registry is the host's code, so its answers are read as untrusted: each field is copied into a
 * fresh object after a check, and anything malformed answers `auth.internal`.
 */
import { AUTH_ERROR_CODES, AuthException } from '@bymax-one/nest-auth'
import { TENANT_STATUSES } from '@bymax-one/nest-auth'
import type { AuthTenant, TenantPage } from '@bymax-one/nest-auth'
import type { TenantStatus } from '@bymax-one/nest-auth'

function fault(cause?: unknown): AuthException {
  return new AuthException(AUTH_ERROR_CODES.INTERNAL, undefined, { cause })
}

function str(row: Record<string, unknown>, key: string): string {
  const value: unknown = Reflect.get(row, key)
  if (typeof value !== 'string' || value === '') throw fault()
  return value
}

function nullableString(row: Record<string, unknown>, key: string): string | null {
  const value: unknown = Reflect.get(row, key)
  if (value === null) return null
  if (typeof value !== 'string' || value === '') throw fault()
  return value
}

function date(row: Record<string, unknown>, key: string): Date {
  const value: unknown = Reflect.get(row, key)
  if (!(value instanceof Date) || Number.isNaN(value.getTime())) throw fault()
  return new Date(value.getTime())
}

function nullableDate(row: Record<string, unknown>, key: string): Date | null {
  return Reflect.get(row, key) === null ? null : date(row, key)
}

function domains(row: Record<string, unknown>): string[] {
  const value: unknown = Reflect.get(row, 'domains')
  if (!Array.isArray(value)) throw fault()
  // Copied first: `some` and `map` skip a hole, and a spread would turn it into `undefined`.
  const copy: unknown[] = Array.from(value as unknown[])
  if (copy.some((item) => typeof item !== 'string')) throw fault()
  return copy as string[]
}

function metadata(row: Record<string, unknown>): Record<string, string> {
  const value: unknown = Reflect.get(row, 'metadata')
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw fault()
  const entries = Object.entries(value)
  const out: [string, string][] = []
  for (const [key, item] of entries) {
    if (typeof item !== 'string') throw fault()
    out.push([key, item])
  }
  // `fromEntries` defines each key as an own property, so a key named `__proto__` is kept.
  return Object.fromEntries(out)
}

function statusOf(row: Record<string, unknown>): TenantStatus {
  const value: unknown = Reflect.get(row, 'status')
  if (typeof value !== 'string' || !(TENANT_STATUSES as readonly string[]).includes(value)) {
    throw fault()
  }
  return value as TenantStatus
}

function versionOf(row: Record<string, unknown>): number {
  const value: unknown = Reflect.get(row, 'version')
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 1) throw fault()
  return value
}

/**
 * Copies one registry row.
 *
 * @param answer - What the registry returned.
 * @returns A fresh tenant that shares nothing with the registry's row.
 * @throws {@link AuthException} `auth.internal` for a row that is not a tenant.
 */
export function readTenant(answer: unknown): AuthTenant {
  try {
    if (typeof answer !== 'object' || answer === null) throw fault()
    const row = answer as Record<string, unknown>
    return {
      id: str(row, 'id'),
      hostLabel: nullableString(row, 'hostLabel'),
      domains: domains(row),
      displayName: str(row, 'displayName'),
      status: statusOf(row),
      createdAt: date(row, 'createdAt'),
      suspendedAt: nullableDate(row, 'suspendedAt'),
      deletionScheduledFor: nullableDate(row, 'deletionScheduledFor'),
      metadata: metadata(row),
      version: versionOf(row)
    }
  } catch (error) {
    throw error instanceof AuthException ? error : fault(error)
  }
}

/**
 * Copies one page of registry rows.
 *
 * @param answer - What the registry's `list` returned.
 * @param limit - The page size that was asked for.
 * @returns The page.
 * @throws {@link AuthException} `auth.internal` for a malformed page, a page above `limit`, or a row
 *   that is not a tenant.
 */
export function readTenantPage(answer: unknown, limit: number): TenantPage {
  try {
    if (answer === null || answer === undefined) throw fault()
    const { items, nextCursor } = answer as { items: unknown; nextCursor: unknown }
    if (!Array.isArray(items) || items.length > limit) throw fault()
    if (nextCursor !== null && nextCursor !== undefined && typeof nextCursor !== 'string') {
      throw fault()
    }
    return {
      items: Array.from(items as unknown[], (item) => readTenant(item)),
      nextCursor: nextCursor ?? null
    }
  } catch (error) {
    throw error instanceof AuthException ? error : fault(error)
  }
}

/**
 * Copies the tally of tenants by status.
 *
 * @param answer - What the registry's `countByStatus` returned.
 * @returns A count for each of the three statuses.
 * @throws {@link AuthException} `auth.internal` for a missing status or a count that is not a safe
 *   non-negative integer.
 */
export function readTenantCounts(answer: unknown): Record<TenantStatus, number> {
  try {
    if (typeof answer !== 'object' || answer === null) throw fault()
    const counts = {} as Record<TenantStatus, number>
    for (const status of TENANT_STATUSES) {
      const value: unknown = Reflect.get(answer, status)
      if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) throw fault()
      counts[status] = value
    }
    return counts
  } catch (error) {
    throw error instanceof AuthException ? error : fault(error)
  }
}
