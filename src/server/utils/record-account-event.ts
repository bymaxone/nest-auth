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
import { checked, pinned } from './settle'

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
 * finished, or returns what `rest` returned. The writes that protect the account (a session sweep,
 * a notice) go first, so an append that is slow or refused never delays them; a failure of `rest`
 * wins, because the later write's own error is the one a caller has to act on, and the row is still
 * attempted.
 *
 * @param rest - What has to run after the account changed.
 * @param record - The append, which `events.mode: 'required'` may refuse; it runs second.
 */
export async function recordAfter<T = void>(
  rest: () => Promise<T>,
  record: () => Promise<void>
): Promise<T> {
  let done: { value: T } | { error: unknown }
  try {
    done = { value: await pinned(rest()) }
  } catch (error: unknown) {
    done = { error }
  }
  try {
    await pinned(record())
  } catch (error: unknown) {
    if ('value' in done) throw error
  }
  if ('error' in done) throw done.error
  return checked(done.value)
}

/**
 * Runs every step in order, each whatever the earlier ones did, and raises the first failure.
 *
 * The rows of one operation are stored this way: its own row first, then the others, so a row the
 * event store refuses never keeps another from being attempted and the caller still gets one error.
 *
 * @param steps - The appends to attempt, each a function so none is in flight until its turn.
 */
export async function attemptInOrder(steps: ReadonlyArray<() => Promise<void>>): Promise<void> {
  let failed: { error: unknown } | undefined
  for (const step of steps) {
    try {
      await pinned(step())
    } catch (error: unknown) {
      failed ??= { error }
    }
  }
  if (failed) throw failed.error
}

/**
 * Runs `work`, then stores the row of the operation and the rows of the sweeps `work` collected.
 *
 * @param own - The operation's own row, stored first.
 * @param work - The writes that protect the account; it pushes the step of each sweep it ran.
 */
export async function recordAfterSweeps(
  own: () => Promise<void>,
  work: (rows: Array<() => Promise<void>>) => Promise<void>
): Promise<void> {
  const rows: Array<() => Promise<void>> = []
  await pinned(
    recordAfter(
      () => work(rows),
      () => attemptInOrder([own, ...rows])
    )
  )
}
