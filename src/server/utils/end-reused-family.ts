/**
 * @fileoverview What a replayed refresh token costs: its lineage is revoked and the host is told.
 *
 * @layer Utility
 */

import type { Logger } from '@nestjs/common'

import { AUTH_ERROR_CODES } from '../errors/auth-error-codes'
import { AuthException } from '../errors/auth-exception'
import type { IAuthHooks, SessionsRevokedEvent } from '../interfaces/auth-hooks.interface'
import { logEvent } from '../observability/log-event'
import { observed } from '../observability/observed-outcome'
import type { AuthRedisService } from '../redis/auth-redis.service'
import type { AuthEventsRecorder } from '../services/auth-events.recorder'
import { runDetached } from './run-detached'
import { createEmptyHookContext } from './sanitize-headers'
import { revokeSessionAccess } from './session-access'
import { announceSessionsRevoked, recordSessionsRevoked } from './session-revocation'
import { pinned } from './settle'
import { raiseFirst, settleWrites } from './settle-writes'

/** The family a replayed token belongs to, and who presented the token. */
export interface ReusedFamily {
  /** The identity plane the family belongs to. */
  kind: 'dashboard' | 'platform'
  /** The rotation outcome that found the replay. */
  outcome: { familyId: string }
  ip: string
  userAgent: string
}

/**
 * Emits {@link IAuthHooks.onRefreshTokenReuseDetected}, fire-and-forget.
 *
 * The owner is read from the stored session where it can be — a replay of a token whose live
 * key is already gone leaves nothing to read, and the hook is skipped rather than fired with
 * an empty identity that a consumer would have to guess about.
 *
 * **The context describes WHO PRESENTED the replayed token**, which is the whole reason a
 * consumer subscribes to this hook. `userId` says whose account the family belongs to; `ip` and
 * `userAgent` are the only description of the party holding the token that should not exist, so
 * a report carrying the first and not the second says a compromise happened and gives nothing
 * to act on.
 *
 * `sanitizedHeaders` stays empty and that is honest — the rotation path receives the address
 * and the agent, never the header map, so there is nothing to sanitize. Inventing one would be
 * worse than an empty object a consumer can see is empty.
 *
 * @returns The refusal of the event store when that is all that went wrong, for the caller to raise
 *   after it has marked the replay; `undefined` otherwise. Both rows, the `sessions_revoked` one and
 *   the reuse, are attempted, and the first refusal is the one returned. Any failure of the
 *   revocation itself is raised.
 */
export async function endReusedFamily(
  redis: Pick<AuthRedisService, 'revokeFamily' | 'setRevocation'>,
  hooks: IAuthHooks | null,
  logger: Logger,
  { accessExpiresIn }: { accessExpiresIn: string },
  { kind, outcome, ip, userAgent }: ReusedFamily,
  events: AuthEventsRecorder | null = null
): Promise<unknown> {
  const { familyId } = outcome
  const {
    ownerId: userId,
    tenantId,
    sessionHashes
  } = await pinned(
    kind === 'platform' ? redis.revokeFamily(familyId, 'platform') : redis.revokeFamily(familyId)
  )
  // Raised last: a replay finds the family marker again and repeats this write.
  const failures = await pinned(
    settleWrites([(): Promise<void> => revokeSessionAccess(redis, kind, familyId, accessExpiresIn)])
  )
  const revoked: SessionsRevokedEvent = {
    userId,
    ...(tenantId === undefined ? {} : { tenantId }),
    plane: kind,
    reason: 'refresh_reuse',
    ...(sessionHashes.length > 0 ? { sessionIds: sessionHashes } : {})
  }
  announceSessionsRevoked(hooks, logger, revoked)
  // Named on both planes: on the platform one this is the highest-privilege identity.
  logEvent(logger, 'AUTH_REFRESH_FAMILY_REVOKED', { plane: kind, familyId: outcome.familyId })
  announceReuse(hooks, logger, kind, { userId, familyId }, { ip, userAgent })
  const revokedRow = await pinned(
    recordSessionsRevoked(events, revoked, { ip, userAgent }, familyId)
  )
  const refused = await pinned(
    storeReuse(events, {
      type: 'refresh_token_reuse',
      plane: kind,
      tenantId: tenantId ?? '',
      userId: userId || null,
      ip,
      userAgent,
      sessionFamily: familyId
    })
  )
  // A revocation failure is raised alone, and the refusal is handed back only when none failed: the family is
  // then ended, so the caller still marks the replay it detected before raising the 503.
  raiseFirst(failures)
  return revokedRow ? revokedRow.refused : refused
}

/** The answer to a replayed token, marked as a reuse: the append's refusal from {@link endReusedFamily}, or the invalid-token one. */
export function reuseRefusal(refused: unknown): unknown {
  if (refused === undefined) {
    return observed('reuse_detected', new AuthException(AUTH_ERROR_CODES.REFRESH_TOKEN_INVALID))
  }
  return refused instanceof Error ? observed('reuse_detected', refused) : refused
}

/**
 * Records the reuse after the family is gone and the hook is told, when an owner was read: a replay
 * whose live key is already gone names no one, and stores nothing. A refused append in required
 * mode comes back as an error for the caller to raise once the revocation has been attempted, so it
 * never stops the revocation. A revocation failure is raised instead of it: the first failure is the
 * one that propagates, and the recorder has already logged the refused append.
 */
async function storeReuse(
  events: AuthEventsRecorder | null,
  input: Parameters<AuthEventsRecorder['settle']>[0]
): Promise<unknown> {
  if (!events || input.userId === null) return undefined
  try {
    await pinned(events.settle(input))
    return undefined
  } catch (error: unknown) {
    return error
  }
}

/**
 * Tells the host a replay happened, after the revocation, so a consumer that reacts by paging
 * someone is reacting to a lineage that is already dead. Skipped when no owner could be read.
 */
function announceReuse(
  hooks: IAuthHooks | null,
  logger: Logger,
  kind: 'dashboard' | 'platform',
  { userId, familyId }: { userId: string; familyId: string },
  { ip, userAgent }: { ip: string; userAgent: string }
): void {
  if (hooks?.onRefreshTokenReuseDetected && userId !== '') {
    const onReuse = hooks.onRefreshTokenReuseDetected.bind(hooks)
    const seen = { ...createEmptyHookContext(), plane: kind, ip, userAgent }
    runDetached(logger, () => onReuse({ userId, familyId }, seen), 'onRefreshTokenReuseDetected')
  }
}
