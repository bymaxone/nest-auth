/**
 * Unit tests for {@link SetPasswordDto}.
 *
 * Pure DTO validation: the bounds of the new password and of the optional refresh token, and the
 * constraint a client reads when a value is not text.
 *
 * @layer DTO
 */

import { plainToInstance } from 'class-transformer'
import { validate } from 'class-validator'

import { SetPasswordDto } from './set-password.dto'

function buildDto(overrides: Partial<SetPasswordDto> = {}): SetPasswordDto {
  const dto = new SetPasswordDto()
  dto.newPassword = 'a-long-enough-password'
  return Object.assign(dto, overrides)
}

/** The constraint names a property was refused for. */
async function constraintsOf(dto: SetPasswordDto, property: string): Promise<string[]> {
  const errors = await validate(dto)
  return Object.keys(errors.find((e) => e.property === property)?.constraints ?? {})
}

describe('SetPasswordDto', () => {
  it('should pass validation with a password alone and with a refresh token', async () => {
    expect(await validate(buildDto())).toHaveLength(0)
    expect(await validate(buildDto({ refreshToken: 'a-token' }))).toHaveLength(0)
  })

  it('should accept a password of 8 and of 128 characters', async () => {
    expect(await validate(buildDto({ newPassword: 'a'.repeat(8) }))).toHaveLength(0)
    expect(await validate(buildDto({ newPassword: 'a'.repeat(128) }))).toHaveLength(0)
  })

  it.each([
    ['a password of 7 characters', 'a'.repeat(7), 'minLength'],
    ['a password of 129 characters', 'a'.repeat(129), 'maxLength']
  ])('should refuse %s by %s', async (_label, newPassword, constraint) => {
    expect(await constraintsOf(buildDto({ newPassword }), 'newPassword')).toContain(constraint)
  })

  it('should refuse an empty and an over-long refresh token', async () => {
    expect(await constraintsOf(buildDto({ refreshToken: '' }), 'refreshToken')).toContain(
      'isNotEmpty'
    )
    expect(
      await constraintsOf(buildDto({ refreshToken: 'a'.repeat(2049) }), 'refreshToken')
    ).toContain('maxLength')
    expect(await validate(buildDto({ refreshToken: 'a'.repeat(2048) }))).toHaveLength(0)
  })

  it('should name the string constraint when a value is not text', async () => {
    const bad = plainToInstance(SetPasswordDto, { newPassword: 12345678, refreshToken: 7 })

    expect(await constraintsOf(bad, 'newPassword')).toContain('isString')
    expect(await constraintsOf(bad, 'refreshToken')).toContain('isString')
  })
})
