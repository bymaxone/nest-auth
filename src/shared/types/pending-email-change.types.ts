/**
 * @fileoverview The address change an account has asked for and not yet confirmed.
 *
 * @layer Types
 */

/**
 * A pending address change, as the account's own session reads it.
 *
 * The full address is shown to the account's own authenticated session only. The value is never
 * placed on the user object, the session or a token claim.
 */
export interface PendingEmailChange {
  /** The address the change moves the account to, in full. */
  newEmail: string
  /** When the change was requested, ISO 8601. */
  requestedAt: string
  /** When the mailed token expires, ISO 8601. */
  expiresAt: string
  /** When another mail may be requested, ISO 8601, or `null` when none is held back. */
  resendAvailableAt: string | null
}
