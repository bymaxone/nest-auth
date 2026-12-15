/**
 * Typed calls to list and end the signed-in account's sessions.
 *
 * Layer: client. Separate from `createAuthClient` so a frontend with no session screen ships none of
 * it. The routes exist only when the server mounts `controllers.sessions`.
 */

import { AUTH_SESSION_ROUTES, fillRoute } from '@bymax-one/nest-auth/shared'

import type { SessionClient } from './clientTypes'
import {
  type AuthClientConfig,
  expectNoContent,
  parseJsonOrThrow,
  resolveTransport
} from './createAuthClient'

/** What a read can be given besides its parameters. */
export interface SessionsRequestInit {
  /** Aborts the request when it aborts. */
  signal?: AbortSignal
}

/** The session calls of the typed client. */
export interface SessionsClient {
  /**
   * Lists every live session of the account, the current one flagged `isCurrent`.
   *
   * @param init - An aborted `signal` cancels the request.
   */
  list(init?: SessionsRequestInit): Promise<SessionClient[]>
  /**
   * Ends one other session. Resolves with nothing (204).
   *
   * @param sessionHash - The 64-character lowercase-hex `sessionHash` of a listed session. Not its
   *   `id`, which is the display prefix: anything else rejects with a `TypeError` before a request
   *   is sent. The hash is a handle, not a credential: it cannot be turned
   *   back into the refresh token.
   */
  revoke(sessionHash: string): Promise<void>
  /**
   * Ends every session but this one. Resolves with nothing (204).
   *
   * @param refreshToken - The current session's refresh token, under bearer delivery only: the server
   *   needs it to know which session to keep. Cookie delivery sends none.
   */
  revokeOthers(refreshToken?: string): Promise<void>
}

/** The shape the server accepts for a session handle: 64 lowercase hex characters. */
const SESSION_HASH = /^[0-9a-f]{64}$/

/**
 * Creates the typed sessions client.
 *
 * Pass the same configuration as `createAuthClient`, `authFetch` included when the two should share
 * one refresh logic.
 *
 * @param config - The client configuration, as for `createAuthClient`.
 * @returns The session calls.
 */
export function createSessionsClient(config: AuthClientConfig): SessionsClient {
  const { authFetch, url } = resolveTransport(config)
  return {
    list: async (init) =>
      parseJsonOrThrow<SessionClient[]>(
        await authFetch(url(AUTH_SESSION_ROUTES.list), {
          method: 'GET',
          signal: init?.signal ?? null
        })
      ),
    revoke: async (sessionHash): Promise<void> => {
      if (!SESSION_HASH.test(sessionHash)) {
        throw new TypeError('revoke takes the full 64-character sessionHash, not the display id.')
      }
      return expectNoContent(
        await authFetch(url(fillRoute(AUTH_SESSION_ROUTES.revokeOne, { id: sessionHash })), {
          method: 'DELETE'
        })
      )
    },
    revokeOthers: async (refreshToken) =>
      expectNoContent(
        await authFetch(url(AUTH_SESSION_ROUTES.revokeAll), {
          method: 'POST',
          body: JSON.stringify({ refreshToken })
        })
      )
  }
}
