/**
 * @fileoverview The one definition of "this account has a password".
 *
 * The flows that act on the absence read this predicate: the set-password route, the address change
 * and its fingerprint, the re-authentication argument of the dashboard plane (MFA setup, account
 * deletion, the workspace caller) and the `hasPassword` field of the account view. The login, the
 * reset flow and the held-credential check apply the same truthiness test to the hash. A host
 * stores the absence as `null` or as an empty string, and each means "none"; a record that omits
 * the field is refused by the guarded repository before any flow reads it.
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
