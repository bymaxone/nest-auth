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

  it('starts no later group once one call of a group failed', async () => {
    const items = Array.from({ length: MAX_IN_FLIGHT + 1 }, (_, index) => index)
    const call = jest.fn((item: number) =>
      item === 0 ? Promise.reject(new Error('boom')) : Promise.resolve(item)
    )

    await expect(mapBounded(items, call)).rejects.toThrow('boom')
    expect(call).toHaveBeenCalledTimes(MAX_IN_FLIGHT)
  })
})
