import { NO_CONTROL_CHARACTERS } from '../dto/no-control-characters'
import { hasControlCharacter } from './identifier-text'

describe('hasControlCharacter', () => {
  // Scenario: every code point from U+0000 to U+00A0, then a sample above, one at a time.
  // Rule: the guards and the request DTO rule refuse the same characters, so a tenant id a DTO
  // admits is never one a guard refuses for its charset, and the reverse.
  it.each([
    ...Array.from({ length: 0xa1 }, (_unused, codePoint) => codePoint),
    0xad,
    0x2028,
    0x2029,
    0xfeff,
    0x1f600
  ])('agrees with the DTO rule on U+%s', (codePoint) => {
    const character = String.fromCodePoint(codePoint)

    expect(hasControlCharacter(character)).toBe(!NO_CONTROL_CHARACTERS.test(character))
  })

  // Scenario: the three ranges. Rule: C0, DEL and C1 are refused, the printable edges are not.
  it.each([
    [0x00, true],
    [0x1f, true],
    [0x20, false],
    [0x7e, false],
    [0x7f, true],
    [0x80, true],
    [0x9f, true],
    [0xa0, false]
  ])('answers for U+%s', (codePoint, expected) => {
    expect(hasControlCharacter(`a${String.fromCodePoint(codePoint)}b`)).toBe(expected)
  })

  // Scenario: an empty text. Rule: it holds no control character, whatever the DTO rule says of
  // a text with no character at all.
  it('does not read an empty text as holding a control character', () => {
    expect(hasControlCharacter('')).toBe(false)
  })
})
