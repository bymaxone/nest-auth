/**
 * @fileoverview A value read back from Redis is accepted as an invitation only when every field has its type.
 *
 * @layer Test
 */

import { isStoredInvitation } from './invitation-record'

const valid = {
  email: 'new@example.com',
  role: 'MEMBER',
  tenantId: 'tenant-1',
  inviterUserId: 'user-1',
  createdAt: '2026-06-01T12:00:00.000Z'
}

describe('isStoredInvitation', () => {
  it('accepts a record with every field a string', () => {
    expect(isStoredInvitation(valid)).toBe(true)
  })

  // JSON that is not an object reads no field, and `null` must be refused rather than thrown on.
  it.each([
    ['null', null],
    ['a string', 'MEMBER'],
    ['a number', 5],
    ['a boolean', true],
    ['an array', [valid]]
  ])('refuses %s', (_label, value) => {
    expect(isStoredInvitation(value)).toBe(false)
  })

  // A role or tenant that is not a string must not get through on how it spells: `['MEMBER']`
  // coerces to a key of the hierarchy, so a later `Object.hasOwn` alone would let it by.
  it.each([
    ['role', 5],
    ['role', ['MEMBER']],
    ['tenantId', 5],
    ['tenantId', ['tenant-1']],
    ['email', 5],
    ['inviterUserId', 5],
    ['createdAt', 5]
  ])('refuses a record whose %s is %j', (field, value) => {
    expect(isStoredInvitation({ ...valid, [field]: value })).toBe(false)
  })

  it.each(['email', 'role', 'tenantId', 'inviterUserId', 'createdAt'])(
    'refuses a record missing %s',
    (field) => {
      const { [field]: _omitted, ...rest } = valid as Record<string, string>
      expect(isStoredInvitation(rest)).toBe(false)
    }
  )
})
