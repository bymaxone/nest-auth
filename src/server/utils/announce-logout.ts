/**
 * @fileoverview What a dashboard logout tells the host.
 *
 * @layer Utility
 */

import type { Logger } from '@nestjs/common'

import type {
  HookContext,
  IAuthHooks,
  SessionsRevokedEvent
} from '../interfaces/auth-hooks.interface'
import type { AuthEventsRecorder } from '../services/auth-events.recorder'
import { runDetached } from './run-detached'
import { createEmptyHookContext } from './sanitize-headers'
import {
  announceSessionsRevoked,
  raiseRefusal,
  recordSessionsRevoked,
  type RevocationRefusal
} from './session-revocation'
import { checked, pinned } from './settle'
import { raiseFirst } from './settle-writes'

/** The session a logout ended. */
export interface EndedSession {
  /** The account that signed out; empty when the record named no owner. */
  userId: string
  /** The tenant from the session record, absent on a record that carries none. */
  tenantId: string | undefined
  /** The hash of the session that ended. */
  sessionHash: string
  /** The sign-in the session belonged to, when the record named one. */
  familyId?: string | undefined
}

/** What one `logout` call tells the host. */
export interface LogoutNotice {
  /** Waits for the session delete, and tells `onSessionsRevoked` if it removed the session. */
  after(removal: Promise<boolean>): Promise<void>
  /** Tells `onSessionsRevoked` what ending the sign-in removed, the others in their own event. */
  readonly signInEnded: (sessionHashes: string[]) => void
  /**
   * For a completed logout: tells `onSessionsRevoked` unless this call already did, then
   * `afterLogout` on the dashboard plane, then records the logout: detached in best-effort,
   * awaited in required, where a refused append answers after the hooks were told. It waits for
   * every `sessions_revoked` row started so far and raises the first refusal, the logout row's own
   * refusal ahead of the rows'.
   */
  completed(): Promise<void>
  /**
   * Waits for every `sessions_revoked` row started so far and raises the first refusal, for a
   * logout that is not announced. A row is stored when its firing happens, so a logout that ends
   * any other way must still wait for it. Call it after the last write: no write waits for a row.
   */
  settled(): Promise<void>
  /**
   * Runs `work`, the last writes of a logout; when it throws, waits for every row started so far
   * and then throws the same error, which a refused row never replaces.
   */
  guard<T>(work: () => Promise<T>): Promise<T>
}

/**
 * Builds the notice of one `logout` call. `onSessionsRevoked` is told as soon as the session is
 * gone, whether or not the other writes are accepted, and at most once per call; any other session
 * of the same sign-in is named in a second event. A completed logout
 * tells it even when the delete removed nothing, because a delete applied with its reply lost
 * leaves the retry nothing to remove. With no account named nothing fires.
 */
export function logoutNotice(
  hooks: IAuthHooks | null,
  logger: Logger,
  ended: EndedSession,
  plane: SessionsRevokedEvent['plane'] = 'dashboard',
  events: AuthEventsRecorder | null = null
): LogoutNotice {
  const { userId, tenantId, sessionHash } = ended
  let told = false
  const rows: Array<Promise<RevocationRefusal | undefined>> = []
  const announce = (sessionIds: string[]): void => {
    const event: SessionsRevokedEvent = {
      userId,
      ...(tenantId === undefined ? {} : { tenantId }),
      plane,
      reason: 'logout',
      sessionIds
    }
    announceSessionsRevoked(hooks, logger, event)
    rows.push(recordSessionsRevoked(events, event, undefined, ended.familyId || null))
  }
  const tell = (): void => {
    if (told) return
    told = true
    announce([sessionHash])
  }
  return {
    after: async (removal: Promise<boolean>): Promise<void> => {
      if (await pinned(removal)) tell()
    },
    signInEnded: (sessionHashes: string[]): void => {
      if (sessionHashes.includes(sessionHash)) tell()
      const rest = sessionHashes.filter((hash) => hash !== sessionHash)
      if (rest.length > 0) announce(rest)
    },
    completed: async (): Promise<void> => {
      tell()
      if (plane === 'dashboard') announceLogout(hooks, logger, ended)
      const own = await pinned(settleLogoutRow(events, plane, ended))
      const others = await pinned(refusalOfRows(rows))
      raiseRefusal(checked(own ?? others))
    },
    settled: async (): Promise<void> => {
      raiseRefusal(checked(await pinned(refusalOfRows(rows))))
    },
    guard: <T>(work: () => Promise<T>): Promise<T> => guardRows(rows, work)
  }
}

