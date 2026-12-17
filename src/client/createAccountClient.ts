/**
 * Typed calls to change the signed-in account's address and to delete the account.
 *
 * Layer: client. Separate from `createAuthClient` so a frontend with no account screen ships none
 * of it. Each route exists only when the server mounts its controller (`controllers.emailChange`,
 * `controllers.accountDeletion`).
 */

import {
  AUTH_ACCOUNT_ROUTES,
  AUTH_EMAIL_CHANGE_ROUTES,
  type PendingEmailChange
} from '@bymax-one/nest-auth/shared'

import {
  type AuthClientConfig,
  expectNoContent,
  parseJsonOrThrow,
  resolveTransport
} from './createAuthClient'

/** What {@link AccountClient.requestEmailChange} sends. */
export interface RequestEmailChangeInput {
  /** The address to move to; the server mails the confirmation token there. */
  newEmail: string
  /** The caller's current password, re-proven. */
  currentPassword: string
}

/** The account calls of the typed client. */
export interface AccountClient {
  /**
   * Asks to move the account to a new address. Resolves with nothing (204).
   *
   * Nothing changes until `confirmEmailChange` receives the token mailed to `newEmail`.
   */
  requestEmailChange(input: RequestEmailChangeInput): Promise<void>
  /**
   * Confirms an address change with the 64-character token mailed to the new address. Resolves with
   * nothing (204).
   *
   * @param input - The token from the mail.
   */
  confirmEmailChange(input: { token: string }): Promise<void>
  /**
   * Reads the address change this account has asked for and not yet confirmed.
   *
   * @returns The pending change, or `null` when none is held. Nothing pending is an answer, not an
   *   error.
   */
  getPendingEmailChange(): Promise<PendingEmailChange | null>
  /**
   * Deletes the signed-in account. Resolves with nothing (204).
   *
   * @param input - `password`, for an account that has one; an OAuth-only account sends none.
   */
  deleteAccount(input?: { password?: string }): Promise<void>
}

/**
 * Creates the typed account client.
 *
 * Pass the same configuration as `createAuthClient`, `authFetch` included when the two should share
 * one refresh logic.
 *
 * @param config - The client configuration, as for `createAuthClient`.
 * @returns The account calls.
 */
export function createAccountClient(config: AuthClientConfig): AccountClient {
  const { authFetch, url } = resolveTransport(config)
  const send = async (path: string, body: unknown): Promise<void> =>
    expectNoContent(await authFetch(url(path), { method: 'POST', body: JSON.stringify(body) }))
  return {
    requestEmailChange: (input) => send(AUTH_EMAIL_CHANGE_ROUTES.request, input),
    confirmEmailChange: (input) => send(AUTH_EMAIL_CHANGE_ROUTES.confirm, input),
    getPendingEmailChange: async () =>
      (
        await parseJsonOrThrow<{ pending: PendingEmailChange | null }>(
          await authFetch(url(AUTH_EMAIL_CHANGE_ROUTES.pending), { method: 'GET' })
        )
      ).pending,
    deleteAccount: (input) => send(AUTH_ACCOUNT_ROUTES.delete, { password: input?.password })
  }
}
