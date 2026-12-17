/**
 * @fileoverview Starts a mail send the response does not wait for, and hands its failure to one handler.
 *
 * @layer Utility
 */

import { pinned } from './settle'

/**
 * Starts `send` at once and catches whatever it raises, without making the caller wait.
 *
 * An async IIFE, NOT `Promise.resolve().then(...)`. Both catch a provider that throws
 * SYNCHRONOUSLY, which `Promise.resolve(provider.send(...))` does not: it evaluates the call
 * before the promise wraps it, so the throw skips the handler and reaches the caller's own error
 * path, which logs raw. The difference is WHEN the send starts: `.then` defers it by a
 * microtask, so the response leaves before the provider is even called. That is observable (an
 * e2e that read the dispatched code the instant the response landed saw it), and the delay buys
 * nothing. Inside the IIFE the call is made synchronously and the `try` still catches a throw.
 *
 * @param send - Starts the send; called synchronously.
 * @param onError - Receives what the send raised. It must not log the error itself: what a
 *   channel wrote can quote the message body, which carries the code or token.
 */
export function sendDetached(
  send: () => unknown,
  onError: (err: unknown) => void | Promise<void>
): void {
  void (async (): Promise<void> => {
    try {
      await pinned(send())
    } catch (err: unknown) {
      await pinned(onError(err))
    }
  })()
}