/** Waits for every row, none skipped once one is refused, and returns the first refusal in start order. */
async function refusalOfRows(
  rows: ReadonlyArray<Promise<RevocationRefusal | undefined>>
): Promise<RevocationRefusal | undefined> {
  let first: RevocationRefusal | undefined
  for (const row of rows) {
    const refusal = await pinned(row)
    first ??= refusal
  }
  return checked(first)
}

/** Runs `work`; when it throws, waits for every row and then throws the same error. */
async function guardRows<T>(
  rows: ReadonlyArray<Promise<RevocationRefusal | undefined>>,
  work: () => Promise<T>
): Promise<T> {
  try {
    return await pinned(work())
  } catch (error: unknown) {
    await pinned(refusalOfRows(rows))
    throw error
  }
}

/**
 * Ends a logout's last writes: raises the first of `failures`, else claims the pending marker, and
 * returns whether the logout is announced. Every row the notice started has settled before this
 * answers or throws, and a row's refusal never replaces an error raised here.
 *
 * @param notice - The call's notice.
 * @param failures - The failed writes, in order; the first is raised.
 * @param named - Whether the session or the marker named an account; without one nothing is claimed.
 * @param claim - Claims the marker; its answer is the result.
 */
export function closeLogout(
  notice: LogoutNotice,
  failures: readonly unknown[],
  named: boolean,
  claim: () => Promise<boolean>
): Promise<boolean> {
  return notice.guard(async () => {
    raiseFirst(failures)
    return named && (await pinned(claim()))
  })
}

/** Stores the `logout` row, returning the event store's refusal instead of raising it. */
async function settleLogoutRow(
  events: AuthEventsRecorder | null,
  plane: SessionsRevokedEvent['plane'],
  { userId, tenantId, familyId }: EndedSession
): Promise<RevocationRefusal | undefined> {
  if (!events) return undefined
  try {
    await pinned(
      events.settle({
        type: 'logout',
        plane,
        tenantId: tenantId ?? '',
        userId: userId || null,
        ip: '',
        userAgent: '',
        sessionFamily: familyId || null
      })
    )
  } catch (refused: unknown) {
    return checked({ refused })
  }
  return undefined
}

/**
 * Announces a completed logout through `afterLogout`, without awaiting it.
 *
 * The context names the account, because `logout` knows it — `readSessionOwner` returns both
 * fields and the session revoke is keyed on them. A consumer disconnecting live sockets must
 * match the tenant as well as the id, since a repository id is unique only within a tenant, so a
 * hook naming only the id cannot be acted on safely: acting on it would reach another tenant's
 * account.
 *
 * `ip` and `userAgent` stay empty because `logout` receives two tokens and no request, and an
 * invented value would be worse than an empty string a consumer can see is empty. `tenantId` is
 * omitted rather than set to `undefined` when the session record carries none, so its absence
 * reads as "the record did not say" rather than as a tenant literally named `undefined`.
 *
 * With no account named there is nobody to announce and nothing fires.
 */
function announceLogout(
  hooks: IAuthHooks | null,
  logger: Logger,
  { userId, tenantId }: EndedSession
): void {
  if (!hooks?.afterLogout || !userId) return

  const context: HookContext = { ...createEmptyHookContext(), plane: 'dashboard', userId }
  if (tenantId !== undefined) {
    context.tenantId = tenantId
  }

  // `runDetached` calls the hook inside its own `try`: `afterLogout` may be declared `void`, and a
  // synchronous throw must be logged, not escape into a `logout` whose Redis writes have completed.
  const afterLogout = hooks.afterLogout.bind(hooks)
  runDetached(logger, () => afterLogout(userId, context), 'afterLogout')
}
