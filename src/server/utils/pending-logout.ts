/**
 * @fileoverview The marker a logout leaves for its retry: written before the logout removes
 * anything, the order of the writes that follow, and settling it when a logout completes.
 *
 * The guarantee is exactly-once for sequential retries: a failed attempt, then retries one after
 * another, announce the logout once. It is at-least-once when attempts of one logout run
 * concurrently: attempts that all read the live session each announce on completing, an attempt
 * that finds the session gone can claim the marker of one still running, and a failed attempt that
 * is slower than a successful one can write its marker after that one has cleared it, leaving a
 * marker a later retry claims.
 *
 * @layer Utility
 */

import type { Logger } from '@nestjs/common'

import { AUTH_ERROR_CODES } from '../errors/auth-error-codes'
import { AuthException } from '../errors/auth-exception'
import { logStore } from '../observability/log-event'
import type { AuthRedisService } from '../redis/auth-redis.service'
import { isServiceUnavailable } from '../redis/redis-outage'
import { stringifyJson } from './captured-builtins'
import { checked, pinned } from './settle'
import { settleWrites } from './settle-writes'

/** The account a logout belongs to, as the marker records it. */
export interface PendingLogoutOwner {
  readonly userId: string
  readonly tenantId: string | undefined
  /** The ended session's family id, absent when its record named none. */
  readonly familyId?: string | undefined
}

/** The writes of one logout, in the groups their order depends on. */
export interface LogoutWrites {
  /**
   * The writes that end access tokens, the one that ends the sign-in last. `together` asks that
   * one to leave the sessions in place unless it can also write their access entry.
   */
  readonly access: (together: boolean) => ReadonlyArray<() => Promise<unknown>>
  /** The writes that delete the session a retry would read its owner from. */
  readonly session: ReadonlyArray<() => Promise<unknown>>
  /** The writes that depend on neither. */
  readonly rest: ReadonlyArray<() => Promise<unknown>>
}

/** What writing the marker of one logout takes. */
export interface PendingLogoutMarker {
  readonly redis: AuthRedisService
  readonly key: string
  readonly owner: PendingLogoutOwner
  readonly ttlSeconds: number
  readonly logger: Logger
}

/**
 * Runs the writes of a logout so that a retry can finish what an attempt could not.
 *
 * The marker is written first, so a retry can name the owner whatever is removed afterwards. When
 * the store refuses it, the sign-in is ended only together with its access entry, and the marker is
 * tried again if a write failed. Either way the session is deleted here only once its sign-in has
 * ended, so that a retry made after the marker expired can still read its owner from it.
 *
 * @param writes - The writes, grouped.
 * @param marker - What to record for the retry; absent when the owner did not come from the stored
 *   session, where there is no session left to keep.
 * @returns The errors raised, in the order the writes ran.
 */
export async function settleLogoutWrites(
  { access, session, rest }: LogoutWrites,
  marker: PendingLogoutMarker | undefined
): Promise<unknown[]> {
  const remember = async (): Promise<boolean> => {
    if (marker === undefined) return true
    const { redis, key, owner, ttlSeconds, logger } = marker
    return await pinned(rememberPendingLogout(redis, key, owner, ttlSeconds, logger))
  }
  const kept = await pinned(remember())
  const ending = access(!kept)
  const before = await pinned(settleWrites(ending.slice(0, -1)))
  const end = await pinned(settleWrites(ending.slice(-1)))
  const deletable = end.length === 0 || marker === undefined
  const deleted = deletable ? await pinned(settleWrites(session)) : []
  const others = await pinned(settleWrites(rest))
  const failures = [...before, ...end, ...deleted, ...others]
  if (!kept && failures.length > 0) await pinned(remember())
  return checked(failures)
}

/**
 * Records who a logout belongs to, for the retry that will complete it.
 *
 * An attempt that fails may have deleted the refresh session already, so the retry would find no
 * record naming its owner. A refused write is reported, not raised.
 *
 * @param redis - The Redis wrapper.
 * @param key - The un-namespaced marker key.
 * @param owner - The account the session record named.
 * @param ttlSeconds - How long the marker lives.
 * @param logger - Where a refused write is reported, without the key.
 * @returns Whether the store took the marker.
 */
