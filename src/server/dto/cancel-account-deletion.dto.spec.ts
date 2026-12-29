/**
 * Unit tests for {@link CancelAccountDeletionDto}.
 *
 * Pure DTO validation: the e-mail is normalised, the password is a bounded string, and the tenant
 * and the second-factor code are optional and bounded.
 *
 * @layer DTO
 */

import 'reflect-metadata'

import { plainToInstance } from 'class-transformer'
import { validate } from 'class-validator'

import { CancelAccountDeletionDto } from './cancel-account-deletion.dto'

const VALID = { email: 'user@example.com', password: 'secret' }

function bodyOf(over: Record<string, unknown> = {}): CancelAccountDeletionDto {
  return plainToInstance(CancelAccountDeletionDto, { ...VALID, ...over })
}

async function propertiesRefused(over: Record<string, unknown>): Promise<string[]> {
  return (await validate(bodyOf(over))).map((error) => error.property)
}

describe('CancelAccountDeletionDto', () => {
  it('accepts the minimal body and a full one', async () => {
    expect(await validate(bodyOf())).toHaveLength(0)
    expect(await validate(bodyOf({ tenantId: 'tenant-1', mfaCode: '123456' }))).toHaveLength(0)
  })

  // The lockout bucket is derived from the e-mail, so a rotated letter case must not make a new one.
  it('trims and lower-cases the e-mail', () => {
    expect(bodyOf({ email: '  User@Example.COM ' }).email).toBe('user@example.com')
  })

  it.each([
    ['an invalid e-mail', { email: 'not-an-email' }, 'email'],
    ['a missing e-mail', { email: undefined }, 'email'],
    ['an e-mail over 255 characters', { email: `${'a'.repeat(250)}@example.com` }, 'email'],
    ['a missing password', { password: undefined }, 'password'],
    ['an empty password', { password: '' }, 'password'],
    ['a password over 128 characters', { password: 'a'.repeat(129) }, 'password'],
    ['a non-string password', { password: 42 }, 'password']
  ])('refuses %s', async (_label, over, property) => {
    expect(await propertiesRefused(over)).toEqual([property])
  })

  it.each([
    ['a one-character password', { password: '1' }],
    ['a 128-character password', { password: 'a'.repeat(128) }]
  ])('accepts %s', async (_label, over) => {
    expect(await validate(bodyOf(over))).toHaveLength(0)
  })

  it.each([
    ['an empty tenant', { tenantId: '' }],
    ['a tenant over 128 characters', { tenantId: 't'.repeat(129) }],
    ['a tenant with a control character', { tenantId: 'a\u0000b' }],
    ['a non-string tenant', { tenantId: 7 }]
  ])('refuses %s', async (_label, over) => {
    expect(await propertiesRefused(over)).toEqual(['tenantId'])
  })

  it.each([
    ['a TOTP code', '123456'],
    ['a recovery code', 'A1B2-C3D4-E5F6-0789-ABCD-EF01'],
    ['a lower-case recovery code', 'a1b2-c3d4-e5f6-0789-abcd-ef01']
  ])('accepts %s as the second factor', async (_label, mfaCode) => {
    expect(await validate(bodyOf({ mfaCode }))).toHaveLength(0)
  })

  it.each([
    ['a five-digit code', '12345'],
    ['a seven-digit code', '1234567'],
    ['a code with letters', '12345a'],
    ['a recovery code without hyphens', 'A1B2C3D4E5F60789ABCDEF01'],
    ['an empty code', ''],
    ['a code over 29 characters', 'A1B2-C3D4-E5F6-0789-ABCD-EF01-'],
    ['a non-string code', 123456]
  ])('refuses %s as the second factor', async (_label, mfaCode) => {
    expect(await propertiesRefused({ mfaCode })).toEqual(['mfaCode'])
  })

  // An account without MFA sends no code; whether one is owed is the service's call.
  it('accepts a body without a tenant or a code', async () => {
    expect(await validate(bodyOf({ tenantId: undefined, mfaCode: undefined }))).toHaveLength(0)
  })
})
