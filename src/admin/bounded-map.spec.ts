/**
 * @fileoverview Tests for `mapInChunks`: order, the bound on reads in flight, and a failure ending the run.
 *
 * @layer Test
 */

import { mapInChunks, ROW_CONCURRENCY } from './bounded-map'

describe('mapInChunks', () => {
  // Scenario: more rows than one group holds. Expected: results in input order and never more than the bound in flight.
  it('keeps the order and never has more than the bound in flight', async () => {
    let inFlight = 0
    let peak = 0
    const items = Array.from({ length: ROW_CONCURRENCY * 2 + 3 }, (_, i) => i)

    const out = await mapInChunks(items, async (n) => {
      inFlight += 1
      peak = Math.max(peak, inFlight)
      await Promise.resolve()
      inFlight -= 1
      return n * 2
    })

    expect(out).toEqual(items.map((n) => n * 2))
    expect(peak).toBe(ROW_CONCURRENCY)
  })

  // Scenario: a read in the first group fails while another in it also fails. Expected: the first failure in
  // order is thrown, the other leaves no unhandled rejection, and no later group starts.
  it('throws the first failure and starts no later group', async () => {
    const started: number[] = []
    const items = Array.from({ length: ROW_CONCURRENCY + 2 }, (_, i) => i)

    await expect(
      mapInChunks(items, async (n) => {
        started.push(n)
        if (n === 1 || n === 2) throw new Error(`row-${n}`)
        return n
      })
    ).rejects.toThrow('row-1')

    expect(started).toEqual(items.slice(0, ROW_CONCURRENCY))
  })

  // Scenario: no rows. Expected: no reads and an empty answer.
  it('answers an empty list for no rows', async () => {
    await expect(mapInChunks([], () => Promise.reject(new Error('never')))).resolves.toEqual([])
  })
})
