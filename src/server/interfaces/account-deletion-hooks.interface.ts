/**
 * The records the account-deletion hooks receive and return.
 *
 * Re-exported by `auth-hooks.interface.ts`, which keeps the import path of every one of them.
 *
 * @layer Interface
 */

/** Return value of the `beforeAccountDeletion` hook. */
export interface BeforeAccountDeletionResult {
  /** When `false`, the account is not deleted and `reason` is returned to the caller. */
  allowed: boolean
  /** Human-readable explanation surfaced when `allowed` is `false`; keep it non-sensitive. */
  reason?: string
}

/** What `onAccountDeletionScheduled` is told. */
export interface ScheduledDeletionAccount {
  /** The account's id. */
  id: string
  /** The tenant it belongs to. */
  tenantId: string
  /** Its address. */
  email: string
  /** When the deletion falls due. */
  deleteAfter: Date
}

/** What `onAccountDeletionCancelled` is told. */
export interface CancelledDeletionAccount {
  /** The account's id. */
  id: string
  /** The tenant it belongs to. */
  tenantId: string
  /** Its address. */
  email: string
}

/** What `afterAccountDeletion` is told about the account that was deleted. */
export interface DeletedAccount {
  /** The deleted account's id. */
  id: string
  /** The tenant it belonged to. */
  tenantId: string
  /** Its address, which a hard delete has now freed for a new registration. */
  email: string
}
