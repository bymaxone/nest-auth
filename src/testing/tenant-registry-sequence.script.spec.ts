/**
 * @fileoverview Pins the scripted sequence of the tenant registry kit: the calls it makes to a correct store,
 * and the message each step names when the answer it gets is not the model's.
 *
 * @layer Testing
 */

import { positionsOf, runSequence } from './__tests__/tenant-sequence-script'
import {
  SEQUENCE_CALLS,
  SEQUENCE_LOOKUPS,
  SEQUENCE_MESSAGES,
  SEQUENCE_WRITES
} from './__tests__/tenant-sequence-script-data'

describe('the scripted sequence of the tenant registry kit', () => {
  it('passes on a correct store, and makes the calls the script states', async () => {
    const { tape, failure } = await runSequence()
    expect(failure).toBeNull()
    expect(tape).toHaveLength(SEQUENCE_CALLS)
    const writes = tape.flatMap((call, index) =>
      call.startsWith('create ') || call.startsWith('update ') ? [[index, call]] : []
    )
    expect(writes).toEqual(SEQUENCE_WRITES)
    const lookups = [
      ...new Set(tape.filter((c) => !c.startsWith('create ') && !c.startsWith('update ')))
    ]
    expect(lookups).toEqual(SEQUENCE_LOOKUPS)
  })

  it('changes a write or the lookup after it, and the step names itself', async () => {
    const { tape } = await runSequence()
    const positions = positionsOf(tape)
    expect(positions).toEqual(SEQUENCE_MESSAGES.map(([at]) => at))
    for (const [at, message] of SEQUENCE_MESSAGES) {
      expect((await runSequence(at)).failure).toBe(message)
    }
  }, 120_000)
})
