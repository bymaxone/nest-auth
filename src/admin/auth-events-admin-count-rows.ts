/**
 * @fileoverview What the store answered to a count, checked and projected to what a console shows.
 *
 * The store is the host's code. Its answer is read as unknown, every row is checked and copied field by field, and the
 * stored address is never part of the result.
 *
 * @layer Admin
 */

import { AUTH_ERROR_CODES, AUTH_EVENT_TYPES, AuthException } from '@bymax-one/nest-auth'
import type { AuthEventType } from '@bymax-one/nest-auth'

import { addressView } from './auth-events-admin-rows'
import type {
  AuthEventIpCountView,
  AuthEventIpCounts,
  AuthEventReasonCountView
} from './auth-events-admin.types'

/** The refusal for a store that answers with something that is not a count. */
function unavailable(): AuthException {
  return new AuthException(AUTH_ERROR_CODES.SERVICE_UNAVAILABLE)
}

/** The rows of an answer, or the refusal when it is not a list. */
function rowsOf(answer: unknown): Record<string, unknown>[] {
  if (!Array.isArray(answer)) throw unavailable()
  return answer.map((row: unknown) => {
    if (typeof row !== 'object' || row === null || Array.isArray(row)) throw unavailable()
    return row as Record<string, unknown>
  })
}

/** A count: a whole number from zero. */
function wholeNumber(value: unknown): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) throw unavailable()
  return value
}

/** Refuses a key that appears twice, so a store that did not group cannot split a count. */
function claim(seen: Set<string>, key: string): void {
  if (seen.has(key)) throw unavailable()
  seen.add(key)
}

/**
 * Reads the store's answer to a count by reason.
 *
 * @param answer - What the store returned.
 * @returns One row for each type and reason, in the store's order.
 * @throws {@link AuthException} `auth.service_unavailable` when the answer is not a list, a row is malformed, or a type
 *   and reason repeat.
 */
export function projectReasonCounts(answer: unknown): AuthEventReasonCountView[] {
  const seen = new Set<string>()
  return rowsOf(answer).map((row) => {
    const { type, reason } = row
    if (!AUTH_EVENT_TYPES.includes(type as AuthEventType)) throw unavailable()
    if (reason !== null && typeof reason !== 'string') throw unavailable()
    claim(seen, JSON.stringify([type, reason]))
    return { type: type as AuthEventType, reason, count: wholeNumber(row.count) }
  })
}

/**
 * Reads the store's answer to a count by address: the first `topN` rows, and whether the store had no more.
 *
 * @param answer - What the store returned, asked for `topN + 1` rows.
 * @param topN - How many addresses the caller asked for.
 * @param key - The library's derived key, for the address handle.
 * @returns The rows in the store's order, cut to `topN`, and `isComplete` when the store answered no more than `topN`.
 * @throws {@link AuthException} `auth.service_unavailable` when the answer is not a list, a row is malformed, or an
 *   address repeats.
 */
export function projectIpCounts(answer: unknown, topN: number, key: string): AuthEventIpCounts {
  const seen = new Set<string>()
  const rows = rowsOf(answer).map((row): AuthEventIpCountView => {
    if (typeof row.ip !== 'string') throw unavailable()
    claim(seen, row.ip)
    return {
      ...addressView(row.ip, key),
      count: wholeNumber(row.count),
      distinctAccounts: wholeNumber(row.distinctUsers)
    }
  })
  return { items: rows.slice(0, topN), isComplete: rows.length <= topN }
}
