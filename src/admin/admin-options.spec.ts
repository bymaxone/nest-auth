/**
 * @fileoverview The admin status options: their defaults and the tie to the sign-in gate.
 *
 * @layer Test
 */

import {
  DEFAULT_ADMIN_STATUSES,
  assertActiveIsNotBlocked,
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

  // Scenario: `statuses` is not an object, or holds a key the module does not read. Expected: the boot fails with a
  // message that names the problem and never prints a value.
  it.each([
    ['a string', 'held', /^BymaxAuthAdminModule: statuses must be an object/],
    ['null', null, /^BymaxAuthAdminModule: statuses must be an object/],
    ['an array', [{ suspended: 'held' }], /^BymaxAuthAdminModule: statuses must be an object/],
    ['a number', 7, /^BymaxAuthAdminModule: statuses must be an object/],
    ['a misspelled key', { suspend: 'held' }, /^BymaxAuthAdminModule: statuses .*key 'suspend'/]
  ])('refuses statuses given as %s', (_name, given, refusal) => {
    expect(() => resolveAdminStatuses(given as never)).toThrow(refusal)
  })

  // Scenario: the refusals, read whole. Expected: the exact messages, so neither half can be dropped, and the
  // value of a refused key stays out.
  it('words each statuses refusal in full', () => {
    expect(() => resolveAdminStatuses('held' as never)).toThrow(
      new Error(
        'BymaxAuthAdminModule: statuses must be an object with the optional keys `active` and `suspended`.'
      )
    )
    expect(() => resolveAdminStatuses({ suspend: 'value-that-must-not-print' } as never)).toThrow(
      new Error(
        "BymaxAuthAdminModule: statuses has an unknown key 'suspend'; it may hold only `active` and `suspended`."
      )
    )
  })

  // Scenario: a status of exactly 64 characters. Expected: accepted, the bound is inclusive.
  it('accepts a status of 64 characters', () => {
    expect(resolveAdminStatuses({ suspended: 'x'.repeat(64) }).suspended).toBe('x'.repeat(64))
  })

  // Scenario: a status that is not a string. Expected: the module fails at boot naming the option, not with a TypeError.
  it.each([[5], [null], [{}]])('refuses the non-string status %p', (value) => {
    expect(() => resolveAdminStatuses({ active: value as never })).toThrow(
      'BymaxAuthAdminModule: statuses.active must be a non-blank string'
    )
  })

  // Scenario: a blank status. Expected: the message names the rule, not only the option.
  it('explains the rule in the error', () => {
    expect(() => resolveAdminStatuses({ active: '' })).toThrow(
      'BymaxAuthAdminModule: statuses.active must be a non-blank string of at most 64 characters.'
    )
  })

  // Scenario: statuses held by a class instance as prototype getters. Expected: read, never replaced by defaults.
  it('reads a status that is a getter on a prototype', () => {
    class Held {
      get active(): string {
        return 'LIVE'
      }
      get suspended(): string {
        return 'HELD'
      }
    }
    expect(resolveAdminStatuses(new Held())).toEqual({ active: 'LIVE', suspended: 'HELD' })
  })

  // Scenario: a key present with the value undefined. Expected: refused, not replaced by the default.
  it('refuses a key present with the value undefined', () => {
    expect(() => resolveAdminStatuses({ active: undefined } as never)).toThrow(
      'statuses.active must be a non-blank string'
    )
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

  // Scenario: a suspended status in capitals, with the gate listing it in lower case. Expected: accepted.
  it('accepts a capitalised suspended status that the gate lists in lower case', () => {
    expect(() =>
      assertSuspendedIsBlocked({ active: 'active', suspended: 'BANNED' }, ['banned'])
    ).not.toThrow()
  })

  // Scenario: a gate that blocks nothing, and one that blocks only other statuses. Expected: both refuse.
  it.each([[[]], [['BANNED', 'LOCKED']]])('refuses a gate blocking %p', (blocked) => {
    expect(() =>
      assertSuspendedIsBlocked({ active: 'active', suspended: 'suspended' }, blocked)
    ).toThrow(/statuses\.suspended/)
  })

  // Scenario: a suspended status the gate does not block. Expected: the error says what to do about it.
  it('tells the host how to repair the configuration', () => {
    expect(() =>
      assertSuspendedIsBlocked({ active: 'active', suspended: 'paused' }, ['BANNED'])
    ).toThrow(
      "BymaxAuthAdminModule: statuses.suspended ('paused') is not in blockedStatuses, so a suspended account could still sign in. Add it to blockedStatuses or choose another suspended status."
    )
  })

  // Scenario: a suspended status the gate does not block. Expected: a boot error naming both options.
  it('refuses a status that would still let the account sign in', () => {
    expect(() =>
      assertSuspendedIsBlocked({ active: 'active', suspended: 'paused' }, ['BANNED'])
    ).toThrow(/statuses\.suspended.*blockedStatuses/)
  })
})

describe('assertActiveIsNotBlocked', () => {
  // Scenario: no label given. Expected: the message names `statuses.active` and says why the account could not sign in.
  it('words the default refusal with the full reason', () => {
    expect(() =>
      assertActiveIsNotBlocked({ active: 'inactive', suspended: 'suspended' }, ['inactive'])
    ).toThrow(
      "BymaxAuthAdminModule: statuses.active ('inactive') is in blockedStatuses, so an account created with it could never sign in. Remove it from blockedStatuses or choose another active status."
    )
  })

  // Scenario: an active status the gate does not block. Expected: accepted.
  it('accepts an active status the gate lets through', () => {
    expect(() =>
      assertActiveIsNotBlocked({ active: 'active', suspended: 'suspended' }, ['suspended'])
    ).not.toThrow()
  })

  // Scenario: an active status the gate blocks, in another letter case. Expected: refused naming both options.
  it.each([
    ['inactive', ['INACTIVE']],
    ['INACTIVE', ['inactive']]
  ])('refuses %s listed as %p', (active, blocked) => {
    expect(() =>
      assertActiveIsNotBlocked({ active, suspended: 'suspended' }, blocked, 'platform.statuses')
    ).toThrow(/platform\.statuses\.active .*blockedStatuses/)
  })
})
