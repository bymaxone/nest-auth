/**
 * @fileoverview Resolution and startup validation of the `accountDeletion` option group.
 *
 * @layer Config
 */

import { PENDING_DELETION_STATUS_MARKER } from '../constants/pending-deletion'
import type { BymaxAuthModuleOptions } from '../interfaces/auth-module-options.interface'
import type { ControllerFlags } from '../interfaces/controller-flags.interface'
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

/**
 * The controller flags account deletion depends on, as the host wrote them. The deletion
 * controller is mounted only when its flag is `true`; the reset controller is mounted unless its
 * flag is `false`.
 */
export type AccountDeletionMounts = Pick<ControllerFlags, 'accountDeletion' | 'passwordReset'>

/**
 * Refuses a grace period the module could not honour. Nothing is checked while `graceDays` is `0`.
 *
 * - The deletion route is the only way to schedule, so it must be mounted.
 * - The pending marker the status cache stores must not be a status the host also uses.
 * - An account that signed up through OAuth has no password until it resets one, and cancelling
 *   takes the password, so without the reset controller it could never cancel.
 *
 * - Last, any value above `0` is refused, because no component reads the grace period.
 *
 * Passwordless sign-in is driven by the host's own code and cannot be seen here; a host that
 * issues sessions for password-less accounts keeps the reset controller on for the same reason.
 *
 * @param resolved - The resolved options.
 * @param mounts - The host's controller flags.
 * @throws {Error} Naming the options that disagree.
 */
export function assertAccountDeletionOptions(
  resolved: ResolvedOptions,
  mounts: AccountDeletionMounts
): void {
  if (resolved.accountDeletion.graceDays === 0) return
  if (mounts.accountDeletion !== true) {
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
  if (resolved.oauth !== undefined && mounts.passwordReset === false) {
    throw new Error(
      '[BymaxAuthModule] accountDeletion.graceDays above 0 together with oauth requires ' +
        'controllers.passwordReset: an OAuth account sets a password only by resetting it, and ' +
        'cancelling a deletion takes the password.'
    )
  }
  assertGraceDaysUnsupported()
}

/**
 * Refuses a grace period above zero. No component reads `graceDays`, so the deletion route would
 * remove the account at once while the host believes it schedules the deletion.
 *
 * @throws {Error} Always: `0` is the only value that does what it says.
 */
function assertGraceDaysUnsupported(): never {
  throw new Error(
    '[BymaxAuthModule] this version does not schedule deletions; accountDeletion.graceDays accepts ' +
      'only 0.'
  )
}
