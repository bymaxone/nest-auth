/**
 * @fileoverview The entries of a count by a key the host names are read one by one, whether the host holds them as
 * values or as accessors, and each must be a finite number that is not negative.
 *
 * @layer Test
 */

import { copyHostRecord } from './host-read'
import { USER_DIRECTORY_REPOSITORY_CONTRACT } from './repository-contracts'

const COUNT = USER_DIRECTORY_REPOSITORY_CONTRACT.count
const TOO_MUCH = 'the answer holds more than the library follows'

/** A count answer whose `byStatus` is the given dictionary. */
const answerWith = (byStatus: object): object => ({
  total: 1,
  byStatus,
  byRole: {},
  emailUnverified: 0,
  mfaEnabled: 0
})

/** The dictionary a read of `byStatus` kept. */
const statusOf = (byStatus: object): Record<string, unknown> =>
  (copyHostRecord(answerWith(byStatus), COUNT) as { byStatus: Record<string, unknown> }).byStatus

describe('the entries of a count by key', () => {
  // Scenario: entries that are zero, positive, or held by an accessor. Expected: each is kept with its value. Why: a
  // zero is a count, and an accessor entry must not be dropped for not being a plain value.
  it('keeps zero, positive and accessor-held entries', () => {
    const held = { ACTIVE: 3, BANNED: 0 }
    Object.defineProperty(held, 'PENDING', { enumerable: true, get: () => 7 })

    expect({ ...statusOf(held) }).toEqual({ ACTIVE: 3, BANNED: 0, PENDING: 7 })
  })

  // Scenario: a single entry of each kind that is not a count. Expected: the read is refused. Why: a count that is
  // negative, infinite, not a number at all or not finite cannot be told to a caller.
  it.each([
    ['a negative number', -1],
    ['an infinite number', Infinity],
    ['not a number', NaN],
    ['a string', '5'],
    ['null', null],
    ['an object', {}]
  ])('refuses an entry that is %s', (_name, entry) => {
    expect(() => statusOf({ ACTIVE: entry })).toThrow()
  })

  // Scenario: a dictionary of exactly the cap of a container, and one entry more. Expected: the first is read and the
  // second refused with the library's reason. Why: the keys of a dictionary count as nodes like those of a record.
  it('counts the entries of a dictionary against the cap of a container', () => {
    const entries = (size: number): Record<string, number> =>
      Object.fromEntries(Array.from({ length: size }, (_, index) => [`k${index}`, 1]))

    expect(Object.keys(statusOf(entries(100_000)))).toHaveLength(100_000)
    expect(() => statusOf(entries(100_001))).toThrow(
      expect.objectContaining({ cause: expect.objectContaining({ message: TOO_MUCH }) })
    )
  })
})
