/**
 * @fileoverview The announcement every session revocation makes, and the revocation of every
 * session of an account that several flows share.
 *
 * @layer Utility
 */

import type { Logger } from '@nestjs/common'

import type { IAuthHooks, SessionsRevokedEvent } from '../interfaces/auth-hooks.interface'
import type { AuthRedisService } from '../redis/auth-redis.service'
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

/**
 * Advances an account's token epoch, deletes every refresh session of it and announces it.
 *
 * Both happen in one script. If it is refused, the plain epoch advance is still tried, because it
 * ends the access tokens already issued, and so is the removal of the sessions without the epoch,
 * because a store that never lets the epoch be written would otherwise leave every refresh token
 * alive. Each runs whatever the other did; nothing is announced, and the refusal reaches the caller.
 *
 * @param redis - The store.
 * @param hooks - The host's hooks, if any.
 * @param logger - The logger of the calling service.
 * @param revocation - The account, its plane and why its sessions are ending.
 */
export async function revokeEverySession(
  redis: Pick<AuthRedisService, 'revokeSessionsAndBumpEpoch' | 'bumpUserTokenEpoch'>,
  hooks: IAuthHooks | null,
  logger: Logger,
  revocation: Omit<SessionsRevokedEvent, 'sessionIds'>
): Promise<void> {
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
