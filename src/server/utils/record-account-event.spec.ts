/**
 * @fileoverview `recordAfter`: the writes that protect the account run first, the row follows, and
 * a failure of those writes is the error the caller gets.
 * @layer utils
 */

import { recordAfter } from './record-account-event'

describe('recordAfter', () => {
  // Scenario: both succeed. Expected: the rest runs, then the record.
  it('runs the rest before the record', async () => {
    const order: string[] = []

    await recordAfter(
      async () => void order.push('rest'),
      async () => void order.push('record')
    )

    expect(order).toEqual(['rest', 'record'])
  })

  // Scenario: the record is refused. Expected: its refusal is raised after the rest finished.
  it('raises the refusal of the record after the rest', async () => {
    const rest = jest.fn().mockResolvedValue(undefined)

    await expect(recordAfter(rest, () => Promise.reject(new Error('record down')))).rejects.toThrow(
      'record down'
    )
    expect(rest).toHaveBeenCalledTimes(1)
  })

  // Scenario: the rest fails and the record is healthy. Expected: the row is still attempted and the
  // rest's error is the one raised.
  it('attempts the record when the rest fails', async () => {
    const record = jest.fn().mockResolvedValue(undefined)

    await expect(recordAfter(() => Promise.reject(new Error('rest down')), record)).rejects.toThrow(
      'rest down'
    )
    expect(record).toHaveBeenCalledTimes(1)
  })

  // Scenario: both are refused. Expected: the rest's error wins.
  it('raises the error of the rest when both are refused', async () => {
    await expect(
      recordAfter(
        () => Promise.reject(new Error('rest down')),
        () => Promise.reject(new Error('record down'))
      )
    ).rejects.toThrow('rest down')
  })
})