export async function rememberPendingLogout(
  redis: AuthRedisService,
  key: string,
  owner: PendingLogoutOwner,
  ttlSeconds: number,
  logger: Logger
): Promise<boolean> {
  try {
    // `JSON.stringify` omits an undefined `tenantId`, which is how a record with no tenant is
    // written: the field is absent, never the string `undefined`.
    await pinned(redis.setRevocation(key, stringifyJson({ ...owner }), ttlSeconds))
    return true
  } catch (err: unknown) {
    logStore(logger, 'AUTH_STORE_DEGRADED', 'logout_owner_keep', err)
    return false
  }
}

/**
 * Settles the marker once a logout has completed, and says whether the logout is announced.
 *
 * The marker is removed whatever its source, so a later repeat finds nothing. When the owner came
 * from the marker the logout is announced only if this call removed it, which is what keeps the
 * announcement to one when retries race: the removal is a single atomic operation and only one
 * caller sees it succeed. A claim the store refuses answers an error and announces nothing: the
 * marker is left, and the retry claims it and announces once.
 *
 * When the owner came from the stored session the logout is announced regardless, but a stale
 * marker whose removal the store refuses would let a later retry claim it and announce the same
 * logout again. A second read decides: no marker left, announce; a marker left, answer an error
 * and announce nothing, because the session is already gone and the retry claims the marker and
 * announces once; the read refused too, so whether a marker is left is unknown: the owner is
 * recorded again, best effort, and the error is answered, so the retry has a marker to claim.
 *
 * @param redis - The Redis wrapper.
 * @param key - The un-namespaced marker key.
 * @param fromSession - Whether the owner came from the stored session rather than the marker.
 * @param owner - The account the logout belongs to, recorded again when the marker cannot be
 *   shown absent.
 * @param ttlSeconds - The lifetime a marker written again is given.
 * @param logger - Where a refused removal is reported, without the key.
 * @returns `true` when the completed logout is to be announced.
 * @throws {@link AuthException} `INTERNAL` when the claim of a marker-sourced owner is refused, or
 *   when a stale marker may remain, so the client retries.
 */
export async function settlePendingLogout(
  redis: AuthRedisService,
  key: string,
  fromSession: boolean,
  owner: PendingLogoutOwner,
  ttlSeconds: number,
  logger: Logger
): Promise<boolean> {
  try {
    const removed = await pinned(redis.del(key))
    return fromSession || removed
  } catch (err: unknown) {
    logStore(logger, 'AUTH_STORE_DEGRADED', 'logout_marker_clear', err)
    // A claim that cannot be made answers an error too: success would keep the client from
    // retrying, and the marker that is left is what lets the retry announce once.
    if (!fromSession)
      throw isServiceUnavailable(err) ? err : new AuthException(AUTH_ERROR_CODES.INTERNAL)
    return await pinned(confirmNoStaleMarker(redis, key, owner, ttlSeconds, logger))
  }
}

/**
 * Decides whether a stale marker that could not be removed is still there.
 *
 * @returns `true` when a second read finds no marker.
 * @throws {@link AuthException} `SERVICE_UNAVAILABLE` when the store cannot answer, `INTERNAL` when a
 *   marker is left, or when that cannot be told.
 */
async function confirmNoStaleMarker(
  redis: AuthRedisService,
  key: string,
  owner: PendingLogoutOwner,
  ttlSeconds: number,
  logger: Logger
): Promise<boolean> {
  try {
    if ((await pinned(redis.get(key))) === null) return true
  } catch (err: unknown) {
    await pinned(rememberPendingLogout(redis, key, owner, ttlSeconds, logger))
    // A store that cannot answer is a 503 the client retries, not a failure to report as internal.
    if (isServiceUnavailable(err)) throw err
  }
  throw new AuthException(AUTH_ERROR_CODES.INTERNAL)
}
