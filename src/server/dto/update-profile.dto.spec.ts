/**
 * Unit tests for {@link UpdateProfileDto}.
 *
 * Pure DTO validation: the name is required and bounded exactly as at registration.
 *
 * @layer DTO
 */

import { validate } from 'class-validator'

import { UpdateProfileDto } from './update-profile.dto'

function buildDto(name?: unknown): UpdateProfileDto {
  const dto = new UpdateProfileDto()
  if (name !== undefined) Object.assign(dto, { name })
  return dto
}

describe('UpdateProfileDto', () => {
  it.each([
    ['a two-character name', 'Jo'],
    ['a 128-character name', 'a'.repeat(128)]
  ])('accepts %s', async (_label, name) => {
    expect(await validate(buildDto(name))).toHaveLength(0)
  })

  it.each([
    ['a missing name', undefined],
    ['an empty name', ''],
    ['a one-character name', 'J'],
    ['a name over 128 characters', 'a'.repeat(129)],
    ['a non-string name', 42]
  ])('refuses %s', async (_label, name) => {
    const errors = await validate(buildDto(name))

    expect(errors.map((e) => e.property)).toEqual(['name'])
  })
})
