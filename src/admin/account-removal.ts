/**
 * @fileoverview The steps of an account's removal the main entry binds for the `admin` subpath.
 *
 * @layer Admin
 */

/** The tenant and the account a removal step names. */
interface RemovedAccountRef {
  userId: string
  tenantId: string
}

/** The steps of a removal, as the main entry binds them. */
export interface AccountRemoval {
  /**
   * Ends every dashboard session of the account, reporting `account_deleted` to the host's hook. It
   * answers the step that stores the `sessions_revoked` row, which the caller runs after its own later
   * writes; a refused sweep throws and answers no step.
   */
  revokeSessions(ref: RemovedAccountRef): Promise<() => Promise<void>>
  /** Logs `AUTH_ACCOUNT_DELETED` and records the event for an account whose row is gone. */
  logDeleted(ref: RemovedAccountRef): Promise<void>
  /** Withdraws the tenant's pending invitation addressed to the account; does nothing in a process that does not mount `controllers.invitations`. */
  withdrawInvitation(ref: { tenantId: string; email: string }): Promise<void>
}

/**
 * Injection token of {@link AccountRemoval}. It is the registered symbol the main entry binds, because
 * this subpath reaches the main entry only through its package name.
 */
export const BYMAX_AUTH_ACCOUNT_REMOVAL = Symbol.for('@bymax-one/nest-auth:account-removal')
