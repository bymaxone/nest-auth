/**
 * Unit tests for {@link DeleteAccountDto}.
 *
 * Pure DTO validation: the password is optional, and when present it is a bounded string.
 *
 * @layer DTO
 */

import { validate } from 'class-validator'

import { DeleteAccountDto } from './delete-account.dto'

function buildDto(password?: unknown): DeleteAccountDto {
  const dto = new DeleteAccountDto()
  if (password !== undefined) Object.assign(dto, { password })
  return dto
}

describe('DeleteAccountDto', () => {
  // An account with no password proves itself by a recent sign-in and has nothing to send.
  it('accepts a body without a password', async () => {
    expect(await validate(buildDto())).toHaveLength(0)
  })

  it.each([
    ['a one-character password', 'a'],
    ['a 128-character password', 'a'.repeat(128)]
  ])('accepts %s', async (_label, password) => {
    expect(await validate(buildDto(password))).toHaveLength(0)
  })

  // Bounded at both ends: empty proves nothing, and an unbounded one is a cheap way to make
  // someone else pay for a key derivation.
  it.each([
    ['an empty password', ''],
    ['a password over 128 characters', 'a'.repeat(129)],
    ['a non-string password', 42]
  ])('refuses %s', async (_label, password) => {
    const errors = await validate(buildDto(password))

    expect(errors.map((e) => e.property)).toEqual(['password'])
  })
})
