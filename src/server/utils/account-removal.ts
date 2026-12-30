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
import { AuthEventsRecorder } from '../services/auth-events.recorder'
import { InvitationService } from '../services/invitation.service'
import { revokeEverySession } from './session-revocation'
import { checked, pinned } from './settle'

/** The tenant and the account a removal step names. */
export interface RemovedAccountRef {
  userId: string
  tenantId: string
}

/** The steps of an administrative removal, bound to the library's own services. */
export interface AccountRemoval {
  /**
   * Ends every dashboard session of the account, reporting `account_deleted` to `onSessionsRevoked`.
   * It answers the step that stores the `sessions_revoked` row, which the caller runs after its own
   * later writes, so the row's refusal cannot stop them; a refused sweep throws and answers no step.
   */
  revokeSessions(ref: RemovedAccountRef): Promise<() => Promise<void>>
  /**
   * Logs `AUTH_ACCOUNT_DELETED` and records the `account_deleted` event for an account whose row is gone.
   * With `events.mode: 'required'` a refused append raises `auth.service_unavailable`.
   */
  logDeleted(ref: RemovedAccountRef): Promise<void>
  /**
   * Withdraws the tenant's pending invitation addressed to the account, for the account's removal;
   * does nothing when invitations are not enabled.
   */
  withdrawInvitation(ref: RemovedInvitationRef): Promise<void>
}

/** The tenant and the address a removed account's invitation was issued to. */
export interface RemovedInvitationRef {
  tenantId: string
  email: string
}

/**
 * Injection token of {@link AccountRemoval}. A registered symbol rather than a private one: the `admin`
 * bundle may not import this module, and declares the same key itself.
 */
export const BYMAX_AUTH_ACCOUNT_REMOVAL = Symbol.for('@bymax-one/nest-auth:account-removal')

/** Binds the token to the removal steps of the account's own deletion. */
export const ACCOUNT_REMOVAL: Provider = {
  provide: BYMAX_AUTH_ACCOUNT_REMOVAL,
  inject: [
    AuthRedisService,
    AuthEventsRecorder,
    { token: BYMAX_AUTH_HOOKS, optional: true },
    { token: InvitationService, optional: true }
  ],
  useFactory: (
    redis: AuthRedisService,
    events: AuthEventsRecorder,
    hooks: IAuthHooks | null | undefined,
    invitations: InvitationService | null | undefined
  ): AccountRemoval => {
    const logger = new Logger('AccountRemoval')
    return {
      revokeSessions: async ({ userId, tenantId }): Promise<() => Promise<void>> => {
        const row = await pinned(
          revokeEverySession(
            redis,
            hooks ?? null,
            logger,
            { userId, tenantId, plane: 'dashboard', reason: 'account_deleted' },
            events
          )
        )
        return checked(() => pinned(row()))
      },
      withdrawInvitation: async ({ tenantId, email }): Promise<void> => {
        await pinned(invitations?.withdrawInvitationFor(tenantId, email))
      },
      logDeleted: ({ userId, tenantId }): Promise<void> => {
        logEvent(logger, 'AUTH_ACCOUNT_DELETED', { tenantId, userId })
        return pinned(
          events.settle({
            type: 'account_deleted',
            plane: 'dashboard',
            tenantId,
            userId,
            ip: '',
            userAgent: ''
          })
        )
      }
    }
  }
}
