/**
 * @fileoverview Tests for `mapBounded`.
 *
 * @layer Test
 */

import { MAX_IN_FLIGHT, mapBounded } from './bounded-all'

describe('mapBounded', () => {
  it('answers an empty list without calling', async () => {
    const call = jest.fn()

    await expect(mapBounded([], call)).resolves.toEqual([])
    expect(call).not.toHaveBeenCalled()
  })

  it('answers the values in the order of the items, across groups', async () => {
    const items = Array.from({ length: MAX_IN_FLIGHT + 2 }, (_, index) => index)

    const values = await mapBounded(items, (item) => Promise.resolve(item * 2))

    expect(values).toEqual(items.map((item) => item * 2))
  })

  it('has at most ten calls in flight over 25 inputs, and keeps the order', async () => {
    const items = Array.from({ length: 25 }, (_, index) => index)
    let inFlight = 0
    let peak = 0

    const values = await mapBounded(items, async (item) => {
      inFlight += 1
      peak = Math.max(peak, inFlight)
      await Promise.resolve()
      await Promise.resolve()
      inFlight -= 1
      return item
    })

    expect(peak).toBe(MAX_IN_FLIGHT)
    expect(values).toEqual(items)
  })

  it('starts no later group once one call of a group failed', async () => {
    const items = Array.from({ length: MAX_IN_FLIGHT + 1 }, (_, index) => index)
    const call = jest.fn((item: number) =>
      item === 0 ? Promise.reject(new Error('boom')) : Promise.resolve(item)
    )

    await expect(mapBounded(items, call)).rejects.toThrow('boom')
    expect(call).toHaveBeenCalledTimes(MAX_IN_FLIGHT)
  })
})
