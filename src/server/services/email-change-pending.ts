/**
 * @fileoverview Reads the address change an account has pending, and removes the pair when it can no longer be confirmed.
 *
 * Kept apart from {@link EmailChangeService}'s actions: this is the read, and it is the one place that decides a pending change is stale.
 *
 * @layer Service
 */

import type { PendingEmailChange } from '../../shared/types/pending-email-change.types'
import { emailChangeRecordKey } from '../constants/email-change-keys'
import type { IUserRepository } from '../interfaces/user-repository.interface'
import type { AuthRedisService } from '../redis/auth-redis.service'
import { dropEmailChange, readIndexValue } from '../redis/email-change.script'
import { checked, pinned } from '../utils/settle'
import { isBoundToPassword, parseEmailChangeContext } from './email-change-record'

/** How long after a mail another one may be requested, in milliseconds. */
export const EMAIL_CHANGE_RESEND_INTERVAL_MS = 60_000

/** What a read needs. */
export interface PendingChangeRead {
  /** The store holding the record and the index. */
  redis: AuthRedisService
  /** The host's accounts. */
  userRepo: IUserRepository
  /** The account index key. */
  indexKey: string
  /** The caller, from their own claims. */
  userId: string
  /** The caller's tenant, from the same claims. */
  tenantId: string
}

/**
 * Reads the pending change the index names.
 *
 * A pair that cannot be confirmed is removed rather than shown: the record is gone (the index
 * outlived it), the account is gone, or its password changed since the token was minted. The
 * removal is a compare-and-delete against the index as it was read, so a request that replaced it
 * meanwhile keeps its own.
 *
 * @param read - The store, the accounts and who is asking.
 * @returns The change, or `null`. It never carries the token or its digest.
 */
export async function readPendingChange(
  read: PendingChangeRead
): Promise<PendingEmailChange | null> {
  const { redis, userRepo, indexKey, userId, tenantId } = read
  const rawIndex = await pinned(redis.get(indexKey))
  if (rawIndex === null) return null
  const index = readIndexValue(rawIndex)
  // A value that names no token is no change; the next request writes over it.
  if (index === null) return null

  const stale = (): Promise<boolean> =>
    dropEmailChange(redis, { tokenHash: index.tokenHash, indexKey, rawIndex })
  const record = await pinned(redis.get(emailChangeRecordKey(index.tokenHash)))
  const context = record === null ? null : parseEmailChangeContext(record)
  if (context === null) {
    await pinned(stale())
    return null
  }
  const user = await pinned(userRepo.findById({ id: userId, tenantId }))
  if (!user || !isBoundToPassword(context, user)) {
    await pinned(stale())
    return null
  }

  const heldBack = Date.parse(index.lastSentAt) + EMAIL_CHANGE_RESEND_INTERVAL_MS
  return checked({
    newEmail: context.newEmail,
    requestedAt: index.requestedAt,
    expiresAt: index.expiresAt,
    resendAvailableAt: heldBack > Date.now() ? new Date(heldBack).toISOString() : null
  })
}
