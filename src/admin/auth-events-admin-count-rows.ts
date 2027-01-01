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

import { addressView, reasonInVocabulary } from './auth-events-admin-rows'
import type {
  AuthEventIpCountView,
  AuthEventIpCounts,
  AuthEventReasonCountView
} from './auth-events-admin.types'

/** The refusal for a store that answers with something that is not a count. */
function unavailable(): AuthException {
  return new AuthException(AUTH_ERROR_CODES.SERVICE_UNAVAILABLE)
}

/** A row of an answer, or the refusal when it is not an object. */
function rowOf(row: unknown): Record<string, unknown> {
  if (typeof row !== 'object' || row === null || Array.isArray(row)) throw unavailable()
  return row as Record<string, unknown>
}

/** The list an answer is, or the refusal when it is not a list. */
function listOf(answer: unknown): unknown[] {
  if (!Array.isArray(answer)) throw unavailable()
  return answer
}

/** Runs a projection; a throw that is not a refusal, such as a getter of the store's row that throws, is a 503. */
function guarded<Result>(project: () => Result): Result {
  try {
    return project()
  } catch (cause) {
    if (cause instanceof AuthException) throw cause
    throw new AuthException(AUTH_ERROR_CODES.SERVICE_UNAVAILABLE, undefined, { cause })
  }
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
 * @throws {@link AuthException} `auth.service_unavailable` when the answer is not a list, a row is malformed, a reason is
 *   not one the type has, a type and reason repeat, or reading a row throws.
 */
export function projectReasonCounts(answer: unknown): AuthEventReasonCountView[] {
  return guarded(() => {
    const seen = new Set<string>()
    return Array.from(listOf(answer), rowOf).map((row) => {
      const { type, reason } = row
      if (!AUTH_EVENT_TYPES.includes(type as AuthEventType)) throw unavailable()
      if (!reasonInVocabulary({ type, reason })) throw unavailable()
      claim(seen, JSON.stringify([type, reason]))
      return {
        type: type as AuthEventType,
        reason: reason as string | null,
        count: wholeNumber(row.count)
      }
    })
  })
}

/**
 * Reads the store's answer to a count by address: the first `topN` rows, and whether the store had no more.
 *
 * @param answer - What the store returned, asked for `topN + 1` rows.
 * @param topN - How many addresses the caller asked for.
 * @param key - The library's derived key, for the address handle.
 * @returns The rows in the store's order, cut to `topN`, and `isComplete` when the store answered no more than `topN`.
 *   A store that ignores `topN` is tolerated: only the first `topN + 1` rows are read, so a row past them is neither
 *   checked nor projected.
 * @throws {@link AuthException} `auth.service_unavailable` when the answer is not a list, a row among the first
 *   `topN + 1` is malformed or repeats an address, or reading a row throws.
 */
export function projectIpCounts(answer: unknown, topN: number, key: string): AuthEventIpCounts {
  return guarded(() => {
    const list = listOf(answer)
    const seen = new Set<string>()
    const rows = Array.from(list.slice(0, topN + 1), rowOf).map((row): AuthEventIpCountView => {
      const { ip } = row
      if (typeof ip !== 'string') throw unavailable()
      claim(seen, ip)
      return {
        ...addressView(ip, key),
        count: wholeNumber(row.count),
        distinctAccounts: wholeNumber(row.distinctUsers)
      }
    })
    return { items: rows.slice(0, topN), isComplete: list.length <= topN }
  })
}
