/**
 * @fileoverview The argument of `AuthService.revokeAllSessions`.
 * @layer Service
 */

/**
 * Names the account whose sessions {@link AuthService.revokeAllSessions} ends.
 *
 * An object for the same reason the five `SessionService` entry points take one: two
 * unconstrained `string`s side by side can be swapped without the compiler noticing, and
 * `revokeAllSessions(user.tenantId, user.id)` compiled, derived an unrelated subject, and
 * returned normally — a "sign out everywhere" reported as done that revoked nothing, or that
 * revoked a colliding account instead.
 */
export interface RevokeAllSessionsParams {
  /** Internal user ID whose sessions and access tokens are ending. */
  userId: string
  /** Tenant that user belongs to; scopes both the session index and the token epoch. */
  tenantId: string
}
