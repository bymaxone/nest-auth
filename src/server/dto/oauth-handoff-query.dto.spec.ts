/**
 * Unit tests for {@link OAuthHandoffQueryDto}.
 *
 * Pure DTO validation: the shape of the handoff code and the message a client reads when it is refused.
 *
 * @layer DTO
 */

import { validate } from 'class-validator'

import { OAuthHandoffQueryDto } from './oauth-handoff-query.dto'

async function messagesOf(code: string): Promise<string[]> {
  const dto = new OAuthHandoffQueryDto()
  dto.code = code
  const errors = await validate(dto)
  return errors.flatMap((e) => Object.values(e.constraints ?? {}))
}

describe('OAuthHandoffQueryDto', () => {
  it('should accept 64 lowercase hexadecimal characters', async () => {
    expect(await messagesOf('0123456789abcdef'.repeat(4))).toEqual([])
  })

  it.each([
    ['63 characters', 'a'.repeat(63)],
    ['65 characters', 'a'.repeat(65)],
    ['an uppercase digit', `A${'a'.repeat(63)}`],
    ['a character outside the alphabet', `g${'a'.repeat(63)}`],
    ['a prefix before a valid code', `x${'a'.repeat(64)}`],
    ['a suffix after a valid code', `${'a'.repeat(64)}x`]
  ])('should refuse %s with the documented message', async (_label, code) => {
    expect(await messagesOf(code)).toEqual(['code must be 64 lowercase hexadecimal characters'])
  })
})
