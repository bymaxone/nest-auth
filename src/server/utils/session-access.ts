/**
 * @fileoverview The entry that ends the access tokens of one session: its key, how long it lives,
 * and the write.
 *
 * An access token is stateless and a refresh session does not know the `jti` of the tokens issued
 * from it, so ending one session writes an entry under the family id every one of them carries as
 * `sid`.
 *
 * @layer Utility
 */

import { durationToSeconds } from '../config/duration'
import { sessionId } from '../constants/session-id'
import type { AuthRedisService } from '../redis/auth-redis.service'
import { rethrowRefusal } from './object-prototype-guard'
import { pinned } from './settle'
import { settleWrites } from './settle-writes'

/** Seconds an entry outlives the access-token lifetime, for the clocks of two hosts. */
const CLOCK_MARGIN_SECONDS = 60

/** The identity plane a session belongs to. */
export type SessionPlane = 'dashboard' | 'platform'

/**
 * The key of the entry for one session: `rvs:{sid}`, or `prvs:{sid}` on the platform plane.
 *
 * @param plane - The plane the session belongs to.
 * @param sid - The refresh family id, in the shape {@link sessionId} accepts.
 * @returns The un-namespaced key.
 */
export function sessionRevocationKey(plane: SessionPlane, sid: string): string {
  return `${plane === 'dashboard' ? 'rvs' : 'prvs'}:${sid}`
}

/**
 * How long an entry lives: past the last access token that could carry its `sid`.
 *
 * @param accessExpiresIn - The resolved `jwt.accessExpiresIn` time span.
 * @returns A whole number of seconds.
 */
export function sessionRevocationTtlSeconds(accessExpiresIn: string): number {
  return Math.ceil(durationToSeconds(accessExpiresIn) ?? 0) + CLOCK_MARGIN_SECONDS
}

/**
 * Ends the access tokens of one session. A family id that no token can carry as `sid` — absent, as
 * on a record written before families existed, or malformed — writes nothing.
 *
 * @param redis - The store.
 * @param plane - The plane the session belongs to.
 * @param familyId - The family id read from the session's own record.
 * @param accessExpiresIn - The resolved `jwt.accessExpiresIn` time span.
 */
export async function revokeSessionAccess(
  redis: Pick<AuthRedisService, 'setRevocation'>,
  plane: SessionPlane,
  familyId: unknown,
  accessExpiresIn: string
): Promise<void> {
  const sid = sessionId(familyId)
  if (sid === undefined) return
  const ttl = sessionRevocationTtlSeconds(accessExpiresIn)
  await pinned(redis.setRevocation(sessionRevocationKey(plane, sid), '1', ttl))
}

/**
 * Ends one sign-in: every live refresh session of the family, and their access tokens.
 *
 * A grace-window recovery leaves two sessions under one family id, so the entry refuses the access
 * tokens of both. The entry is written even when the family removal is refused: it ends the access
 * tokens already issued, and the refusal reaches the caller, who has not ended the sign-in.
 *
 * @param redis - The store.
 * @param plane - The plane the sessions belong to.
 * @param familyId - The family id read from the record of the session being ended.
 * @param accessExpiresIn - The resolved `jwt.accessExpiresIn` time span.
 * @param removed - Told the hashes the family named, before the entry is written on its own, so a
 *   refused entry still reports them. Not called when `familyId` is not one a token could carry.
 * @param together - Writes the entry and removes the family in one script, entry first, so a
 *   refused entry leaves the sessions for a repeat to read.
 * @throws What the family removal raised, or else what the entry raised.
 */
export async function endSignIn(
  redis: Pick<AuthRedisService, 'revokeFamily' | 'setRevocation'>,
  plane: SessionPlane,
  familyId: unknown,
  accessExpiresIn: string,
  removed: (sessionHashes: string[]) => void,
  together = false
): Promise<void> {
  const sid = sessionId(familyId)
  if (sid === undefined) return
  const endAccess = (): Promise<void> => revokeSessionAccess(redis, plane, sid, accessExpiresIn)
  const ttlSeconds = sessionRevocationTtlSeconds(accessExpiresIn)
  const entry = { key: sessionRevocationKey(plane, sid), ttlSeconds }
  try {
    const { sessionHashes } = await pinned(
      together ? redis.revokeFamily(sid, plane, entry) : redis.revokeFamily(sid, plane)
    )
    removed(sessionHashes)
  } catch (refused: unknown) {
    await pinned(settleWrites([endAccess]))
    throw refused
  }
  if (!together) await pinned(endAccess())
}

/** The session a logout ends, and how long an access token lives. */
export interface EndedSessionAccess {
  plane: SessionPlane
  familyId: string | undefined
  accessExpiresIn: string
  /** Told every session hash the sign-in held, once they are ended. */
  ended: (sessionHashes: string[]) => void
  /**
   * The refusals of the reads that name the account. Any one of them leaves the sign-in in place:
   * only the sign-in can name its owner to a repeat, so its access tokens are all that is ended.
   */
  unread?: readonly unknown[]
}

/**
 * The writes of a logout that end access tokens: the blacklist entry of the presented token, and
 * the end of its whole sign-in.
 *
 * `verify` checks signature and algorithm but not expiry: an expired token is the normal case at a
 * logout, and a forged one must not blacklist an id it does not own. Only the verification is
 * tolerant — absent, malformed or signed by a secret nobody holds yields no blacklist write.
 *
 * @param redis - The store.
 * @param session - The plane and family id from the session's own record, the access lifetime,
 *   who is told which sessions ended, and the refused reads of the account, if any.
 * @param verify - Verifies the presented access token, ignoring its expiry.
 * @param together - Passed to {@link endSignIn}.
 * @returns The writes to hand to `settleWrites`.
 */
export function logoutAccessWrites(
  redis: Pick<AuthRedisService, 'revokeFamily' | 'setRevocation'>,
  { plane, familyId, accessExpiresIn, ended, unread = [] }: EndedSessionAccess,
  verify: () => { jti: string; exp: number },
  together = false
): Array<() => Promise<unknown>> {
  const endSession = (): Promise<void> =>
    unread.length > 0
      ? revokeSessionAccess(redis, plane, familyId, accessExpiresIn)
      : endSignIn(redis, plane, familyId, accessExpiresIn, ended, together)
  try {
    const payload = verify()
    const remainingTtl = payload.exp - Math.floor(Date.now() / 1000)
    if (remainingTtl > 0) {
      return [
        (): Promise<unknown> => redis.setRevocation(`rv:${payload.jti}`, '1', remainingTtl),
        endSession
      ]
    }
  } catch (error) {
    rethrowRefusal(error)
  }
  return [endSession]
}
