/**
 * @fileoverview The predicate for "this account has a password" treats null, undefined and an empty
 * string as none, and the hash helper answers the stored hash or null.
 *
 * @layer Test
 */

import type { AuthUser } from '../interfaces/user-repository.interface'
import { hasPassword, passwordHashOrNull } from './has-password'

const withHash = (passwordHash: unknown): Pick<AuthUser, 'passwordHash'> =>
  ({ passwordHash }) as Pick<AuthUser, 'passwordHash'>

describe('hasPassword', () => {
  // Scenario: a host stores the absence of a password as null, undefined or an empty string.
  // Expected: each of them means "none", and only a non-empty hash means "has one".
  it.each([
    ['a stored hash', 'scrypt:abc', true],
    ['null', null, false],
    ['undefined', undefined, false],
    ['an empty string', '', false]
  ])('answers for %s', (_label, stored, expected) => {
    expect(hasPassword(withHash(stored))).toBe(expected)
  })
})

describe('passwordHashOrNull', () => {
  it.each([
    ['a stored hash', 'scrypt:abc', 'scrypt:abc'],
    ['null', null, null],
    ['undefined', undefined, null],
    ['an empty string', '', null]
  ])('normalises %s', (_label, stored, expected) => {
    expect(passwordHashOrNull(withHash(stored))).toBe(expected)
  })
})
