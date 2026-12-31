/**
 * @fileoverview The announcement every session revocation makes, and the revocation of every
 * session of an account that several flows share.
 *
 * @layer Utility
 */

import type { Logger } from '@nestjs/common'

import { AUTH_ERROR_CODES } from '../errors/auth-error-codes'
import { AuthException } from '../errors/auth-exception'
import type {
  IAuthHooks,
  SessionRevocationReason,
  SessionsRevokedEvent
} from '../interfaces/auth-hooks.interface'
import type { AuthRedisService } from '../redis/auth-redis.service'
import type { AuthEventsRecorder } from '../services/auth-events.recorder'
import { NO_REQUEST, type AccountEventClient } from './record-account-event'
import { runDetached } from './run-detached'
import { checked, pinned } from './settle'
import { settleWrites } from './settle-writes'

/**
 * Tells the host that sessions were revoked, through `onSessionsRevoked`, without awaiting it.
 *
 * Nothing the hook does reaches the caller. A platform event never carries a tenant, and an event
 * with no account is not sent: there is nobody to name.
 *
 * @param hooks - The host's hooks, if any.
 * @param logger - The logger of the calling service.
 * @param event - The revocation, after the store has deleted the sessions.
 */
export function announceSessionsRevoked(
  hooks: IAuthHooks | null,
  logger: Logger,
  event: SessionsRevokedEvent
): void {
  if (!hooks?.onSessionsRevoked || !event.userId) return

  const { userId, tenantId, plane, reason, sessionIds } = event
  const payload: SessionsRevokedEvent = { userId, plane, reason }
  if (plane === 'dashboard' && tenantId !== undefined) payload.tenantId = tenantId
  if (sessionIds !== undefined) payload.sessionIds = sessionIds

  const notify = hooks.onSessionsRevoked.bind(hooks)
  runDetached(logger, () => notify(payload), 'onSessionsRevoked')
}

/** The event store's refusal of a `sessions_revoked` row, handed back for the caller to raise after its later writes. */
export interface RevocationRefusal {
  readonly refused: unknown
}

/**
 * Stores the `sessions_revoked` row of one revocation, awaited, wherever the hook would be told.
 *
 * The row does not depend on the host having `onSessionsRevoked`, and an event with no account
 * gets none, as it gets no hook call. A refusal under `events.mode: 'required'` is returned, not
 * thrown: the sweep that precedes it sits in the middle of the caller's writes, and the caller
 * raises it with {@link raiseRefusal} once they have run.
 *
 * @param events - The recorder, or `null` when the event store is off.
 * @param event - The revocation, after the store has deleted the sessions.
 * @param client - The request's address and agent; empty when the call has no request.
 * @param sessionFamily - The family the site already knows, or `null`.
 * @returns The refusal, or `undefined` when the row was stored or none was due.
 */
export async function recordSessionsRevoked(
  events: AuthEventsRecorder | null,
  event: SessionsRevokedEvent,
  client: AccountEventClient = NO_REQUEST,
  sessionFamily: string | null = null
): Promise<RevocationRefusal | undefined> {
  if (!events || !event.userId) return undefined
  try {
    await pinned(
      events.settle({
        type: 'sessions_revoked',
        plane: event.plane,
        tenantId: event.plane === 'dashboard' ? (event.tenantId ?? '') : '',
        userId: event.userId,
        email: null,
        reason: event.reason,
        ip: client.ip,
        userAgent: client.userAgent,
        sessionFamily
      })
    )
    return checked(undefined)
  } catch (refused: unknown) {
    return checked({ refused })
  }
}

/**
 * Refuses a blank tenant before a sweep. It derives `dashboard:0::{userId}`, an index and an epoch
 * nobody writes, so both operations would succeed against them and a "sign out everywhere" would
 * read as done while every session and access token stayed valid.
 */
export function assertRevocableTenant(tenantId: string): void {
  if (tenantId !== '') return
  throw new AuthException(AUTH_ERROR_CODES.VALIDATION, [
    { field: 'tenantId', message: "tenantId is required to revoke a user's sessions" }
  ])
}

/** Raises the refusal a revocation handed back; call it after the writes that still have to run. */
export function raiseRefusal(refusal: RevocationRefusal | undefined): void {
  if (refusal) throw refusal.refused
}

/** The step that stores a revocation's row and raises the event store's refusal; run it after the later writes. */
export type RevocationRow = () => Promise<void>

/**
 * Advances an account's token epoch, deletes every refresh session of it and announces it.
 *
 * Both happen in one script. If it is refused, the plain epoch advance is still tried, because it
 * ends the access tokens already issued, and so is the removal of the sessions without the epoch,
 * because a store that never lets the epoch be written would otherwise leave every refresh token
 * alive. Each runs whatever the other did; nothing is announced or recorded, and the refusal
 * reaches the caller.
 *
 * Once the sessions are gone it announces and returns the step that stores the row. It stores
 * nothing itself: the caller runs the step after its own later writes, so an event store that hangs
 * or refuses never delays them, and a refusal of the row is raised by the step.
 *
 * @param redis - The store.
 * @param hooks - The host's hooks, if any.
 * @param logger - The logger of the calling service.
 * @param revocation - The account, its plane and why its sessions are ending.
 * @param events - The recorder, or `null` when the event store is off.
 * @param client - The request's address and agent; empty when the call has no request.
 * @returns The step that stores the `sessions_revoked` row and raises the event store's refusal.
 */
