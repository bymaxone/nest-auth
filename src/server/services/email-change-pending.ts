/**
 * @fileoverview Reads the address change an account has pending, and removes the pair when it can no longer be confirmed.
 *
 * Kept apart from {@link EmailChangeService}'s actions: this is the read, and it is the one place that decides a pending change is stale.
 *
 * @layer Service
 */

import type { PendingEmailChange } from '../../shared/types/pending-email-change.types'
import { emailChangeRecordKey } from '../constants/email-change-keys'
import type { AuthUser, IUserRepository } from '../interfaces/user-repository.interface'
import type { AuthRedisService } from '../redis/auth-redis.service'
import { dropEmailChange, readIndexValue } from '../redis/email-change.script'
import type { EmailChangeIndex, EmailChangeIndexFields } from '../redis/email-change.script'
import { checked, pinned } from '../utils/settle'
import { isBoundToPassword, parseEmailChangeContext } from './email-change-record'
import type { EmailChangeContext } from './email-change-record'

/** How long after a mail another one may be requested, in milliseconds. */
export const EMAIL_CHANGE_RESEND_INTERVAL_MS = 60_000

/** How many mails one pending change may send, the first included. */
export const EMAIL_CHANGE_MAX_SENDS = 5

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

/** A pending change that can still be confirmed, with what an action on it needs. */
export interface LoadedPendingChange {
  /** The index value as stored, the compare value of every write against it. */
  rawIndex: string
  /** The index, read. */
  index: EmailChangeIndex
  /** The stored record the token names. */
  context: EmailChangeContext
  /** The account. */
  user: AuthUser
}

/**
 * The instant until which a pending change takes no further mail, or `null` when one is accepted now.
 *
 * One function for the field a read shows and the answer a refused resend gives, so the two cannot
 * disagree. After the last permitted mail the change is never resendable again, which is
 * `expiresAt`.
 *
 * @param index - The pending change's index.
 * @param now - The current time, in milliseconds.
 * @returns The instant, in milliseconds, or `null`.
 */
export function resendHeldUntil(
  index: Pick<EmailChangeIndex, 'sentCount' | 'lastSentAt' | 'expiresAt'>,
  now: number
): number | null {
  if (index.sentCount >= EMAIL_CHANGE_MAX_SENDS) return Date.parse(index.expiresAt)
  const heldBack = Date.parse(index.lastSentAt) + EMAIL_CHANGE_RESEND_INTERVAL_MS
  return heldBack > now ? heldBack : null
}

/**
 * How many whole seconds a refused resend must wait, rounded up and never below one, or `null` when
 * the resend is accepted now. Derived from {@link resendHeldUntil}, as the `resendAvailableAt` a
 * read shows is, so the header and the field cannot disagree.
 *
 * @param index - The pending change's index.
 * @param now - The current time, in milliseconds.
 * @returns The seconds, or `null`.
 */
export function resendRetryAfterSeconds(
  index: Pick<EmailChangeIndex, 'sentCount' | 'lastSentAt' | 'expiresAt'>,
  now: number
): number | null {
  const heldUntil = resendHeldUntil(index, now)
  return heldUntil === null ? null : Math.max(1, Math.ceil((heldUntil - now) / 1_000))
}

/**
 * What an account screen shows of a pending change.
 *
 * @param change - What the index states: the address, the instants and the send count.
 * @param now - The current time, in milliseconds.
 * @returns The change. It never carries the token or its digest.
 */
export function toPendingChange(change: EmailChangeIndexFields, now: number): PendingEmailChange {
  const heldUntil = resendHeldUntil(change, now)
  return checked({
    newEmail: change.newEmail,
    requestedAt: change.requestedAt,
    expiresAt: change.expiresAt,
    resendAvailableAt: heldUntil === null ? null : new Date(heldUntil).toISOString()
  })
}

/**
 * Loads the pending change the index names, when it can still be confirmed.
 *
 * A pair that cannot be confirmed is removed rather than returned: the record is gone (the index
 * outlived it), the account is gone, or its password changed since the token was minted. The
 * removal is a compare-and-delete against the index as it was read, so a request that replaced it
 * meanwhile keeps its own.
 *
 * @param read - The store, the accounts and who is asking.
 * @returns The change with its stored values, or `null`.
 */
export async function loadPendingChange(
  read: PendingChangeRead
): Promise<LoadedPendingChange | null> {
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
  return checked({ rawIndex, index, context, user })
}

/**
 * Reads the pending change the index names.
 *
 * @param read - The store, the accounts and who is asking.
 * @returns The change, or `null`. It never carries the token or its digest.
 */
export async function readPendingChange(
  read: PendingChangeRead
): Promise<PendingEmailChange | null> {
  const loaded = await pinned(loadPendingChange(read))
  if (loaded === null) return null
  return checked(
    toPendingChange({ ...loaded.index, newEmail: loaded.context.newEmail }, Date.now())
  )
}
