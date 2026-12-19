/**
 * @fileoverview The admin status options: their defaults and the tie to the sign-in gate.
 *
 * @layer Test
 */

import {
  DEFAULT_ADMIN_STATUSES,
  assertSuspendedIsBlocked,
  resolveAdminStatuses
} from './admin-options'

describe('resolveAdminStatuses', () => {
  // Scenario: nothing, one, or both statuses given. Expected: the rest come from the defaults, trimmed.
  it.each([
    [undefined, { active: 'active', suspended: 'suspended' }],
    [{ suspended: ' BANNED ' }, { active: 'active', suspended: 'BANNED' }],
    [
      { active: 'OK', suspended: 'HOLD' },
      { active: 'OK', suspended: 'HOLD' }
    ]
  ])('resolves %p', (given, expected) => {
    expect(resolveAdminStatuses(given)).toEqual(expected)
  })

  // Scenario: a status that is blank or too long. Expected: the module fails at boot naming the option.
  it.each([
    [{ active: '' }, 'statuses.active'],
    [{ suspended: '   ' }, 'statuses.suspended'],
    [{ suspended: 'x'.repeat(65) }, 'statuses.suspended']
  ])('refuses %p', (given, name) => {
    expect(() => resolveAdminStatuses(given)).toThrow(name)
  })

  // Scenario: the defaults object. Expected: it cannot be changed by a caller.
  it('freezes the defaults', () => {
    expect(Object.isFrozen(DEFAULT_ADMIN_STATUSES)).toBe(true)
  })
})

describe('assertSuspendedIsBlocked', () => {
  // Scenario: a suspended status the gate blocks, in another case. Expected: accepted.
  it('accepts a status the gate blocks, whatever its case', () => {
    expect(() =>
      assertSuspendedIsBlocked({ active: 'active', suspended: 'suspended' }, ['SUSPENDED'])
    ).not.toThrow()
  })

  // Scenario: a suspended status the gate does not block. Expected: a boot error naming both options.
  it('refuses a status that would still let the account sign in', () => {
    expect(() =>
      assertSuspendedIsBlocked({ active: 'active', suspended: 'paused' }, ['BANNED'])
    ).toThrow(/statuses\.suspended.*blockedStatuses/)
  })
})