export async function revokeEverySession(
  redis: Pick<AuthRedisService, 'revokeSessionsAndBumpEpoch' | 'bumpUserTokenEpoch'>,
  hooks: IAuthHooks | null,
  logger: Logger,
  revocation: Omit<SessionsRevokedEvent, 'sessionIds'>,
  events: AuthEventsRecorder | null = null,
  client: AccountEventClient = NO_REQUEST
): Promise<RevocationRow> {
  const { userId, tenantId, plane } = revocation
  try {
    await pinned(redis.revokeSessionsAndBumpEpoch(userId, tenantId, plane))
  } catch (refused: unknown) {
    await pinned(
      settleWrites([
        (): Promise<unknown> => redis.bumpUserTokenEpoch(userId, tenantId, plane),
        (): Promise<unknown> =>
          redis.revokeSessionsAndBumpEpoch(userId, tenantId, plane, undefined, false)
      ])
    )
    throw refused
  }
  announceSessionsRevoked(hooks, logger, revocation)
  return checked(async (): Promise<void> => {
    raiseRefusal(await pinned(recordSessionsRevoked(events, revocation, client)))
  })
}

/**
 * Runs the revoke script that spares one session and, if the store refuses it, still tries the epoch
 * advance and the removal without the epoch, each whatever the other did, so a store that never lets
 * the epoch be written still ends the other devices' refresh tokens. The refusal is raised.
 *
 * @param redis - The store.
 * @param userId - The account.
 * @param tenantId - The tenant of the dashboard account; absent on the platform plane.
 * @param keptHash - The hash of the session to spare.
 * @param plane - Which identity plane the account belongs to.
 * @returns The script's answer: the epoch and the sessions removed, or `null` when the kept session is not indexed.
 */
export async function revokeSparingOne(
  redis: Pick<AuthRedisService, 'revokeSessionsAndBumpEpoch' | 'bumpUserTokenEpoch'>,
  userId: string,
  tenantId: string | undefined,
  keptHash: string,
  plane: 'dashboard' | 'platform' = 'dashboard'
): Promise<{ epoch: number; revoked: string[] } | null> {
  try {
    return checked(
      await pinned(redis.revokeSessionsAndBumpEpoch(userId, tenantId, plane, keptHash))
    )
  } catch (refused: unknown) {
    await pinned(
      settleWrites([
        (): Promise<unknown> => redis.bumpUserTokenEpoch(userId, tenantId, plane),
        (): Promise<unknown> =>
          redis.revokeSessionsAndBumpEpoch(userId, tenantId, plane, keptHash, false)
      ])
    )
    throw refused
  }
}

/** How many times the sweep that spares one session resolves it again after it was rotated away. */
const KEPT_SESSION_ATTEMPTS = 3

/** What {@link revokeOtherSessions} reads from the service that calls it. */
export interface OtherSessionsDeps {
  readonly redis: Pick<AuthRedisService, 'revokeSessionsAndBumpEpoch' | 'bumpUserTokenEpoch'>
  readonly hooks: IAuthHooks | null
  readonly logger: Logger
  readonly events: AuthEventsRecorder | null
  /** Names the live session to keep: the hash itself or its successor; refuses one that is neither. */
  readonly resolveKept: (sessionHash: string) => Promise<string>
}

/**
 * Ends every session of a dashboard account but the one `currentSessionHash` names, advances the
 * token epoch, announces it, and returns the step that stores the `sessions_revoked` row.
 *
 * The kept session can rotate between resolving it and the script, which then sees it gone and
 * writes nothing; it is resolved again on every attempt, which follows it to its successor. The
 * step stores the row the way {@link revokeEverySession}'s does, so the caller runs it after its
 * later writes.
 *
 * @param deps - See {@link OtherSessionsDeps}.
 * @param revocation - The account, the hash to keep and why the others are ending.
 * @returns The step that stores the row and raises the event store's refusal.
 * @throws {@link AuthException} `SESSION_NOT_FOUND` when the hash names no live session.
 */
export async function revokeOtherSessions(
  deps: OtherSessionsDeps,
  revocation: {
    userId: string
    tenantId: string
    currentSessionHash: string
    reason: SessionRevocationReason
    client?: AccountEventClient
  }
): Promise<RevocationRow> {
  const { userId, tenantId, currentSessionHash, reason, client } = revocation
  for (let attempt = 0; attempt < KEPT_SESSION_ATTEMPTS; attempt++) {
    const keptHash = await pinned(deps.resolveKept(currentSessionHash))
    const done = await pinned(revokeSparingOne(deps.redis, userId, tenantId, keptHash))
    if (done !== null) {
      const event: SessionsRevokedEvent = {
        userId,
        tenantId,
        reason,
        sessionIds: done.revoked,
        plane: 'dashboard'
      }
      announceSessionsRevoked(deps.hooks, deps.logger, event)
      return checked(async (): Promise<void> => {
        raiseRefusal(await pinned(recordSessionsRevoked(deps.events, event, client)))
      })
    }
  }
  throw new AuthException(AUTH_ERROR_CODES.SESSION_NOT_FOUND)
}
