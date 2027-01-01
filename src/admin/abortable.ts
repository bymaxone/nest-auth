/**
 * @fileoverview The wait that a caller's abort signal can end.
 *
 * @layer Admin
 */

import { IntrinsicPromise } from '../server/utils/captured-builtins'

/**
 * The pending wait, ended by `signal` when it aborts first, and the release of its listener.
 */
export function abortable<T>(
  work: Promise<T>,
  signal: AbortSignal | undefined
): { settled: Promise<T>; release: () => void } {
  if (signal === undefined) return { settled: work, release: () => undefined }
  let onAbort: () => void
  const settled = new IntrinsicPromise<T>((resolve, reject) => {
    onAbort = (): void => {
      reject(signal.reason)
    }
    signal.addEventListener('abort', onAbort)
    // An abort raised while `work` was being started came before the listener, so it is taken here.
    if (signal.aborted) onAbort()
    // `resolve(work)` would lock the outcome to the work, and the abort could no longer end the wait.
    const follow = async (): Promise<void> => {
      try {
        resolve(await work)
      } catch (error: unknown) {
        reject(error)
      }
    }
    void follow()
  })
  return { settled, release: () => signal.removeEventListener('abort', onAbort) }
}
