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
   * Only `0` is accepted: no component reads the grace period, so a value above `0` is refused at
   * boot instead of deleting at once. The requirements below describe what a value above `0` will
   * ask of the host.
   *
   * Above `0` the user repository must implement `scheduleDeletion`, `cancelScheduledDeletion` and
   * `beginDeletion`, and `controllers.accountDeletion` must be on.
   *
   * Known limit: cancelling a deletion takes the account's password. The module checks at startup
   * that `controllers.passwordReset` is on when `oauth` is configured, but it cannot see a host
   * that signs password-less accounts in through `issueTokensForUserId`. Such a host must give
   * those accounts a way to set a password (keep the password-reset controller on, or its own
   * flow), or they cannot cancel a scheduled deletion.
   */
  graceDays?: number
}

/** Adds the `accountDeletion` option to the module options. */
export interface WithAccountDeletionOption {
  /** Account deletion at its owner's request: the grace period. Omit to delete at once. */
  accountDeletion?: AccountDeletionOptions
}
