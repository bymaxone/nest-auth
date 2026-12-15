/**
 * Typed calls to manage the signed-in account's TOTP second factor.
 *
 * Layer: client. Separate from `createAuthClient` so a frontend with no MFA screen ships none of it.
 * The sign-in challenge is `AuthClient.mfaChallenge`, not here.
 */

import { AUTH_MFA_ROUTES } from '@bymax-one/nest-auth/shared'

import type { MfaSetupClient } from './clientTypes'
import {
  type AuthClientConfig,
  expectNoContent,
  parseJsonOrThrow,
  resolveTransport
} from './createAuthClient'

/** Options of a read-like MFA call. */
export interface MfaRequestInit {
  /** Aborting it cancels the request. */
  signal?: AbortSignal
}

/** The MFA management calls of the typed client. */
export interface MfaClient {
  /**
   * Starts TOTP enrollment and returns the secret, the QR URI and the recovery codes.
   *
   * Show them once: nothing returns them again, and they belong in no storage.
   *
   * @param input - `password`, for a deployment that re-asks it before enrollment.
   * @param init - An aborted `signal` cancels the request.
   */
  setup(input?: { password?: string }, init?: MfaRequestInit): Promise<MfaSetupClient>
  /**
   * Finishes enrollment with the first valid 6-digit code. Resolves with nothing (204).
   *
   * The server ends every session of the account, this one too: sign in again afterwards.
   */
  verifyEnable(code: string): Promise<void>
  /**
   * Turns MFA off, proven with a fresh 6-digit code. Resolves with nothing (204).
   *
   * The server ends every session of the account, this one too.
   */
  disable(code: string): Promise<void>
  /**
   * Replaces the recovery codes, proven with a fresh 6-digit code, and returns the new ones.
   *
   * @param init - An aborted `signal` cancels the request.
   */
  regenerateRecoveryCodes(code: string, init?: MfaRequestInit): Promise<{ recoveryCodes: string[] }>
}

/**
 * Creates the typed MFA management client.
 *
 * Pass the same configuration as `createAuthClient`, `authFetch` included when the two should share
 * one refresh logic.
 *
 * @param config - The client configuration, as for `createAuthClient`.
 * @returns The MFA calls.
 */
export function createMfaClient(config: AuthClientConfig): MfaClient {
  const { authFetch, url } = resolveTransport(config)
  const send = (path: string, body: unknown, init?: MfaRequestInit): Promise<Response> =>
    authFetch(url(path), {
      method: 'POST',
      body: JSON.stringify(body),
      signal: init?.signal ?? null
    })
  return {
    setup: async (input, init) =>
      parseJsonOrThrow<MfaSetupClient>(
        await send(AUTH_MFA_ROUTES.setup, { password: input?.password }, init)
      ),
    verifyEnable: async (code) =>
      expectNoContent(await send(AUTH_MFA_ROUTES.verifyEnable, { code })),
    disable: async (code) => expectNoContent(await send(AUTH_MFA_ROUTES.disable, { code })),
    regenerateRecoveryCodes: async (code, init) =>
      parseJsonOrThrow<{ recoveryCodes: string[] }>(
        await send(AUTH_MFA_ROUTES.recoveryCodes, { code }, init)
      )
  }
}
