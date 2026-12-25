/**
 * @fileoverview The `accountDeletion` group of the module options: how long an account waits
 * between asking to be deleted and being deleted.
 *
 * @layer Interface
 */

/** Options for deleting an account at its owner's request. See {@link BymaxAuthModuleOptions.accountDeletion}. */
export interface AccountDeletionOptions {
  /**
   * Days an account stays recoverable after its owner asks to delete it. `0` deletes at once and
   * answers `204`; above `0` the request schedules the deletion, answers `202` with the date, and
   * the account cannot sign in or be used until the owner cancels or the host's sweeper finalizes
   * it. An integer from 0 to 90. Default: `0`.
   *
   * Above `0` the user repository must implement `scheduleDeletion`, `cancelScheduledDeletion` and
   * `beginDeletion`, and `controllers.accountDeletion` must be on; the module refuses to boot
   * otherwise.
   */
  graceDays?: number
}

/** Adds the `accountDeletion` option to the module options. */
export interface WithAccountDeletionOption {
  /** Account deletion at its owner's request: the grace period. Omit to delete at once. */
  accountDeletion?: AccountDeletionOptions
}
