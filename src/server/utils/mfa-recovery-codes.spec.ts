/**
 * Unit tests — verifyRecoveryCode
 *
 * Pins the answer for an account that stores no digests at all: the stored list is optional on
 * the account record, and an absent list must read as "no match" (`-1`), never as a match at
 * some position.
 */

import * as secureToken from '../crypto/secure-token'
import { digestRecoveryCode, verifyRecoveryCode } from './mfa-recovery-codes'

const KEY = 'recovery-hmac-key'

/** Runs one verification and counts the digest derivations and constant-time compares it made. */
async function countWork(
  code: string,
  hashedCodes: readonly string[] | null | undefined
): Promise<{ result: number; derivations: number; compares: number }> {
  const hmacSpy = jest.spyOn(secureToken, 'hmacSha256')
  const compareSpy = jest.spyOn(secureToken, 'timingSafeCompare')
  try {
    const result = await verifyRecoveryCode(code, hashedCodes, KEY, ['retired-key'])
    return {
      result,
      derivations: hmacSpy.mock.calls.length,
      compares: compareSpy.mock.calls.length
    }
  } finally {
    hmacSpy.mockRestore()
    compareSpy.mockRestore()
  }
}

describe('verifyRecoveryCode', () => {
  // Scenario: an account with no stored digest list, and a code the current key would digest.
  // Expected: `-1`. Why: an absent list holds nothing to match, so any other answer would let a
  // caller spend a code the account never had.
  it('answers -1 when the account stores no digests', async () => {
    await expect(verifyRecoveryCode('1234-5678-9012', undefined, KEY, [])).resolves.toBe(-1)
  })

  // Scenario: a list that is absent, `null` (as a repository may return it) or empty. Expected:
  // the same `-1` after the same work — every candidate derived, nothing compared. Why: an
  // account with no codes must answer like the empty list callers used to pass, with no early
  // return that skips the derivations a wrong code pays for.
  it('does the same work for an absent, null or empty list', async () => {
    const empty = await countWork('1234-5678-9012', [])

    expect(empty).toEqual({ result: -1, derivations: 2, compares: 0 })
    await expect(countWork('1234-5678-9012', undefined)).resolves.toEqual(empty)
    await expect(countWork('1234-5678-9012', null)).resolves.toEqual(empty)
  })

  // Scenario: the same stored list checked with a wrong code and with a matching one. Expected:
  // the same derivations and compares, one compare per candidate per digest. Why: the scan runs
  // to completion, so the work done does not tell a wrong code from a right one.
  it('does the same work for a wrong code as for a matching one', async () => {
    const code = '1234-5678-9012'
    const stored = [digestRecoveryCode('other-1', KEY), digestRecoveryCode(code, KEY)]

    const wrong = await countWork('9999-9999-9999', stored)
    const right = await countWork(code, stored)

    expect(wrong).toEqual({ result: -1, derivations: 2, compares: 4 })
    expect(right).toEqual({ result: 1, derivations: 2, compares: 4 })
  })

  // Scenario: an empty digest list. Expected: `-1`. Why: an empty list is the other way an
  // account can hold no codes, and it must answer the same as an absent one.
  it('answers -1 when the stored list is empty', async () => {
    await expect(verifyRecoveryCode('1234-5678-9012', [], KEY, [])).resolves.toBe(-1)
  })

  // Scenario: the code's digest stored second of three. Expected: index 1. Why: the caller uses the
  // index to find the digest it spends, so it must name the matching position.
  it('answers the index of the matching digest', async () => {
    const code = '1234-5678-9012'
    const stored = [
      digestRecoveryCode('other-1', KEY),
      digestRecoveryCode(code, KEY),
      digestRecoveryCode('other-2', KEY)
    ]

    await expect(verifyRecoveryCode(code, stored, KEY, [])).resolves.toBe(1)
  })
})
