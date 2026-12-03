/**
 * @fileoverview The request deadline of the host, as far as it reaches the writes that make or
 * rotate a session.
 *
 * `@bymax-one/nest-core` answers a request the deadline cut with `504` and aborts an
 * `AbortSignal` it leaves on the request under a registered symbol. The handler keeps running
 * against a slow store, so without this a login the client never saw would still write its
 * session and, at the session limit, evict a real one. The signal travels to the writes in an
 * `AsyncLocalStorage` entered by {@link RequestDeadlineInterceptor}, so no public signature
 * takes it; a call made outside a request has no signal and is never refused.
 *
 * @layer Utility
 */

import { AsyncLocalStorage } from 'node:async_hooks'

import { hasOwn } from './captured-builtins'

/** The key under which the request deadline of `@bymax-one/nest-core` leaves its signal on the request. */
const DEADLINE_SIGNAL = Symbol.for('@bymax-one/nest-core:request-deadline-signal')

/** The signal of the request the running code belongs to. */
const signals = new AsyncLocalStorage<AbortSignal>()

/**
 * The deadline signal the host left on `request`. A value under the key that is not an
 * `AbortSignal` is no signal.
 *
 * @param request - The request object of the HTTP adapter.
 * @returns The signal, or `undefined` when the request has none.
 */
export function deadlineSignalOf(request: object): AbortSignal | undefined {
  const held: unknown = hasOwn(request, DEADLINE_SIGNAL)
    ? (request as Record<symbol, unknown>)[DEADLINE_SIGNAL]
    : undefined
  return held instanceof AbortSignal ? held : undefined
}

/**
 * Runs `work` with `signal` as the deadline of everything it starts, awaits included.
 *
 * @param signal - The deadline signal of the request.
 * @param work - What runs under it.
 * @returns What `work` returns.
 */
export function underDeadline<T>(signal: AbortSignal, work: () => T): T {
  return signals.run(signal, work)
}

/**
 * Refuses to go on when the deadline of the request this code belongs to has passed, with the
 * reason the deadline gave. Does nothing outside a request, or in one with no deadline.
 *
 * @throws The reason of the aborted signal.
 */
export function throwIfRequestCut(): void {
  signals.getStore()?.throwIfAborted()
}
