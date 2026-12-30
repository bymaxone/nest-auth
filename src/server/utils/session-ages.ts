/**
 * @fileoverview The reads and the cleanup the session limit needs around a new session: how old
 * each live session is, and the removal of a session that was stored but never handed out.
 *
 * @layer Utility
 */

import type { Logger } from '@nestjs/common'

import type { ResolvedOptions } from '../config/resolved-options'
import { logStore } from '../observability/log-event'
import type { AuthRedisService } from '../redis/auth-redis.service'
import { parseJson } from './captured-builtins'
import { endStoredSession } from './remove-session'
import { allOf, awaiting, checked, pinned } from './settle'

/** A live session and the creation time that ranks it. */
export interface SessionAge {
  member: string
  memberHash: string
  createdAt: number
}

/**
 * The creation time of a session, for ranking sessions by age.
 *
 * An absent record and one that is not a detail record both rank as `0`, the oldest: a state the
 * store reported, not a fault. A read the store fails propagates, because no age can be named.
 *
 * @param redis - The Redis service the detail record is read through.
 * @param memberHash - SHA-256 hash of the session's refresh token.
 */
async function readCreatedAt(redis: AuthRedisService, memberHash: string): Promise<number> {
  const raw = await pinned(redis.get(`sd:${memberHash}`))
  if (raw === null) return 0
  try {
    const parsed: unknown = parseJson(raw)
    // `null` and a scalar read no `createdAt`, and neither is a number: the record ranks as oldest.
    const stored = ((parsed ?? {}) as Record<string, unknown>)['createdAt']
    if (typeof stored === 'number') return stored
  } catch {
    // Parse error — ranks as oldest, like an absent record.
  }
  return 0
}

/**
 * Reads the creation time of every `rt:` member together; a failed read throws, after the reads
 * before it settled.
 */
export async function readSessionAges(
  redis: AuthRedisService,
  members: string[]
): Promise<SessionAge[]> {
  const read = allOf(
    members.map(async (member) =>
      checked({
        member,
        // member is "rt:{hash}" — extract just the hash portion.
        memberHash: member.slice(3),
        createdAt: await pinned(readCreatedAt(redis, member.slice(3)))
      })
    )
  )
  const ages = (await awaiting(read)).value
  return checked(ages)
}

/**
 * Ends the session `createSession` has just stored when the event store refused the eviction row,
 * with the removal the library already has. The session was never handed out, so the removal is
 * neither announced nor recorded; a removal that fails is logged and the caller still answers
 * the refusal.
 */
export async function endUnhanded(
  redis: AuthRedisService,
  options: ResolvedOptions,
  logger: Logger,
  userId: string,
  tenantId: string,
  sessionHash: string
): Promise<void> {
  try {
    await pinned(
      endStoredSession(
        redis,
        options,
        { userId, tenantId, sessionHash },
        async (): Promise<undefined> => undefined
      )
    )
  } catch (err: unknown) {
    logStore(logger, 'AUTH_STORE_FAILED', 'session_cleanup', err)
  }
}
