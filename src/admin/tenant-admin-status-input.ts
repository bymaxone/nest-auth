/**
 * @fileoverview Validation of the four status writes: no I/O, and a refusal is always `auth.validation`.
 *
 * @layer Admin
 */

import { types } from 'node:util'

import { invalid } from './account-admin-input'
import { namedParameter } from './named-parameter'
import { readNewTenantId, recordOf } from './tenant-admin-write-input'

/** The longest reason an operator may give, in characters. */
export const MAX_REASON_LENGTH = 256

/** Milliseconds in a day. */
const DAY_MS = 86_400_000

/** A character a reason may not hold: a control character or an unpaired surrogate. */
const UNSAFE_CHAR = /[\p{Cc}\p{Cs}]/u

/** The tenant a status write names and the reason it was given, if any. */
export interface StatusRequest {
  readonly id: string
  readonly reason: string | null
  /** What was passed as `deleteAfter`, unread; `undefined` when absent. */
  readonly deleteAfter: unknown
}

/**
 * Reads `{ tenantId, reason? }`.
 *
 * @param raw - What the caller passed.
 * @param keys - The keys this write takes besides `tenantId`.
 * @returns The tenant id and the reason, `null` when none was given.
 * @throws {@link AuthException} `auth.validation` for any other key, a key not in `keys`, a reason that is empty,
 *   longer than 256 characters or holds a control character or an unpaired surrogate, and an id that is malformed.
 */
export function readStatusRequest(
  raw: unknown,
  keys: readonly ('reason' | 'deleteAfter')[]
): StatusRequest {
  const record = recordOf(raw, ['tenantId', ...keys])
  const reason = namedParameter(record, 'reason')
  if (reason !== undefined) {
    if (typeof reason !== 'string' || reason.length === 0 || reason.length > MAX_REASON_LENGTH) {
      throw invalid()
    }
    if (UNSAFE_CHAR.test(reason)) throw invalid()
  }
  return {
    id: readNewTenantId(namedParameter(record, 'tenantId')),
    reason: reason ?? null,
    deleteAfter: namedParameter(record, 'deleteAfter')
  }
}

/**
 * Reads the instant a deletion becomes due.
 *
 * @param raw - What the caller passed as `deleteAfter`.
 * @param minDays - `tenants.minDeletionDelayDays`.
 * @param now - The current instant.
 * @returns A copy of the instant.
 * @throws {@link AuthException} `auth.validation` for anything that is not a valid `Date`, and for an
 *   instant sooner than `minDays` days from `now`.
 */
export function readDeleteAfter(raw: unknown, minDays: number, now: Date): Date {
  // `types.isDate` reads the internal slot: an object that only claims `Symbol.toStringTag` of `'Date'` has none.
  if (!types.isDate(raw)) throw invalid()
  const time = Date.prototype.getTime.call(raw) as number
  if (!Number.isFinite(time) || time < now.getTime() + minDays * DAY_MS) throw invalid()
  return new Date(time)
}
