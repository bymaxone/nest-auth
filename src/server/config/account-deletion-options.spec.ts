/**
 * @fileoverview The `accountDeletion` option group: the grace period before a deletion is carried
 * out. Zero keeps the immediate deletion; a value above it schedules.
 */

import { resolveAccountDeletion } from './account-deletion-options'

describe('resolveAccountDeletion', () => {
  it('defaults to an immediate deletion', () => {
    expect(resolveAccountDeletion(undefined)).toEqual({ graceDays: 0 })
    expect(resolveAccountDeletion({})).toEqual({ graceDays: 0 })
    expect(resolveAccountDeletion({ graceDays: undefined } as never)).toEqual({ graceDays: 0 })
  })

  it.each([0, 1, 30, 90])('accepts %s days', (graceDays) => {
    expect(resolveAccountDeletion({ graceDays })).toEqual({ graceDays })
  })

  it.each([-1, 91, 1.5, Number.NaN, Number.POSITIVE_INFINITY, '7', null])(
    'refuses %p, naming the option',
    (graceDays) => {
      expect(() => resolveAccountDeletion({ graceDays } as never)).toThrow(
        /accountDeletion\.graceDays must be an integer from 0 to 90/
      )
    }
  )
})
