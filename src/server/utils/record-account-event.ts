/**
 * @fileoverview Records an event of an account that a service has just changed or refused.
 * @layer utils
 *
 * The services that change an account's second factor, password or address share one shape of
 * record: the account, its plane and tenant, and the request's address and agent. The recorder
 * stores nothing when the host did not enable the event store.
 */

import type { AuthEventType } from '../constants/auth-events'
import type { AuthEventPlane } from '../interfaces/auth-event-repository.interface'
import type { AuthEventsRecorder } from '../services/auth-events.recorder'
import { pinned } from './settle'

/** The account an event is about. */
export interface AccountEventSubject {
  userId: string
  plane: AuthEventPlane
  /** Absent on the platform plane. */
  tenantId: string | undefined
  /** The address as the account holds it, or `null` when the caller does not have it. */
  email: string | null
}

/** The request an event came from; both empty for an administrative call. */
export interface AccountEventClient {
  ip: string
  userAgent: string
}

/**
 * Records `type` for `subject`, awaited so that `events.mode: 'required'` refuses the call.
 *
 * @param events - The recorder, or `null` when the event store is off.
 * @param type - The event type.
 * @param subject - The account.
 * @param client - The request's address and agent.
 */
export async function recordAccountEvent(
  events: AuthEventsRecorder | null,
  type: AuthEventType,
  subject: AccountEventSubject,
  client: AccountEventClient
): Promise<void> {
  if (!events) return
  await pinned(
    events.settle({
      type,
      plane: subject.plane,
      tenantId: subject.tenantId ?? '',
      userId: subject.userId,
      email: subject.email,
      ip: client.ip,
      userAgent: client.userAgent
    })
  )
}
