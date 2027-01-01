/**
 * @fileoverview One read of the host's event store, bounded by `timeoutMs`.
 *
 * @layer Admin
 */

import { AUTH_ERROR_CODES, AuthException } from '@bymax-one/nest-auth'

import { abortable } from './abortable'
import { boundedRace } from './bounded-race'

/**
 * Runs one store call under `timeoutMs`: the signal tells the store to stop and the race bounds a store that ignores it.
 * A `caller` signal also ends the call: the store receives a signal that aborts with either, and the wait ends at once with
 * the caller's own reason, so a store that ignores the signal cannot hold a cancelled read.
 *
 * @param timeoutMs - How long the store may take.
 * @param run - The store call, given the signal.
 * @param caller - A signal the caller may abort to end the read.
 * @returns What the store answered, unread.
 * @throws {@link AuthException} `auth.service_unavailable` when the store throws or does not answer in time; a thrown
 *   error is kept as the `cause`. The `caller`'s `reason` when it aborts first, however the store reacts.
 */
export async function readStore(
  timeoutMs: number,
  run: (signal: AbortSignal) => Promise<unknown>,
  caller?: AbortSignal
): Promise<unknown> {
  caller?.throwIfAborted()
  const timeout = AbortSignal.timeout(timeoutMs)
  const signal = caller === undefined ? timeout : AbortSignal.any([caller, timeout])
  let bounded
  let wait: ReturnType<typeof abortable> | undefined
  try {
    bounded = await boundedRace(async () => {
      wait = abortable(run(signal), caller)
      return await wait.settled
    }, timeoutMs)
  } catch (cause) {
    if (caller?.aborted === true) throw caller.reason
    throw new AuthException(AUTH_ERROR_CODES.SERVICE_UNAVAILABLE, undefined, { cause })
  } finally {
    // The race can end on its timer with the store still pending, so the release cannot live in the raced work.
    wait?.release()
  }
  if ('timedOut' in bounded) throw new AuthException(AUTH_ERROR_CODES.SERVICE_UNAVAILABLE)
  return bounded.settled
}
