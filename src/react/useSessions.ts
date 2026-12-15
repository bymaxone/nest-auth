/**
 * `useSessions()` — the signed-in account's live sessions, from a component.
 *
 * Layer: react. Loads the list when the account is signed in and reloads it after each revocation,
 * so what is shown is what the server holds.
 */

import { useCallback, useContext, useEffect, useRef, useState } from 'react'

import type { SessionClient, SessionsClient } from '@bymax-one/nest-auth/client'

import { accountKey } from './accountKey'
import { AuthContext } from './context'

/** What {@link useSessions} returns. */
export interface UseSessionsResult {
  /** The listed sessions; empty until the first load lands. */
  sessions: SessionClient[]
  /** `idle` while signed out, `loading` during a load, `error` when the last load failed, else `ready`. */
  status: 'idle' | 'loading' | 'ready' | 'error'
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

/** Which account and client the live hook state belongs to; nothing once the hook unmounts. */
interface Owner {
  client: SessionsClient | null
  accountId: string | null
}

const NO_OWNER: Owner = { client: null, accountId: null }

/** The status of an account that has not loaded: `idle` when nobody is signed in. */
function waiting(accountId: string | null): UseSessionsResult['status'] {
  return accountId === null ? 'idle' : 'loading'
}

/**
 * The list for one account: loads it when the account is signed in and drops it when the account
 * changes. The render that follows a change still holds the previous account's state until the
 * effect resets it, so that state is never returned: `owner` says whose it is.
 *
 * Each `refresh` is bound to the account and client it was created for, so a call made under a
 * previous account that finishes later neither requests a list nor applies one.
 */
function useAccountSessions(
  client: SessionsClient,
  accountId: string | null
): Pick<UseSessionsResult, 'sessions' | 'status' | 'refresh'> {
  const [sessions, setSessions] = useState<SessionClient[]>([])
  const [status, setStatus] = useState<UseSessionsResult['status']>(waiting(accountId))
  const [owner, setOwner] = useState(accountId)
  const live = useRef<Owner>(NO_OWNER)
  const controllerRef = useRef<AbortController | null>(null)

  const refresh = useCallback(async (): Promise<void> => {
    const isLive = (): boolean =>
      live.current.client === client && live.current.accountId === accountId
    if (!isLive()) return
    controllerRef.current?.abort()
    const controller = new AbortController()
    controllerRef.current = controller
    setStatus('loading')
    try {
      const list = await client.list({ signal: controller.signal })
      if (!isLive() || controller.signal.aborted) return
      setSessions(list)
      setStatus('ready')
    } catch {
      if (isLive() && !controller.signal.aborted) setStatus('error')
    }
  }, [client, accountId])

  useEffect((): (() => void) => {
    live.current = { client, accountId }
    setOwner(accountId)
    setSessions([])
    setStatus(waiting(accountId))
    if (accountId !== null) void refresh()
    return (): void => {
      live.current = NO_OWNER
      controllerRef.current?.abort()
      controllerRef.current = null
    }
  }, [client, accountId, refresh])

  const current = owner === accountId
  return {
    sessions: current ? sessions : [],
    status: current ? status : waiting(accountId),
    refresh
  }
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
  const { sessions, status, refresh } = useAccountSessions(client, accountKey(ctx.user))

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
