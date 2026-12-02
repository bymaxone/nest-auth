/**
 * @fileoverview Pins the keywords the declared-structure evaluator understands.
 *
 * A keyword accepted but not evaluated is a contract that looks stricter than the suite behind it. The table is declared `as const`, and Stryker's instrumenter skips every expression under an
 * `as` cast, so the mutation gate generates no mutants for its values; this spec is what holds them.
 * It states the whole value, so a changed, dropped or added entry appears as a diff here and goes
 * through review.
 *
 * @layer Test
 */

import { STRUCTURE_KEYWORDS } from './declared-structure'

/** The reviewed value. Edit it and `STRUCTURE_KEYWORDS` together, in one change. */
const EXPECTED_STRUCTURE_KEYWORDS = ['anyOf', 'oneOf', 'required']

describe('declared-structure.table', () => {
  it('keeps every value of STRUCTURE_KEYWORDS', () => {
    expect(STRUCTURE_KEYWORDS).toStrictEqual(EXPECTED_STRUCTURE_KEYWORDS)
  })
})
