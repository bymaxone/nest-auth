/**
 * @fileoverview Who a logout belongs to, read from what the store kept for the presented token.
 *
 * @layer Utility
 */

import { logoutPendingKey } from '../constants/logout-pending'
import { sessionId } from '../constants/session-id'
import type { AuthRedisService } from '../redis/auth-redis.service'
import { readFamily, type SessionOwner } from '../redis/session-records'
import { checked, pinned } from './settle'

/** The reads that name an owner. */
type OwnerStore = Pick<AuthRedisService, 'get' | 'readSessionOwner' | 'smembers'>

/** The owner a logout acts for. */
export interface LogoutOwner extends SessionOwner {
  /**
   * Whether the owner came from the stored sessions, as opposed to the marker of an earlier
   * attempt. Only then is there anything left for a marker to be written from.
   */
  readonly fromSession: boolean
  /**
   * The refusal of a read that would have named the sign-in or its account, empty when none was
   * refused. The logout then ends what access it can name, leaves the sign-in for a repeat to read
   * its owner from, and raises it.
   */
  readonly unread: readonly unknown[]
}

/**
 * Reads the owner of a logout: from the live session of the presented token, else from the marker an
 * earlier attempt left, else from the sign-in the token belonged to before it was rotated.
 *
 * The last one matters because a client can sign out with a token it has already exchanged, and
 * the session the exchange produced would stay live. Whoever holds such a token can already end the
 * sign-in by presenting it for a refresh, so ending it here grants nothing new.
 *
 * @param redis - The store.
 * @param plane - The plane of the logout.
 * @param tokenHash - The SHA-256 of the presented refresh token.
 * @returns The owner. `userId` is `''` when nothing names an account; a `familyId` can still be
 *   present then, for a rotated token whose sign-in has no readable session.
 * @throws When the session or the marker of the presented token cannot be read.
 */
export async function readLogoutOwner(
  redis: OwnerStore,
  plane: 'dashboard' | 'platform',
  tokenHash: string
): Promise<LogoutOwner> {
  const live = plane === 'dashboard' ? 'rt' : 'prt'
  const session = await pinned(redis.readSessionOwner(`${live}:${tokenHash}`))
  if (session.userId !== '') return checked({ ...session, fromSession: true, unread: [] })
  const marker = await pinned(redis.readSessionOwner(logoutPendingKey(plane, tokenHash)))
  if (marker.userId !== '') return checked({ ...marker, fromSession: false, unread: [] })
  const rotated = await pinned(readRotatedOwner(redis, plane, tokenHash))
  return checked({ ...rotated, fromSession: rotated.userId !== '' })
}

/**
 * Reads the sign-in a rotated token belonged to, through the marker its rotation planted, and the
 * account from a session that sign-in still holds.
 *
 * A refused read is returned and not raised: the access tokens still have to be ended.
 */
async function readRotatedOwner(
  redis: OwnerStore,
  plane: 'dashboard' | 'platform',
  tokenHash: string
): Promise<SessionOwner & Pick<LogoutOwner, 'unread'>> {
  const [consumed, family, live] =
    plane === 'dashboard' ? ['cf', 'fam', 'rt'] : ['pcf', 'pfam', 'prt']
  const ownerOf = async (members: string[]): Promise<SessionOwner> => {
    for (const member of members) {
      const owner = await pinned(redis.readSessionOwner(`${live}:${member}`))
      if (owner.userId !== '') return checked(owner)
    }
    return checked({ userId: '', tenantId: undefined })
  }
  let named: Pick<SessionOwner, 'familyId'> = {}
  try {
    const familyId = sessionId(await pinned(redis.get(`${consumed}:${tokenHash}`)))
    if (familyId === undefined) return checked({ userId: '', tenantId: undefined, unread: [] })
    named = { familyId }
    const { userId, tenantId } = await pinned(
      readFamily(() => redis.smembers(`${family}:${familyId}`), ownerOf)
    )
    return checked({ userId, tenantId, familyId, unread: [] })
  } catch (refused: unknown) {
    return checked({ ...named, userId: '', tenantId: undefined, unread: [refused] })
  }
}
