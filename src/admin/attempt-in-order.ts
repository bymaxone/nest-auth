/**
 * @fileoverview Runs every step of a removal's closing writes in order, so that the refusal of one
 * does not skip the next, and raises the first refusal once all have run.
 *
 * @layer Admin
 */

/** A write whose outcome is reported when it runs, not when it is built. */
export type DeferredStep = () => Promise<void>

/**
 * Attempts every step in order and raises the first failure after the last has run.
 *
 * @param steps - The writes, in the order they must run.
 */
export async function attemptInOrder(steps: ReadonlyArray<DeferredStep>): Promise<void> {
  let failed: { error: unknown } | undefined
  for (const step of steps) {
    try {
      await step()
    } catch (error: unknown) {
      failed ??= { error }
    }
  }
  if (failed) throw failed.error
}
