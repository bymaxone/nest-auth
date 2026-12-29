/**
 * @fileoverview The case of the user deletion conformance kit that runs a cancel and a claim at once:
 * the one rule the port keeps by deciding with the write, not before it.
 *
 * A real adapter has no point to pause at, so the case starts both calls together, in each order, and
 * accepts only the two results that are consistent. A pass on one run does not prove the adapter
 * atomic: a store that checks and then writes in two steps can win every race it is given. The
 * specs of this kit hold such a store open with a gate, to show the case fails it when the calls
 * interleave.
 *
 * @layer Testing
 */

import { expectEqual, together } from './case-kit'
import {
  dueDate,
  type DeletionAccount,
  type DeletionKit,
  type DeletionKitCase
} from './user-deletion-case-kit'

/** The answers of a racing cancel and claim, and what the row holds afterwards. */
interface Result {
  answers: { cancel: string; begin: string }
  scheduled: string | null
  claimed: boolean
}

/** Starts the cancel and the claim of an account, one before the other, and reads what they left. */
async function race(
  kit: DeletionKit,
  account: DeletionAccount,
  cancelFirst: boolean
): Promise<Result> {
  const cancel = (): Promise<string> => kit.cancelAnswer(account)
  const begin = (): Promise<string> => kit.beginAnswer(account, dueDate(1))
  let started: [Promise<string>, Promise<string>]
  if (cancelFirst) {
    const first = cancel()
    started = [first, begin()]
  } else {
    const second = begin()
    started = [cancel(), second]
  }
  const [cancelled, begun] = await together(started)
  const row = await kit.stamp(account)
  return {
    answers: { cancel: cancelled, begin: begun },
    scheduled: row.scheduled,
    claimed: row.started !== null
  }
}

/** The two results a cancel and a claim made at once may leave: the cancel took effect, or the claim did. */
const CONSISTENT: readonly Result[] = [
  { answers: { cancel: 'cancelled', begin: 'not_scheduled' }, scheduled: null, claimed: false },
  {
    answers: { cancel: 'in_progress', begin: 'begun' },
    scheduled: dueDate(1).toISOString(),
    claimed: true
  }
]

async function cancelAndClaimAtOnce(kit: DeletionKit): Promise<void> {
  for (const cancelFirst of [true, false]) {
    const account = await kit.seed(kit.freshTenant())
    await kit.schedule(account, dueDate(1))
    const result = await race(kit, account, cancelFirst)
    const consistent = CONSISTENT.some((c) => JSON.stringify(c) === JSON.stringify(result))
    expectEqual(
      consistent,
      true,
      `a cancel and a claim at once must leave one of ${JSON.stringify(CONSISTENT)}, got ${JSON.stringify(result)}`
    )
  }
}

/** The cancel and claim race case. */
export const raceCases: DeletionKitCase[] = [
  { name: 'race.cancel-against-begin', run: cancelAndClaimAtOnce }
]
