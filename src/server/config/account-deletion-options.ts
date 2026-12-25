/**
 * @fileoverview Resolution and startup validation of the `accountDeletion` option group.
 *
 * @layer Config
 */

import type { BymaxAuthModuleOptions } from '../interfaces/auth-module-options.interface'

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
