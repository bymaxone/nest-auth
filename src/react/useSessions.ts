/**
 * `useSessions()` — the signed-in account's live sessions, from a component.
 *
 * Layer: react. Loads the list when the account is signed in and reloads it after each revocation,
 * so what is shown is what the server holds.
 */

import { useCallback, useContext, useEffect, useRef, useState } from 'react'

import type { SessionClient, SessionsClient } from '@bymax-one/nest-auth/client'

import { AuthContext } from './context'

/** What {@link useSessions} returns. */
export interface UseSessionsResult {
  /** The listed sessions; empty until the first load lands. */
  sessions: SessionClient[]
  /** `loading` during a load, `error` when the last load failed, else `ready`. */
  status: 'loading' | 'ready' | 'error'
  /** Reloads the list. A failure sets `status` to `error` and does not throw. */
  refresh: () => Promise<void>
  /** Ends one other session by its `sessionHash`, then reloads. Rejects when the call fails. */
  revoke: (sessionHash: string) => Promise<void>
  /**
   * Ends every other session, then reloads.
   *
   * @param refreshToken - Under bearer delivery only: the current session's refresh token.
   */
  revokeOthers: (refreshToken?: string) => Promise<void>
}

/**
 * Lists and ends the account's sessions.
 *
 * @param client - The client from `createSessionsClient`, built once outside the component.
 * @returns The sessions and the calls.
 * @throws {Error} When called outside an `<AuthProvider>`.
 */
export function useSessions(client: SessionsClient): UseSessionsResult {
  const ctx = useContext(AuthContext)
  if (ctx === null) {
    throw new Error('useSessions must be called within an <AuthProvider>.')
  }
  const signedIn = ctx.status === 'authenticated'
  const [sessions, setSessions] = useState<SessionClient[]>([])
  const [status, setStatus] = useState<UseSessionsResult['status']>('loading')
  const mounted = useRef(true)

  const refresh = useCallback(async (): Promise<void> => {
    setStatus('loading')
    try {
      const list = await client.list()
      if (!mounted.current) return
      setSessions(list)
      setStatus('ready')
    } catch {
      if (mounted.current) setStatus('error')
    }
  }, [client])

  useEffect((): (() => void) => {
    mounted.current = true
    if (signedIn) void refresh()
    return (): void => {
      mounted.current = false
    }
  }, [signedIn, refresh])

  const revoke = useCallback<UseSessionsResult['revoke']>(
    async (sessionHash) => {
      await client.revoke(sessionHash)
      await refresh()
    },
    [client, refresh]
  )
  const revokeOthers = useCallback<UseSessionsResult['revokeOthers']>(
    async (refreshToken) => {
      await client.revokeOthers(refreshToken)
      await refresh()
    },
    [client, refresh]
  )

  return { sessions, status, refresh, revoke, revokeOthers }
}
