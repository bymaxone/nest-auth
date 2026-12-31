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
  AUTH_PASSWORD_ROUTES,
  type AccountDeletionStatus,
  type PendingEmailChange,
  type WorkspaceResolution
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
  /**
   * The caller's current password, re-proven. Leave it out for an account that has none (it signed
   * up through a provider): that account proves itself by a recent real sign-in instead.
   */
  currentPassword?: string
}

/** What {@link AccountClient.setPassword} sends. */
export interface SetPasswordInput {
  /** The password the account should have, 8 to 128 characters. */
  newPassword: string
  /**
   * The refresh token of the current session, under bearer delivery.
   *
   * Sent only when given. Omitted under bearer delivery, the server cannot tell which session to
   * keep, so it ends every one of them, this one included. Cookie delivery needs none.
   */
  refreshToken?: string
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
   * Gives an account that has no password one, so it can sign in with its address as well as
   * through its provider. Resolves with nothing (204); every other session of the account ends.
   *
   * The caller must have signed in recently: a stale session is refused with 403
   * `auth.reauthentication_required`, and an account that already has a password with 409
   * `auth.password_already_set` (change it with `changePassword` instead). A deployment whose user
   * store cannot set a password conditionally answers 501 `auth.feature_not_configured`.
   *
   * @param input - The new password and, under bearer delivery, the current refresh token.
   */
  setPassword(input: SetPasswordInput): Promise<void>
  /**
   * Confirms an address change with the 64-character token mailed to the new address. Resolves with
   * nothing (204).
   *
   * @param input - The token from the mail.
   */
  confirmEmailChange(input: { token: string }): Promise<void>
  /**
   * Withdraws the pending address change. Resolves with nothing (204), whether or not one was
   * pending, so the answer says nothing about the account.
   */
  cancelEmailChange(): Promise<void>
  /**
   * Mails the pending change again, to the same address, with a new link; the earlier link stops
   * working. Resolves with the change as it now stands.
   *
   * Rejects with `429` (read `Retry-After`) inside the resend interval or after the fifth mail,
   * and with `404` when nothing is pending.
   */
  resendEmailChange(): Promise<{ pending: PendingEmailChange }>
  /**
   * Reads the address change this account has asked for and not yet confirmed.
   *
   * @param init - An aborted `signal` cancels the request.
   * @returns The pending change, or `null` when none is held. Nothing pending is an answer, not an
   *   error.
   */
  getPendingEmailChange(init?: { signal?: AbortSignal }): Promise<PendingEmailChange | null>
  /**
   * Reads what deleting the signed-in account would meet: whether a deletion is pending, the grace
   * period, and the workspaces the account solely owns, each of which refuses a deletion until it
   * is resolved.
   *
   * @param init - An aborted `signal` cancels the request.
   * @returns The status; `blockingWorkspaces` holds at most 100 entries.
   */
  getAccountDeletion(init?: { signal?: AbortSignal }): Promise<AccountDeletionStatus>
  /**
   * Deletes the signed-in account. With `accountDeletion.graceDays` at 0 it is deleted at once and
   * the call resolves with nothing (204); above 0 it is scheduled (202) and the call resolves with
   * the date the deletion becomes final unless it is cancelled before.
   *
   * @param input - `password`, for an account that has one; an OAuth-only account sends none.
   *   `workspaces` settles each workspace the caller solely owns: `transfer` hands it to `toUserId`,
   *   `delete` schedules its deletion. Every sole-owned workspace must be named, or the server
   *   answers 409 `auth.last_owner` and changes nothing.
   * @returns `{ deleteAfter }` (ISO 8601) when the deletion is scheduled; `undefined` when done.
   */
  deleteAccount(input?: {
    password?: string
    workspaces?: readonly WorkspaceResolution[]
  }): Promise<{ deleteAfter: string } | undefined>
  /**
   * Withdraws a scheduled deletion. The account holds no session, so it proves itself: address,
   * password and, for an account with a second factor, its code. Resolves with nothing (204),
   * also when nothing was scheduled.
   *
   * An account with no password cannot cancel here: it sets one through the password reset, which
   * works while the deletion is scheduled and opens no session, then calls this.
   *
   * @param input - The proof; `tenantId` only where the server's resolver asks for it.
   */
  cancelAccountDeletion(input: {
    email: string
    password: string
    mfaCode?: string
    tenantId?: string
  }): Promise<void>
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
  const cancel = async (path: string): Promise<void> =>
    expectNoContent(await authFetch(url(path), { method: 'DELETE' }))
  return {
    requestEmailChange: (input) => send(AUTH_EMAIL_CHANGE_ROUTES.request, input),
    setPassword: (input) => send(AUTH_PASSWORD_ROUTES.setPassword, input),
    confirmEmailChange: (input) => send(AUTH_EMAIL_CHANGE_ROUTES.confirm, input),
    cancelEmailChange: () => cancel(AUTH_EMAIL_CHANGE_ROUTES.cancel),
    resendEmailChange: async () =>
      parseJsonOrThrow<{ pending: PendingEmailChange }>(
        await authFetch(url(AUTH_EMAIL_CHANGE_ROUTES.resend), { method: 'POST' })
      ),
    getPendingEmailChange: async (init) =>
      (
        await parseJsonOrThrow<{ pending: PendingEmailChange | null }>(
          await authFetch(url(AUTH_EMAIL_CHANGE_ROUTES.pending), {
            method: 'GET',
            signal: init?.signal ?? null
          })
        )
      ).pending,
    getAccountDeletion: async (init) =>
      parseJsonOrThrow<AccountDeletionStatus>(
        await authFetch(url(AUTH_ACCOUNT_ROUTES.status), {
          method: 'GET',
          signal: init?.signal ?? null
        })
      ),
    deleteAccount: async (input): Promise<{ deleteAfter: string } | undefined> => {
      const response = await authFetch(url(AUTH_ACCOUNT_ROUTES.delete), {
        method: 'POST',
        body: JSON.stringify({ password: input?.password, workspaces: input?.workspaces })
      })
      // 202 carries the due date of a deletion that waits; 204 is one that happened at once.
      if (response.status !== 202) {
        await expectNoContent(response)
        return undefined
      }
      return parseJsonOrThrow<{ deleteAfter: string }>(response)
    },
    cancelAccountDeletion: (input) => send(AUTH_ACCOUNT_ROUTES.cancelDeletion, input)
  }
}
