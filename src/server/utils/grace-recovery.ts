/**
 * @fileoverview What a grace recovery reads before the rotation script runs, and the write it ends
 * with.
 *
 * @layer Utility
 */

import type { Logger } from '@nestjs/common'

import { AUTH_ERROR_CODES } from '../errors/auth-error-codes'
import { AuthException } from '../errors/auth-exception'
import type { AuthRedisService } from '../redis/auth-redis.service'
import type { RecoveredSessionWrite } from '../redis/recover-grace-script'
import { parseRefreshSession } from './refresh-session'
import type { RefreshSession } from './refresh-session'
import { checked, pinned } from './settle'

/**
 * Writes the session recovered from a grace pointer.
 *
 * When the account's sessions were revoked while the recovery was in flight the write is
 * refused, and the grace pointer is already consumed, so there is nothing left to retry against —
 * which is the right end state: the revocation is what the caller must now obey.
 *
 * @throws {@link AuthException} `REFRESH_TOKEN_INVALID` when the write is refused.
 */
export async function admitRecovery(
  redis: Pick<AuthRedisService, 'writeRecoveredSession'>,
  record: RecoveredSessionWrite
): Promise<void> {
  if (!(await pinned(redis.writeRecoveredSession(record)))) {
    throw new AuthException(AUTH_ERROR_CODES.REFRESH_TOKEN_INVALID)
  }
}

/** The presented token a grace epoch is read for. */
export interface PresentedToken {
  /** The identity plane of the token. */
  plane: 'dashboard' | 'platform'
  /** SHA-256 of the token. */
  oldHash: string
}

/**
 * Reads the epoch of the account a grace pointer names, before the rotation script consumes it.
 * An account-wide revocation either removes the pointer first or advances the epoch above it.
 *
 * @param redis - The store the pointer is read from.
 * @param token - The presented token.
 * @param logger - Told of a pointer that holds no session record.
 * @param epochOf - Reads the stored epoch of the account a session names.
 * @returns The stored epoch; `0`, which any advanced epoch refuses, when there is no pointer.
 * @throws {@link AuthException} `REFRESH_TOKEN_INVALID` when the pointer holds no session record.
 */
export async function readGraceEpoch(
  redis: Pick<AuthRedisService, 'get'>,
  { plane, oldHash }: PresentedToken,
  logger: Logger,
  epochOf: (session: RefreshSession) => Promise<number>
): Promise<number> {
  const pointer = plane === 'platform' ? 'prp' : 'rp'
  const held = await pinned(redis.get(`${pointer}:${oldHash}`))
  if (held === null) return 0
  // `{successorHash}:{json}`, as the rotation script writes it.
  const session = parseRefreshSession(held.slice(held.indexOf(':') + 1), logger)
  return checked(await pinned(epochOf(session)))
}
