/**
 * @fileoverview The one definition of "this account has a password".
 *
 * Every flow that branches on it reads this predicate: the set-password route, the address change
 * and its fingerprint, the re-authentication argument and the `hasPassword` field of the account
 * view. A host may store the absence as `null`, `undefined` or an empty string, and each of them
 * means "none", as the login and the reset flow already treat them.
 *
 * @layer Utility
 */

import type { AuthUser } from '../interfaces/user-repository.interface'

/**
 * Whether the account stores a password.
 *
 * @param user - The account record, or the part of it that carries the hash.
 * @returns `true` for a non-empty stored hash; `false` for `null`, `undefined` and `''`.
 */
export function hasPassword(user: Pick<AuthUser, 'passwordHash'>): boolean {
  return Boolean(user.passwordHash)
}

/**
 * The stored hash, or `null` when the account has none, whatever absent value the host uses.
 *
 * It is the value `assertReauthenticated` takes: it reads `null` as "no password to re-prove".
 *
 * @param user - The account record, or the part of it that carries the hash.
 */
export function passwordHashOrNull(user: Pick<AuthUser, 'passwordHash'>): string | null {
  return user.passwordHash ? user.passwordHash : null
}
