/**
 * @fileoverview Resolution and startup validation of the `accountDeletion` option group.
 *
 * @layer Config
 */

import { PENDING_DELETION_STATUS_MARKER } from '../constants/pending-deletion'
import type { BymaxAuthModuleOptions } from '../interfaces/auth-module-options.interface'
import type { ResolvedOptions } from './resolved-options'

/** The longest grace period the module accepts, in days. */
export const MAX_ACCOUNT_DELETION_GRACE_DAYS = 90

/** The account-deletion group with every field present. */
export interface ResolvedAccountDeletionOptions {
  /** Days between the request and the deletion; `0` deletes at once. */
  readonly graceDays: number
}

/**
 * Validates the group and builds the resolved one. A value set to `undefined` falls back to the
 * default, as every other group does.
 *
 * @param user - The `accountDeletion` group as supplied, if any.
 * @returns The group with every field present.
 * @throws {Error} Naming the option, when `graceDays` is not an integer from 0 to 90.
 */
export function resolveAccountDeletion(
  user: BymaxAuthModuleOptions['accountDeletion']
): ResolvedAccountDeletionOptions {
  const graceDays = user?.graceDays
  if (graceDays === undefined) return { graceDays: 0 }
  if (
    typeof graceDays !== 'number' ||
    !Number.isSafeInteger(graceDays) ||
    graceDays < 0 ||
    graceDays > MAX_ACCOUNT_DELETION_GRACE_DAYS
  ) {
    throw new Error(
      `[BymaxAuthModule] accountDeletion.graceDays must be an integer from 0 to ${MAX_ACCOUNT_DELETION_GRACE_DAYS}.`
    )
  }
  return { graceDays }
}

/** Which controllers the host mounted, as far as account deletion depends on them. */
export interface AccountDeletionMounts {
  /** `controllers.accountDeletion` is on. */
  readonly accountDeletion: boolean
  /** `controllers.passwordReset` is on. */
  readonly passwordReset: boolean
}

/**
 * Refuses a grace period the module could not honour. Nothing is checked while `graceDays` is `0`.
 *
 * - The deletion route is the only way to schedule, so it must be mounted.
 * - The pending marker the status cache stores must not be a status the host also uses.
 * - An account that signed up through OAuth has no password until it resets one, and cancelling
 *   takes the password, so without the reset controller it could never cancel.
 *
 * Passwordless sign-in is driven by the host's own code and cannot be seen here; a host that
 * issues sessions for password-less accounts keeps the reset controller on for the same reason.
 *
 * @param resolved - The resolved options.
 * @param mounts - Which controllers are mounted.
 * @throws {Error} Naming the options that disagree.
 */
export function assertAccountDeletionOptions(
  resolved: ResolvedOptions,
  mounts: AccountDeletionMounts
): void {
  if (resolved.accountDeletion.graceDays === 0) return
  if (!mounts.accountDeletion) {
    throw new Error(
      '[BymaxAuthModule] accountDeletion.graceDays above 0 requires controllers.accountDeletion: true.'
    )
  }
  const marker = PENDING_DELETION_STATUS_MARKER.toLowerCase()
  if (resolved.blockedStatuses.some((status) => status.toLowerCase() === marker)) {
    throw new Error(
      '[BymaxAuthModule] blockedStatuses contains the status the library reserves for an account ' +
        'pending deletion; remove it.'
    )
  }
  if (resolved.oauth !== undefined && !mounts.passwordReset) {
    throw new Error(
      '[BymaxAuthModule] accountDeletion.graceDays above 0 together with oauth requires ' +
        'controllers.passwordReset: an OAuth account sets a password only by resetting it, and ' +
        'cancelling a deletion takes the password.'
    )
  }
}
