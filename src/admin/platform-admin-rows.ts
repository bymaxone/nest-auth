/**
 * Projects what a platform user repository answered into the views this service returns.
 *
 * Layer: projection.
 *
 * A host row is read field by field into a new object, so a `passwordHash`, `mfaSecret` or
 * `mfaRecoveryCodes` the host forgot to leave out stops here. A row that is not shaped as the contract
 * says is `auth.internal`: a half-read row is never shown.
 */
import { AUTH_ERROR_CODES, AuthException } from '@bymax-one/nest-auth'

import type {
  PlatformAdministratorCounts,
  PlatformAdministratorPage,
  PlatformAdministratorView
} from './platform-admin.types'

/** What the projection needs of the authentication module to tell what an account's sign-in will meet. */
export interface AdministratorViewPolicy {
  blockedStatuses: readonly string[]
  mfaRequired: boolean
}

/**
 * The policy a projection needs, read from the authentication module's resolved options.
 *
 * @param options - `blockedStatuses` and `platform.mfa`.
 * @returns The policy for {@link readAdministrator}.
 */
export function viewPolicyOf(options: {
  blockedStatuses: readonly string[]
  platform: { mfa: string }
}): AdministratorViewPolicy {
  return {
    blockedStatuses: options.blockedStatuses,
    mfaRequired: options.platform.mfa === 'required'
  }
}

function fault(cause?: unknown): AuthException {
  return new AuthException(AUTH_ERROR_CODES.INTERNAL, undefined, { cause })
}

function str(row: Record<string, unknown>, key: string): string {
  const value: unknown = Reflect.get(row, key)
  if (typeof value !== 'string' || value === '') throw fault()
  return value
}

function instant(value: unknown): string | null {
  if (value === null || value === undefined) return null
  // `toISOString` throws a RangeError on an invalid date, which the caller turns into `auth.internal`.
  return (value instanceof Date ? value : new Date(value as string | number)).toISOString()
}

/**
 * Projects one row.
 *
 * @param item - What the repository answered.
 * @param policy - The blocked statuses and the MFA policy, for `isBlocked` and `mfaEnrollmentRequired`.
 * @returns The safe view.
 * @throws {@link AuthException} `auth.internal` when a required field is missing or mistyped.
 */
export function readAdministrator(
  item: unknown,
  policy: AdministratorViewPolicy
): PlatformAdministratorView {
  try {
    const row = item as Record<string, unknown>
    const created = instant(row['createdAt'])
    const updated = instant(row['updatedAt'])
    const mfaEnabled: unknown = row['mfaEnabled']
    if (created === null || updated === null || typeof mfaEnabled !== 'boolean') throw fault()
    const status = str(row, 'status')
    return {
      id: str(row, 'id'),
      email: str(row, 'email'),
      name: typeof row['name'] === 'string' ? row['name'] : '',
      role: str(row, 'role'),
      status,
      mfaEnabled,
      isBlocked: policy.blockedStatuses.some(
        (blocked) => blocked.toLowerCase() === status.toLowerCase()
      ),
      mfaEnrollmentRequired: policy.mfaRequired && !mfaEnabled,
      lastLoginAt: instant(row['lastLoginAt']),
      createdAt: created,
      updatedAt: updated
    }
  } catch (error) {
    throw error instanceof AuthException ? error : fault(error)
  }
}

/**
 * Projects one page, refusing one longer than was asked for.
 *
 * @param answer - What `list` answered.
 * @param limit - The page size that was asked.
 * @param policy - As for {@link readAdministrator}.
 * @returns The projected page.
 * @throws {@link AuthException} `auth.internal` for a malformed page or a row.
 */
export function readAdministratorPage(
  answer: unknown,
  limit: number,
  policy: AdministratorViewPolicy
): PlatformAdministratorPage {
  try {
    const { items, nextCursor } = answer as { items: unknown; nextCursor: unknown }
    if (!Array.isArray(items) || items.length > limit) throw fault()
    if (nextCursor !== null && nextCursor !== undefined && typeof nextCursor !== 'string') {
      throw fault()
    }
    return {
      items: Array.from(items as unknown[], (item) => readAdministrator(item, policy)),
      nextCursor: nextCursor ?? null
    }
  } catch (error) {
    throw error instanceof AuthException ? error : fault(error)
  }
}

function count(value: unknown): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) throw fault()
  return value
}

function tally(value: unknown): Record<string, number> {
  if (typeof value !== 'object' || value === null) throw fault()
  return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, count(entry)]))
}

/**
 * Projects the counts.
 *
 * @param answer - What `count` answered.
 * @returns Plain copies of the totals.
 * @throws {@link AuthException} `auth.internal` for a malformed answer.
 */
export function readAdministratorCounts(answer: unknown): PlatformAdministratorCounts {
  try {
    const source = answer as Record<string, unknown>
    return {
      total: count(source['total']),
      byStatus: tally(source['byStatus']),
      byRole: tally(source['byRole'])
    }
  } catch (error) {
    throw error instanceof AuthException ? error : fault(error)
  }
}
