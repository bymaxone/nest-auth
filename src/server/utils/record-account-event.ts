/**
 * @fileoverview Records an event of an account that a service has just changed or refused.
 * @layer utils
 *
 * The services that change an account's second factor, password or address share one shape of
 * record: the account, its plane and tenant, and the request's address and agent. The recorder
 * stores nothing when the host did not enable the event store.
 */

import type { Request } from 'express'

import type { AuthEventType } from '../constants/auth-events'
import type { AuthEventPlane } from '../interfaces/auth-event-repository.interface'
import type { AuthEventsRecorder } from '../services/auth-events.recorder'
import { resolveClientAddress } from './client-address'
import { pinned } from './settle'

/** The account an event is about. */
export interface AccountEventSubject {
  /** Absent when the call names the account by its address only. */
  userId: string | undefined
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

/** The client of a call that arrives with no request: both fields empty. */
export const NO_REQUEST: AccountEventClient = { ip: '', userAgent: '' }

/** The address, as `rateLimit.clientIpSource` resolves it, and the agent of a request. */
export function requestClient(req: Request): AccountEventClient {
  return { ip: resolveClientAddress(req), userAgent: String(req.headers['user-agent'] ?? '') }
}

/**
 * Records `type` for `subject`, awaited so that `events.mode: 'required'` refuses the call.
 *
 * @param events - The recorder, or `null` when the event store is off.
 * @param type - The event type.
 * @param subject - The account.
 * @param client - The request's address and agent; {@link NO_REQUEST} when the call has none.
 */
export async function recordAccountEvent(
  events: AuthEventsRecorder | null,
  type: AuthEventType,
  subject: AccountEventSubject,
  client: AccountEventClient = NO_REQUEST
): Promise<void> {
  if (!events) return
  await pinned(
    events.settle({
      type,
      plane: subject.plane,
      tenantId: subject.tenantId ?? '',
      ...(subject.userId === undefined ? {} : { userId: subject.userId }),
      email: subject.email,
      ip: client.ip,
      userAgent: client.userAgent
    })
  )
}

/**
 * Runs `rest`, then `record` whatever `rest` did, and raises `rest`'s failure once `record` has
 * finished. The writes that protect the account (a session sweep, a notice) go first, so an append
 * that is slow or refused never delays them; a failure of `rest` wins, because the later write's
 * own error is the one a caller has to act on, and the row is still attempted.
 *
 * @param rest - What has to run after the account changed.
 * @param record - The append, which `events.mode: 'required'` may refuse; it runs second.
 */
export async function recordAfter(
  rest: () => Promise<void>,
  record: () => Promise<void>
): Promise<void> {
  let failed: { error: unknown } | undefined
  try {
    await pinned(rest())
  } catch (error: unknown) {
    failed = { error }
  }
  try {
    await pinned(record())
  } catch (error: unknown) {
    if (!failed) throw error
  }
  if (failed) throw failed.error
}
