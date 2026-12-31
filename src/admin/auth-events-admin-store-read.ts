/**
 * @fileoverview One read of the host's event store, bounded by `timeoutMs`.
 *
 * @layer Admin
 */

import { AUTH_ERROR_CODES, AuthException } from '@bymax-one/nest-auth'

import { boundedRace } from './bounded-race'

/**
 * Runs one store call under `timeoutMs`: the signal tells the store to stop and the race bounds a store that ignores it.
 *
 * @param timeoutMs - How long the store may take.
 * @param run - The store call, given the signal.
 * @returns What the store answered, unread.
 * @throws {@link AuthException} `auth.service_unavailable` when the store throws or does not answer in time; a thrown
 *   error is kept as the `cause`.
 */
export async function readStore(
  timeoutMs: number,
  run: (signal: AbortSignal) => Promise<unknown>
): Promise<unknown> {
  const signal = AbortSignal.timeout(timeoutMs)
  let bounded
  try {
    bounded = await boundedRace(() => run(signal), timeoutMs)
  } catch (cause) {
    throw new AuthException(AUTH_ERROR_CODES.SERVICE_UNAVAILABLE, undefined, { cause })
  }
  if ('timedOut' in bounded) throw new AuthException(AUTH_ERROR_CODES.SERVICE_UNAVAILABLE)
  return bounded.settled
}
