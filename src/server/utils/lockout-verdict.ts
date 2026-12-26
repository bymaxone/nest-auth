/**
 * @fileoverview The verdict of one attempt at a secret that has a failure counter, settled against
 * that counter so that attempts running in parallel cannot out-number the budget.
 *
 * @layer Utility
 */

import type { BruteForceService } from '../services/brute-force.service'
import { pinned } from './settle'

/** What an attempt is answered with: accepted, refused as a wrong secret, or refused as locked. */
export type LockoutVerdict = 'ok' | 'wrong' | 'locked'

/** The counter operations a verdict needs; {@link BruteForceService} provides them. */
type Counter = Pick<BruteForceService, 'isLockedOut' | 'settleFailure' | 'settleSuccess'>

/** Counts one failure and reads whether the counter was already past the threshold. */
async function failed(counter: Counter, identifier: string): Promise<LockoutVerdict> {
  return (await pinned(counter.settleFailure(identifier))).locked ? 'locked' : 'wrong'
}

/**
 * Settles one password re-proof against its counter.
 *
 * The cheap read answers an account that is already locked before the password is hashed. Past it,
 * a wrong password is counted and a right one clears the counter, each in one step that also reports
 * whether the counter was past the threshold, so a wrong password and a right one tried after the
 * limit receive the same `locked` verdict whatever the other attempts in flight did.
 *
 * @param counter - The brute-force counter.
 * @param identifier - The identifier the flow counts under.
 * @param compare - Hashes and compares the submitted password; runs only when the read finds no lockout.
 */
export async function settleReproof(
  counter: Counter,
  identifier: string,
  compare: () => Promise<boolean>
): Promise<LockoutVerdict> {
  if (await pinned(counter.isLockedOut(identifier))) return 'locked'
  if (!(await pinned(compare()))) return await pinned(failed(counter, identifier))
  const { locked } = await pinned(counter.settleSuccess(identifier, { reset: true }))
  return locked ? 'locked' : 'ok'
}

/** A second-factor code once checked against the secret, and the claim that spends it. */
export interface CodeProof {
  /** Whether the code is right for the account: the check that carries no state. */
  readonly valid: boolean
  /** Spends the code for one use; resolves `false` when another attempt already did. */
  readonly claim: () => Promise<boolean>
}

/**
 * Settles one second-factor code against its counter.
 *
 * A wrong code is counted. A right one first asks the counter whether it is past the threshold,
 * without clearing it, so a locked account is refused before the code is spent; then it claims the
 * code, and only a claim that won clears the counter. A claim that lost is a replay and is counted
 * as a failure: a replayed code never lowers the counter.
 *
 * The final clear is its own step after the claim, so it is not atomic with the read before it.
 *
 * @param counter - The brute-force counter.
 * @param identifier - The identifier the flow counts under.
 * @param proof - The code's verdict and the claim that spends it.
 */
export async function settleCode(
  counter: Counter & Pick<BruteForceService, 'resetFailures'>,
  identifier: string,
  proof: CodeProof
): Promise<LockoutVerdict> {
  if (!proof.valid) return await pinned(failed(counter, identifier))
  const { locked } = await pinned(counter.settleSuccess(identifier, { reset: false }))
  if (locked) return 'locked'
  if (!(await pinned(proof.claim()))) return await pinned(failed(counter, identifier))
  await pinned(counter.resetFailures(identifier))
  return 'ok'
}
