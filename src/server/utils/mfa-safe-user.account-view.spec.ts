/**
 * @fileoverview The account view carries `hasPassword` and never the stored hash or the MFA secrets.
 *
 * @layer Test
 */

import type { AuthUser } from '../interfaces/user-repository.interface'
import { toAccountView, toSafeUser } from './mfa-safe-user'

const USER: AuthUser = {
  id: 'user-1',
  email: 'user@example.test',
  name: 'User',
  role: 'member',
  tenantId: 'tenant-1',
  status: 'active',
  passwordHash: 'scrypt:abc',
  mfaEnabled: true,
  mfaSecret: 'secret',
  mfaRecoveryCodes: ['code'],
  emailVerified: true
} as AuthUser

describe('toAccountView', () => {
  // Scenario: an account with and without a stored password. Expected: the flag is a boolean
  // computed from the stored hash, whatever absent value the host uses.
  it.each([
    ['a stored hash', 'scrypt:abc', true],
    ['null', null, false],
    ['undefined', undefined, false],
    ['an empty string', '', false]
  ])('reports %s as hasPassword=%p', (_label, stored, expected) => {
    const view = toAccountView({ ...USER, passwordHash: stored } as AuthUser)

    expect(view.hasPassword).toBe(expected)
  })

  // Scenario: a response body is built from the view. Expected: no credential field rides along,
  // and the safe projection a hook receives is unchanged by the new flag.
  it('carries no credential and leaves the safe projection without the flag', () => {
    const view = toAccountView(USER)

    expect(view).not.toHaveProperty('passwordHash')
    expect(view).not.toHaveProperty('mfaSecret')
    expect(view).not.toHaveProperty('mfaRecoveryCodes')
    expect(toSafeUser(USER)).not.toHaveProperty('hasPassword')
  })

  // Scenario: the host record carries its own `hasPassword`. Expected: it cannot override the computed one.
  it('cannot be overridden by a field of the host record', () => {
    const view = toAccountView({ ...USER, passwordHash: null, hasPassword: true } as AuthUser)

    expect(view.hasPassword).toBe(false)
  })
})
