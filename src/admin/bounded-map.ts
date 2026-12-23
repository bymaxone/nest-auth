/**
 * @fileoverview Runs one async step over a page of rows a few at a time, so a page of 100 never opens
 * 100 reads at once.
 *
 * @layer Admin
 */

/** How many rows are read at once. */
export const ROW_CONCURRENCY = 10

/**
 * Maps `items` through `step`, at most {@link ROW_CONCURRENCY} at a time, keeping the order.
 *
 * A rejection ends the run: no later group starts, and the rejection is the caller's.
 *
 * @param items - The rows.
 * @param step - What reads one row.
 * @returns The results, in the order of `items`.
 */
export async function mapInChunks<T, R>(
  items: readonly T[],
  step: (item: T) => Promise<R>
): Promise<R[]> {
  const out: R[] = []
  for (let at = 0; at < items.length; at += ROW_CONCURRENCY) {
    // Every read of the group starts before any is awaited, and a failure is held until its turn so a later
    // rejection is never left unhandled. `Promise.all` is not read here: the sources wait with `await` alone.
    const started = items.slice(at, at + ROW_CONCURRENCY).map(async (item) => {
      try {
        return { value: await step(item) }
      } catch (error: unknown) {
        return { error }
      }
    })
    for (const answer of started) {
      const settled = await answer
      if ('error' in settled) throw settled.error
      out.push(settled.value)
    }
  }
  return out
}
