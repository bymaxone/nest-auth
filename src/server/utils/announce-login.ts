/**
 * @fileoverview Announces a dashboard password login that reached its end.
 * @layer utils
 *
 * A login ends either in an MFA challenge or in an issued session. Both write the same log event;
 * only a login that proceeds to a session is also an authentication event for the store, so a
 * challenge that is never answered leaves no record of a login.
 */

import type { Logger } from '@nestjs/common'

import type { AuthEventVia } from '../constants/auth-events'
import { logEvent } from '../observability/log-event'
import type { AuthEventsRecorder } from '../services/auth-events.recorder'
import { pinned } from './settle'

/** Writes the log event of a password login that ended in `event`. */
export function announceLogin(
  logger: Logger,
  event: 'AUTH_LOGIN_SUCCEEDED' | 'AUTH_LOGIN_MFA_CHALLENGED',
  userId: string,
  tenantId: string
): void {
  logEvent(logger, event, { plane: 'dashboard', userId, tenantId, via: 'password' })
}

/**
 * Records a login for the event store before its session is opened, so a refused append in
 * required mode leaves no session behind. A dashboard password login unless told otherwise.
 */
export async function recordLogin(
  events: AuthEventsRecorder | null,
  userId: string,
  tenantId: string,
  email: string,
  ip: string,
  userAgent: string,
  plane: 'dashboard' | 'platform' = 'dashboard',
  via: AuthEventVia = 'password'
): Promise<void> {
  if (!events) return
  await pinned(
    events.settle({
      type: 'login',
      plane,
      tenantId,
      userId,
      via,
      email,
      ip,
      userAgent
    })
  )
}
