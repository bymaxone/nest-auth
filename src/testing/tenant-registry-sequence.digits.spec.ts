/**
 * @fileoverview The scripted sequence of the tenant registry kit names each step the same whether the values
 * it draws hold letters or not.
 *
 * Mocks: `node:crypto` `randomUUID`, so every value the kit draws is made of decimal digits only.
 *
 * @layer Testing
 */

import { runSequence } from './__tests__/tenant-sequence-script'
import { SEQUENCE_MESSAGES } from './__tests__/tenant-sequence-script-data'

let drawn = 0

jest.mock('node:crypto', () => ({
  ...jest.requireActual<typeof import('node:crypto')>('node:crypto'),
  randomUUID: (): string => {
    drawn += 1
    return `${String(drawn).padStart(12, '0')}-0000-4000-8000-000000000000`
  }
}))

/** A step whose message carries a draw the sequence shouted: the mark of an upper-cased value. */
const SHOUTED = /#\d+U/

describe('the scripted sequence with draws made of digits only', () => {
  const shouting = SEQUENCE_MESSAGES.filter(([, message]) => SHOUTED.test(message))

  it('has steps that name a shouted value', () => {
    expect(shouting.length).toBeGreaterThan(0)
  })

  it('takes its draws from the digits-only generator', async () => {
    drawn = 0
    await runSequence()
    expect(drawn).toBeGreaterThan(0)
  })

  it.each(shouting.map(([at, message]) => [at, message] as const))(
    'names step %i as it does with any other draw',
    async (at, message) => {
      expect((await runSequence(at)).failure).toBe(message)
    },
    60_000
  )
})
