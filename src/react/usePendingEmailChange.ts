/**
 * `usePendingEmailChange()` — the signed-in account's pending address change, from a component.
 *
 * Layer: react. Loads the pending change when the account is signed in, and keeps what is shown equal
 * to what the server answered last, whether that answer came from a read, a cancel or a resend.
 * Call `refresh()` after `requestEmailChange`: the hook does not watch the request.
 */

import { useCallback, useContext, useEffect, useRef, useState, type MutableRefObject } from 'react'

import type { AccountClient } from '@bymax-one/nest-auth/client'
import type { PendingEmailChange } from '@bymax-one/nest-auth/shared'

import { accountKey } from './accountKey'
import { AuthContext } from './context'

/** The three calls the hook makes; a full {@link AccountClient} satisfies it. */
export type PendingEmailChangeClient = Pick<
  AccountClient,
  'getPendingEmailChange' | 'cancelEmailChange' | 'resendEmailChange'
>

/** What {@link usePendingEmailChange} returns. */
export interface UsePendingEmailChangeResult {
  /** The change waiting for confirmation; `null` when none is, and until the first load lands. */
  pending: PendingEmailChange | null
  /** `idle` while signed out, `loading` during a load, `error` when the last load failed, else `ready`. */
  status: 'idle' | 'loading' | 'ready' | 'error'
  /** Reads the pending change again. A failure sets `status` to `error` and does not throw. */
  refresh: () => Promise<void>
  /**
   * Withdraws the pending change. Resolves whether or not one was pending, and leaves `pending`
   * `null`. Rejects when the call fails, and then leaves `pending` as it was.
   */
  cancel: () => Promise<void>
  /**
   * Mails the pending address a new link and shows the change as the server now holds it. Rejects
   * when the call is refused (no pending change, the interval, the ceiling) and leaves `pending`
   * as it was.
   *
   * @returns The pending change after the resend.
   */
  resend: () => Promise<PendingEmailChange>
}

/** Which account and client the live hook state belongs to; nothing before the first effect or after unmount. */
interface Owner {
  client: PendingEmailChangeClient | null
  accountId: string | null
}

const NO_OWNER: Owner = { client: null, accountId: null }

/** The status of an account that has not loaded: `idle` when nobody is signed in. */
function waiting(accountId: string | null): UsePendingEmailChangeResult['status'] {
  return accountId === null ? 'idle' : 'loading'
}

/** What {@link useOwnedChange} hands the hook: the visible state and the means to change it. */
interface OwnedChange extends Pick<UsePendingEmailChangeResult, 'pending' | 'status' | 'refresh'> {
  /** Shows `value` as the answer and ends every read in flight; nothing when the owner changed. */
  settle: (value: PendingEmailChange | null) => void
}

/** The owner the effect last bound, and whether it is still this render's client and account. */
function useLiveOwner(
  client: PendingEmailChangeClient,
  accountId: string | null
): { live: MutableRefObject<Owner>; isLive: () => boolean } {
  const live = useRef<Owner>(NO_OWNER)
  const isLive = useCallback(
    (): boolean => live.current.client === client && live.current.accountId === accountId,
    [client, accountId]
  )
  return { live, isLive }
}

/** The state of one account's pending change and the single read that fills it. */
function useOwnedChange(client: PendingEmailChangeClient, accountId: string | null): OwnedChange {
  const [pending, setPending] = useState<PendingEmailChange | null>(null)
  const [status, setStatus] = useState<UsePendingEmailChangeResult['status']>(waiting(accountId))
  const [owner, setOwner] = useState(accountId)
  const { live, isLive } = useLiveOwner(client, accountId)
  const reading = useRef<AbortController | null>(null)
  const settle = useCallback(
    (value: PendingEmailChange | null): void => {
      if (!isLive()) return
      reading.current?.abort()
      setPending(value)
      setStatus('ready')
    },
    [isLive]
  )
  const refresh = useCallback(async (): Promise<void> => {
    if (accountId === null || !isLive()) return
    reading.current?.abort()
    const mine = (reading.current = new AbortController())
    setStatus('loading')
    try {
      const read = await client.getPendingEmailChange({ signal: mine.signal })
      if (mine.signal.aborted) return
      setPending(read)
      setStatus('ready')
    } catch {
      if (!mine.signal.aborted) setStatus('error')
    }
  }, [client, accountId, isLive])

  useEffect((): (() => void) => {
    live.current = { client, accountId }
    setOwner(accountId)
    setPending(null)
    setStatus(waiting(accountId))
    void refresh()
    return (): void => {
      live.current = NO_OWNER
      reading.current?.abort()
    }
  }, [client, accountId, refresh])

  const current = owner === accountId
  return {
    pending: current ? pending : null,
    status: current ? status : waiting(accountId),
    settle,
    refresh
  }
}

/**
 * Reads, withdraws and resends the account's pending address change.
 *
 * What a call returns after the account or the client changed is dropped: it neither
 * updates the state nor requests another read. The read in flight is aborted when the hook
 * unmounts, when the account or the client changes, and when a newer read, a cancel or a resend
 * supersedes it, so an older answer never overwrites a newer one. A cancel or a resend is a write
 * and is not aborted: the server may already have acted on it, so it is allowed to finish and
 * only its effect on the screen is dropped.
 *
 * @param client - The account client from `createAccountClient`, built once outside the component.
 * @returns The pending change and the calls.
 * @throws {Error} When called outside an `<AuthProvider>`.
 */
export function usePendingEmailChange(
  client: PendingEmailChangeClient
): UsePendingEmailChangeResult {
  const ctx = useContext(AuthContext)
  if (ctx === null) {
    throw new Error('usePendingEmailChange must be called within an <AuthProvider>.')
  }
  const { pending, status, settle, refresh } = useOwnedChange(client, accountKey(ctx.user))

  const cancel = useCallback<UsePendingEmailChangeResult['cancel']>(async () => {
    await client.cancelEmailChange()
    settle(null)
  }, [client, settle])

  const resend = useCallback<UsePendingEmailChangeResult['resend']>(async () => {
    const { pending: held } = await client.resendEmailChange()
    settle(held)
    return held
  }, [client, settle])

  return { pending, status, refresh, cancel, resend }
}
