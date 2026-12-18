/**
 * @fileoverview The one primitive that bounds a wait: the work, or the time, whichever answers first.
 *
 * It holds no error table and builds no exception, so the built `admin` entry carries no second copy of what the server entry
 * owns. It is not `withDeadline` of the server: that one never rejects and boxes every answer, this one rethrows the work's error
 * and answers `{ settled } | { timedOut }`, so the two contracts are kept apart on purpose.
 * The one thing it reads from the server sources is the captured constructor, which has no state to duplicate. It builds its promise
 * from the language's own constructor, taken at load, because a host can replace the global one, and it reads no static of `Promise`.
 *
 * @layer Admin
 */

import { IntrinsicPromise } from '../server/utils/captured-builtins'

/** What a bounded wait answers: the work's result, or that the time passed first. */
export type Bounded<T> = { readonly settled: T } | { readonly timedOut: true }

/**
 * Runs `work` and gives up waiting for it after `ms`. The work is not cancelled.
 *
 * @param work - The call to bound.
 * @param ms - The deadline in milliseconds.
 * @returns `{ settled }` with what the work returned, or `{ timedOut: true }`. It rejects with the work's own error when that
 * comes first. The timer is always cleared.
 */
export async function boundedRace<T>(work: () => Promise<T>, ms: number): Promise<Bounded<T>> {
  let timer: NodeJS.Timeout | undefined
  const outcome = new IntrinsicPromise<Bounded<T>>((resolve, reject) => {
    timer = setTimeout(() => {
      resolve({ timedOut: true })
    }, ms)
    const run = async (): Promise<void> => {
      try {
        resolve({ settled: await work() })
      } catch (error: unknown) {
        reject(error)
      }
    }
    void run()
  })
  try {
    return await outcome
  } finally {
    clearTimeout(timer)
  }
}
