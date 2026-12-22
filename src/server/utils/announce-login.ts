/**
 * @fileoverview Announces a dashboard password login that reached its end.
 * @layer utils
 *
 * A login ends either in an MFA challenge or in an issued session. Both write the same log event;
 * only the issued session is also an authentication event for the store, so a challenge that is
 * never answered leaves no record of a login.
 */

import type { Logger } from '@nestjs/common'

import { logEvent } from '../observability/log-event'
import type { AuthEventsRecorder } from '../services/auth-events.recorder'

/** Writes the log event of a password login that ended in `event`. */
export function announceLogin(
  logger: Logger,
  event: 'AUTH_LOGIN_SUCCEEDED' | 'AUTH_LOGIN_MFA_CHALLENGED',
  userId: string,
  tenantId: string
): void {
  logEvent(logger, event, { plane: 'dashboard', userId, tenantId, via: 'password' })
}

/** Writes the log event of an issued session and records the login for the event store. */
export function announceLoggedIn(
  logger: Logger,
  events: AuthEventsRecorder | null,
  userId: string,
  tenantId: string,
  email: string,
  ip: string,
  userAgent: string
): void {
  announceLogin(logger, 'AUTH_LOGIN_SUCCEEDED', userId, tenantId)
  events?.emit({
    type: 'login',
    plane: 'dashboard',
    tenantId,
    userId,
    via: 'password',
    email,
    ip,
    userAgent
  })
}
