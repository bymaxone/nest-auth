/**
 * @fileoverview The removal of the dashboard sessions the session limit pushed out.
 *
 * @layer Utility
 */

import type { Logger } from '@nestjs/common'

import type {
  HookContext,
  IAuthHooks,
  SessionsRevokedEvent
} from '../interfaces/auth-hooks.interface'
import { logEvent } from '../observability/log-event'
import type { AuthRedisService } from '../redis/auth-redis.service'
import type { AuthEventsRecorder } from '../services/auth-events.recorder'
import { describeChannelStatus } from './describe-error'
import { throwIfRequestCut } from './request-deadline'
import { runDetached } from './run-detached'
import { endSignIn } from './session-access'
import {
  announceSessionsRevoked,
  recordSessionsRevoked,
  type RevocationRefusal
} from './session-revocation'
import { checked, pinned } from './settle'
import { raiseFirst, settleWrites } from './settle-writes'

/** The store operations an eviction needs. */
export type EvictionStore = Pick<
  AuthRedisService,
  'del' | 'srem' | 'setRevocation' | 'smembers' | 'readSessionOwner' | 'revokeFamily'
>

/** The account and the request an eviction pass is made for, and the account's session index. */
export interface EvictionRequest {
  userId: string
  tenantId: string
  ip: string
  userAgent: string
  index: string
  /** How many sessions the account may keep. */
  limit: number
  /** The resolved JWT options; the access lifetime bounds how long an ended session's entry lives. */
  jwt: { accessExpiresIn: string }
}

/**
 * What `onSessionEvicted` receives beside the account and the session.
 *
 * Names the account as well as the request. An eviction context must carry tenant-qualified
 * identity: a repository id is unique only within a tenant, so a consumer disconnecting sockets on
 * a bare id reaches another tenant's user. Both values are part of the request, so there is nothing
 * to look up.
 */
function evictionContext({
  userId,
  tenantId,
  ip,
  userAgent
}: Omit<EvictionRequest, 'index' | 'limit' | 'jwt'>): HookContext {
  return { plane: 'dashboard', userId, tenantId, ip, userAgent, sanitizedHeaders: {} }
}

/**
 * Removes one evicted session and ends its sign-in. `onRemoved` is given its hash once the refresh
 * token is deleted, and the hashes of the sign-in once that is ended; the writes after the delete
 * are all attempted, and the first failure is raised.
 */
async function removeEvicted(
  redis: EvictionStore,
  { index, jwt }: Pick<EvictionRequest, 'index' | 'jwt'>,
  { member, memberHash }: { member: string; memberHash: string },
  onRemoved: (sessionHashes: string[]) => void
): Promise<void> {
  const { familyId } = await pinned(redis.readSessionOwner(`rt:${memberHash}`))
  throwIfRequestCut()
  await pinned(redis.del(`rt:${memberHash}`))
  onRemoved([memberHash])
  const endAccess = (): Promise<void> =>
    endSignIn(redis, 'dashboard', familyId, jwt.accessExpiresIn, onRemoved)
  raiseFirst(
    await pinned(
      settleWrites([
        endAccess,
        (): Promise<unknown> => redis.srem(index, member),
        (): Promise<unknown> => redis.del(`sd:${memberHash}`)
      ])
    )
  )
}

/**
 * Whether the index still holds more sessions than the limit, leaving out those this pass removed:
 * a refused `SREM` leaves one listed.
 */
async function isOverLimit(
  redis: EvictionStore,
  { index, limit }: Pick<EvictionRequest, 'index' | 'limit'>,
  removed: ReadonlySet<string>
): Promise<boolean> {
  const members = await pinned(redis.smembers(index))
  const live = members.filter(
    (member) => member.startsWith('rt:') && !removed.has(member.slice('rt:'.length))
  )
  return checked(live.length > limit)
}

/** Fires `onSessionEvicted` for one session, fire-and-forget: its errors must not propagate. */
function fireEvicted(
  hooks: IAuthHooks | null,
  logger: Logger,
  context: HookContext,
  { userId, hash }: { userId: string; hash: string }
): void {
  if (!hooks?.onSessionEvicted) return
  const onSessionEvicted = hooks.onSessionEvicted.bind(hooks)
  runDetached(logger, () => onSessionEvicted(userId, hash, context), 'onSessionEvicted')
}

/**
 * Announces, once, every session whose refresh token the pass deleted, and stores its row.
 *
 * @returns The refusal of the event store, for the caller to raise once nothing else is in flight.
 */
async function announceEvicted(
  hooks: IAuthHooks | null,
  logger: Logger,
  events: AuthEventsRecorder | null,
  { userId, tenantId, ip, userAgent }: Omit<EvictionRequest, 'index' | 'limit' | 'jwt'>,
  evicted: ReadonlySet<string>
): Promise<RevocationRefusal | undefined> {
  if (evicted.size === 0) return undefined
  const event: SessionsRevokedEvent = {
    userId,
    tenantId,
    plane: 'dashboard',
    reason: 'session_evicted',
    sessionIds: [...evicted]
  }
  announceSessionsRevoked(hooks, logger, event)
  return checked(await pinned(recordSessionsRevoked(events, event, { ip, userAgent })))
}

/**
 * Removes the sessions the limit pushed out. Ending one can remove others of its sign-in, and a
 * sibling can rotate meanwhile, so after a removal the index is read again before a further chosen
 * session is ended: none is once the account is within the limit, nor one whose read fails. One
 * already removed with an earlier sign-in is still reported as evicted, without a read. A chosen
 * session whose writes are all accepted fires `onSessionEvicted`; the pass then fires
 * `onSessionsRevoked` once, naming every session whose refresh token was deleted, the other
 * sessions of its sign-in included, and stores its `sessions_revoked` row.
 *
 * A removal that fails is logged and never raised. The event store's refusal of the row is
 * returned, not raised, so it can never replace an error already in flight; the caller raises it.
 */
export async function evictSessions(
  redis: EvictionStore,
  hooks: IAuthHooks | null,
  logger: Logger,
  { userId, tenantId, ip, userAgent, index, limit, jwt }: EvictionRequest,
  toEvict: ReadonlyArray<{ member: string; memberHash: string }>,
  events: AuthEventsRecorder | null = null
): Promise<RevocationRefusal | undefined> {
  const context = evictionContext({ userId, tenantId, ip, userAgent })

  const evicted = new Set<string>()
  let refusal: RevocationRefusal | undefined
  try {
    for (const entry of toEvict) {
      throwIfRequestCut()
      try {
        const unsettled = evicted.size > 0 && !evicted.has(entry.memberHash)
        if (unsettled && !(await pinned(isOverLimit(redis, { index, limit }, evicted)))) continue
        // Best-effort eviction: partial Redis failures leave stale keys that expire via TTL.
        // The new session is already committed at this point — a mid-eviction failure
        // MUST NOT propagate back to createSession callers.
        await pinned(
          removeEvicted(redis, { index, jwt }, entry, (sessionHashes) => {
            for (const hash of sessionHashes) evicted.add(hash)
          })
        )
      } catch (err: unknown) {
        throwIfRequestCut()
        logEvent(logger, 'AUTH_SESSION_EVICTION_FAILED', {
          detail: describeChannelStatus(err)
        })
        continue
      }

      fireEvicted(hooks, logger, context, { userId, hash: entry.memberHash })
    }
  } finally {
    refusal = await pinned(
      announceEvicted(hooks, logger, events, { userId, tenantId, ip, userAgent }, evicted)
    )
  }
  return checked(refusal)
}
