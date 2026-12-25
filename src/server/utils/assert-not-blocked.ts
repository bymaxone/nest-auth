/**
 * @fileoverview Account lifecycle status gate shared by every credential flow.
 *
 * @layer Utility
 */

import { AUTH_ERROR_CODES } from '../errors/auth-error-codes'
import type { AuthErrorCode } from '../errors/auth-error-codes'
import { AuthException } from '../errors/auth-exception'
import { assertRootIsStandard } from './object-prototype-guard'

/**
 * Maps a canonical (lowercased) blocked status to the error code that names it, so the
 * caller learns *why* the account is refused rather than a generic rejection. A status
 * that is configured as blocked but absent from this map falls back to `ACCOUNT_INACTIVE`,
 * which is why `inactive` itself carries no entry — listing it would be a second spelling
 * of the fallback, indistinguishable at runtime and therefore untestable.
 *
 * A `Map` rather than an object literal: the status is application-defined data, and a
 * plain-object lookup would resolve inherited keys, so a status of `'constructor'` or
 * `'toString'` would yield a truthy prototype member that defeats the `??` fallback and
 * reach {@link AuthException} as a non-code value. A `Map` has no prototype chain to walk.
 */
const BLOCKED_STATUS_CODES = new Map<string, AuthErrorCode>([
  ['banned', AUTH_ERROR_CODES.ACCOUNT_BANNED],
  ['suspended', AUTH_ERROR_CODES.ACCOUNT_SUSPENDED],
  ['pending', AUTH_ERROR_CODES.PENDING_APPROVAL],
  ['pending_approval', AUTH_ERROR_CODES.PENDING_APPROVAL]
])

/** What an account may do right now, from its row alone. */
export type EffectiveAccountState =
  | { readonly kind: 'ok' }
  | { readonly kind: 'blocked'; readonly status: string }
  | { readonly kind: 'pending_deletion'; readonly deleteAfter: Date }

/**
 * Reads whether an account may act: a host block wins, then a scheduled deletion, else it may.
 *
 * `status` is never written by a scheduled deletion, so a ban or suspension applied meanwhile
 * shows as itself and survives a cancel. A row whose adapter omits `deletionScheduledAt` is
 * read as not scheduled; the scheduling path refuses such a row before it writes anything.
 *
 * @param user - The row's `status` and `deletionScheduledAt`.
 * @param blockedStatuses - Configured statuses that deny authentication.
 * @returns `blocked` with the stored status, `pending_deletion` with the due date, or `ok`.
 */
export function effectiveAccountState(
  user: { readonly status: string; readonly deletionScheduledAt?: Date | null },
  blockedStatuses: readonly string[]
): EffectiveAccountState {
  assertRootIsStandard()
  const canonical = user.status.toLowerCase()
  if (blockedStatuses.some((blocked) => blocked.toLowerCase() === canonical)) {
    return { kind: 'blocked', status: user.status }
  }
  const due = user.deletionScheduledAt
  return due === null || due === undefined
    ? { kind: 'ok' }
    : { kind: 'pending_deletion', deleteAfter: due }
}

/**
 * Throws when `status` is one of the configured blocked account statuses.
 *
 * Both sides of the comparison are lowercased because the status is application-defined
 * (a consumer may persist `'Suspended'`) while `blockedStatuses` defaults to uppercase
 * values — matching on raw strings would silently let a blocked account through.
 *
 * Call this **before** the password KDF. A blocked account must never consume scrypt
 * CPU, otherwise an attacker who knows a disabled address can force unbounded hashing
 * work with requests that could never succeed. Callers must still run the KDF (or its
 * sentinel) on the account-not-found branch so an unknown address and a wrong password
 * stay indistinguishable in elapsed time.
 *
 * @example
 * assertNotBlocked('SUSPENDED', ['BANNED', 'INACTIVE', 'SUSPENDED'])
 * // throws AuthException(auth.account_suspended, 403)
 *
 * @param status - The account's lifecycle status, as persisted by the consumer.
 * @param blockedStatuses - Configured statuses that deny authentication.
 * @throws {@link AuthException} with the matching status code and HTTP 403.
 */
export function assertNotBlocked(status: string, blockedStatuses: readonly string[]): void {
  // Called after the lookup of the account by every flow that gates on its status, so the check sits here and not in each of them.
  assertRootIsStandard()
  // A status alone carries no scheduled deletion, so the state here is `ok` or `blocked`.
  const state = effectiveAccountState({ status }, blockedStatuses)
  if (state.kind === 'blocked') throw blockedException(state.status.toLowerCase())
}

/**
 * Throws when the account may not act: a host-blocked status, or a scheduled deletion.
 *
 * Unlike {@link assertNotBlocked} it reads the whole row, so a scheduled deletion refuses too, with
 * the due date in `details.deleteAfter` since the row is in hand. A host block is reported first.
 *
 * @param user - The row's `status` and `deletionScheduledAt`.
 * @param blockedStatuses - Configured statuses that deny authentication.
 * @throws {@link AuthException} with the blocked-status code, or `auth.account_pending_deletion`, HTTP 403.
 */
export function assertAccountUsable(
  user: { readonly status: string; readonly deletionScheduledAt?: Date | null },
  blockedStatuses: readonly string[]
): void {
  const state = effectiveAccountState(user, blockedStatuses)
  if (state.kind === 'ok') return
  if (state.kind === 'blocked') throw blockedException(state.status.toLowerCase())
  throw new AuthException(AUTH_ERROR_CODES.ACCOUNT_PENDING_DELETION, {
    deleteAfter: state.deleteAfter.toISOString()
  })
}

/** The refusal that names a blocked status, or the generic inactive one when it has no code. */
function blockedException(canonical: string): AuthException {
  return new AuthException(BLOCKED_STATUS_CODES.get(canonical) ?? AUTH_ERROR_CODES.ACCOUNT_INACTIVE)
}
