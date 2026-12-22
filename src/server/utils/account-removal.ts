/**
 * @fileoverview The two steps of an account's removal the `admin` subpath cannot take itself: ending
 * every session under the reason the account's own deletion reports, and logging the removal. It
 * mints and verifies nothing. The token is not public surface.
 *
 * @layer Service
 */

import { Logger } from '@nestjs/common'
import type { Provider } from '@nestjs/common'

import { BYMAX_AUTH_HOOKS } from '../bymax-auth.constants'
import type { IAuthHooks } from '../interfaces/auth-hooks.interface'
import { logEvent } from '../observability/log-event'
import { AuthRedisService } from '../redis/auth-redis.service'
import { revokeEverySession } from './session-revocation'
import { pinned } from './settle'

/** The tenant and the account a removal step names. */
export interface RemovedAccountRef {
  userId: string
  tenantId: string
}

/** The steps of an administrative removal, bound to the library's own services. */
export interface AccountRemoval {
  /** Ends every dashboard session of the account, reporting `account_deleted` to `onSessionsRevoked`. */
  revokeSessions(ref: RemovedAccountRef): Promise<void>
  /** Logs `AUTH_ACCOUNT_DELETED` for an account whose row is gone. */
  logDeleted(ref: RemovedAccountRef): void
}

/**
 * Injection token of {@link AccountRemoval}. A registered symbol rather than a private one: the `admin`
 * bundle may not import this module, and declares the same key itself.
 */
export const BYMAX_AUTH_ACCOUNT_REMOVAL = Symbol.for('@bymax-one/nest-auth:account-removal')

/** Binds the token to the removal steps of the account's own deletion. */
export const ACCOUNT_REMOVAL: Provider = {
  provide: BYMAX_AUTH_ACCOUNT_REMOVAL,
  inject: [AuthRedisService, { token: BYMAX_AUTH_HOOKS, optional: true }],
  useFactory: (redis: AuthRedisService, hooks: IAuthHooks | null | undefined): AccountRemoval => {
    const logger = new Logger('AccountRemoval')
    return {
      revokeSessions: ({ userId, tenantId }): Promise<void> =>
        pinned(
          revokeEverySession(redis, hooks ?? null, logger, {
            userId,
            tenantId,
            plane: 'dashboard',
            reason: 'account_deleted'
          })
        ),
      logDeleted: ({ userId, tenantId }): void => {
        logEvent(logger, 'AUTH_ACCOUNT_DELETED', { tenantId, userId })
      }
    }
  }
}
