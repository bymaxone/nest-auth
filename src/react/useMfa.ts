/**
 * `useMfa()` — the signed-in account's second factor, from a component.
 *
 * Layer: react. Holds nothing secret: the secret, the QR URI and the recovery codes are returned to
 * the caller, who keeps them in its own component state for as long as the screen shows them, and
 * never reach context, storage or a log from here.
 */

import { useCallback, useContext, useEffect, useRef, useState } from 'react'

import type { MfaClient, MfaSetupClient } from '@bymax-one/nest-auth/client'
import type { AuthUserClient } from '@bymax-one/nest-auth/shared'

import { accountKey } from './accountKey'
import { AuthContext } from './context'

/** What {@link useMfa} returns. */
export interface UseMfaResult {
  /** Whether the signed-in account has MFA on. `false` when signed out. */
  isEnabled: boolean
  /** `pending` while one of the calls below is in flight. */
  status: 'idle' | 'pending'
  /** Starts enrollment. The result is the caller's to show once and drop. */
  setup: (input?: { password?: string }) => Promise<MfaSetupClient>
  /**
   * Finishes enrollment. The server then ends every session, so this clears the local one and the
   * status becomes `unauthenticated`: the caller sends the user to sign in again.
   */
  verifyEnable: (code: string) => Promise<void>
  /** Turns MFA off, with the same effect on the session as {@link UseMfaResult.verifyEnable}. */
  disable: (code: string) => Promise<void>
  /** Replaces the recovery codes. The session stays. The result is the caller's to show once. */
  regenerateRecoveryCodes: (code: string) => Promise<{ recoveryCodes: string[] }>
}

/** Counts the calls in flight, so overlapping calls keep `pending` true until the last one settles. */
function usePending(): {
  pending: number
  track: <T>(call: () => Promise<T>) => Promise<T>
} {
  const [pending, setPending] = useState(0)
  const [track] = useState(() => async <T>(call: () => Promise<T>): Promise<T> => {
    setPending((n) => n + 1)
    try {
      return await call()
    } finally {
      setPending((n) => n - 1)
    }
  })
  return { pending, track }
}

/**
 * Starts a guard for one call: `begin()` notes the signed-in account, and the function it returns
 * says whether that account is still the signed-in one.
 */
function useAccountGuard(user: AuthUserClient | null): () => () => boolean {
  const account = accountKey(user)
  const accountRef = useRef(account)
  useEffect(() => {
    accountRef.current = account
  }, [account])
  const [begin] = useState(() => (): (() => boolean) => {
    const origin = accountRef.current
    return () => accountRef.current === origin
  })
  return begin
}

/**
 * Manages the second factor of the signed-in account.
 *
 * @param client - The client from `createMfaClient`, built once outside the component.
 * @returns The state and the four calls.
 * @throws {Error} When called outside an `<AuthProvider>`.
 */
export function useMfa(client: MfaClient): UseMfaResult {
  const ctx = useContext(AuthContext)
  if (ctx === null) {
    throw new Error('useMfa must be called within an <AuthProvider>.')
  }
  const { endSession, user } = ctx
  const { pending, track } = usePending()
  const begin = useAccountGuard(user)

  const setup = useCallback<UseMfaResult['setup']>(
    (input) => track(() => client.setup(input)),
    [client, track]
  )
  const verifyEnable = useCallback<UseMfaResult['verifyEnable']>(
    (code) =>
      track(async () => {
        const sameAccount = begin()
        await client.verifyEnable(code)
        // The server ended the sessions of the account that asked; a different account signed in
        // meanwhile keeps its own.
        if (sameAccount()) endSession()
      }),
    [client, track, begin, endSession]
  )
  const disable = useCallback<UseMfaResult['disable']>(
    (code) =>
      track(async () => {
        const sameAccount = begin()
        await client.disable(code)
        // The server ended the sessions of the account that asked; a different account signed in
        // meanwhile keeps its own.
        if (sameAccount()) endSession()
      }),
    [client, track, begin, endSession]
  )
  const regenerateRecoveryCodes = useCallback<UseMfaResult['regenerateRecoveryCodes']>(
    (code) => track(() => client.regenerateRecoveryCodes(code)),
    [client, track]
  )

  return {
    isEnabled: user?.mfaEnabled === true,
    status: pending > 0 ? 'pending' : 'idle',
    setup,
    verifyEnable,
    disable,
    regenerateRecoveryCodes
  }
}
