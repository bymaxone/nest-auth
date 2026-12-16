/**
 * Typed calls to invite someone to the application, withdraw an invitation and accept one.
 *
 * Layer: client. Separate from `createAuthClient` so a frontend with no invitation screen ships
 * none of it. The routes exist only when the server mounts `controllers.invitations`.
 */

import { type AuthResult, AUTH_INVITATION_ROUTES } from '@bymax-one/nest-auth/shared'

import {
  type AuthClientConfig,
  expectNoContent,
  parseJsonOrThrow,
  resolveTransport
} from './createAuthClient'

/** What {@link InvitationClient.invite} sends. */
export interface InviteInput {
  /** The address to invite. */
  email: string
  /** The role the invitee receives on accepting. */
  role: string
  /** The name shown in the invitation mail, when the deployment sets one per invitation. */
  tenantName?: string
}

/** What {@link InvitationClient.accept} sends. */
export interface AcceptInvitationInput {
  /** The 64-character token from the invitation mail. */
  token: string
  /** The invitee's display name. */
  name: string
  /** The password of the new account. */
  password: string
}

/** The invitation calls of the typed client. */
export interface InvitationClient {
  /** Invites an address with a role. Resolves with nothing (204); needs an admin session. */
  invite(input: InviteInput): Promise<void>
  /** Withdraws a pending invitation. Resolves with nothing (204); needs an admin session. */
  revoke(input: { email: string }): Promise<void>
  /**
   * Accepts an invitation, creating the account and signing it in.
   *
   * @returns The new session, delivered as the server's `tokenDelivery` says.
   */
  accept(input: AcceptInvitationInput): Promise<AuthResult>
}

/**
 * Creates the typed invitation client.
 *
 * Pass the same configuration as `createAuthClient`, `authFetch` included when the two should share
 * one refresh logic.
 *
 * @param config - The client configuration, as for `createAuthClient`.
 * @returns The invitation calls.
 */
export function createInvitationClient(config: AuthClientConfig): InvitationClient {
  const { authFetch, url } = resolveTransport(config)
  const send = (path: string, body: unknown): Promise<Response> =>
    authFetch(url(path), { method: 'POST', body: JSON.stringify(body) })
  return {
    invite: async (input) => expectNoContent(await send(AUTH_INVITATION_ROUTES.create, input)),
    revoke: async (input) => expectNoContent(await send(AUTH_INVITATION_ROUTES.revoke, input)),
    accept: async (input) =>
      parseJsonOrThrow<AuthResult>(await send(AUTH_INVITATION_ROUTES.accept, input))
  }
}
