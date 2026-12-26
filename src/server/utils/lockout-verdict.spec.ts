/**
 * Unit tests for the lockout verdict of a password re-proof and of a second-factor code.
 *
 * Layer: unit.
 * Goal: every branch answers the verdict the counter's own answer dictates, and calls the counter
 * operations in the order the design needs.
 * Mocks: the brute-force counter, as plain functions with a recorded call order.
 *
 * @layer Test
 */

import { settleCode, settleReproof } from './lockout-verdict'

/** A counter whose every answer is "nothing locked", recording the order of calls. */
function counter(
  over: {
    isLockedOut?: boolean
    failure?: { crossed: boolean; locked: boolean }
    success?: { locked: boolean }
  } = {}
): {
  isLockedOut: jest.Mock
  settleFailure: jest.Mock
  settleSuccess: jest.Mock
  resetFailures: jest.Mock
  calls: string[]
} {
  const calls: string[] = []
  const record = (name: string, answer: unknown): jest.Mock =>
    jest.fn().mockImplementation(() => {
      calls.push(name)
      return Promise.resolve(answer)
    })
  return {
    isLockedOut: record('isLockedOut', over.isLockedOut ?? false),
    settleFailure: record('settleFailure', over.failure ?? { crossed: false, locked: false }),
    settleSuccess: record('settleSuccess', over.success ?? { locked: false }),
    resetFailures: record('resetFailures', undefined),
    calls
  }
}

describe('settleReproof', () => {
  // Scenario: the cheap read already finds the counter locked. Expected: 'locked' before the password
  // is hashed. Why: a locked account must not be an amplifier of the KDF.
  it('answers locked before comparing when the counter is already locked', async () => {
    const c = counter({ isLockedOut: true })
    const compare = jest.fn().mockResolvedValue(true)

    await expect(settleReproof(c, 'id', compare)).resolves.toBe('locked')

    expect(compare).not.toHaveBeenCalled()
    expect(c.settleFailure).not.toHaveBeenCalled()
    expect(c.settleSuccess).not.toHaveBeenCalled()
  })

  // Scenario: a wrong password under the limit. Expected: 'wrong', one failure counted.
  it('counts a wrong password and answers wrong while under the limit', async () => {
    const c = counter()

    await expect(settleReproof(c, 'id', () => Promise.resolve(false))).resolves.toBe('wrong')

    expect(c.settleFailure.mock.calls).toEqual([['id']])
    expect(c.settleSuccess).not.toHaveBeenCalled()
  })

  // Scenario: a wrong password whose failure lands past the threshold. Expected: 'locked'. Why:
  // the answer must not depend on which parallel attempt happened to be first.
  it('answers locked for a wrong password counted past the threshold', async () => {
    const c = counter({ failure: { crossed: false, locked: true } })

    await expect(settleReproof(c, 'id', () => Promise.resolve(false))).resolves.toBe('locked')
  })

  // Scenario: a right password under the limit. Expected: 'ok', the counter cleared in the settle step.
  it('clears the counter and answers ok for a right password under the limit', async () => {
    const c = counter()

    await expect(settleReproof(c, 'id', () => Promise.resolve(true))).resolves.toBe('ok')

    expect(c.settleSuccess.mock.calls).toEqual([['id', { reset: true }]])
    expect(c.settleFailure).not.toHaveBeenCalled()
  })

  // Scenario: a right password that arrives after the counter passed the limit. Expected: 'locked',
  // the very answer a wrong one gets. Why: a right guess after the limit must not succeed.
  it('answers locked for a right password found past the threshold', async () => {
    const c = counter({ success: { locked: true } })

    await expect(settleReproof(c, 'id', () => Promise.resolve(true))).resolves.toBe('locked')
  })
})

describe('settleCode', () => {
  // Scenario: a wrong code. Expected: counted, never claimed, 'wrong'.
  it('counts a wrong code without claiming it', async () => {
    const c = counter()
    const claim = jest.fn().mockResolvedValue(true)

    await expect(settleCode(c, 'id', { valid: false, claim })).resolves.toBe('wrong')

    expect(claim).not.toHaveBeenCalled()
    expect(c.calls).toEqual(['settleFailure'])
  })

  // Scenario: a wrong code counted past the threshold. Expected: 'locked'.
  it('answers locked for a wrong code counted past the threshold', async () => {
    const c = counter({ failure: { crossed: false, locked: true } })

    await expect(
      settleCode(c, 'id', { valid: false, claim: () => Promise.resolve(true) })
    ).resolves.toBe('locked')
  })

  // Scenario: a right code under the limit that wins its claim. Expected: 'ok'; the counter is read
  // without clearing, the code is claimed, and only then cleared.
  it('claims a right code after a non-clearing read and clears once the claim wins', async () => {
    const c = counter()
    const claim = jest.fn().mockImplementation(() => {
      c.calls.push('claim')
      return Promise.resolve(true)
    })

    await expect(settleCode(c, 'id', { valid: true, claim })).resolves.toBe('ok')

    expect(c.settleSuccess.mock.calls).toEqual([['id', { reset: false }]])
    expect(c.calls).toEqual(['settleSuccess', 'claim', 'resetFailures'])
  })

  // Scenario: a right code found past the threshold. Expected: 'locked' and the code is not spent.
  it('refuses a right code on a locked counter before spending it', async () => {
    const c = counter({ success: { locked: true } })
    const claim = jest.fn().mockResolvedValue(true)

    await expect(settleCode(c, 'id', { valid: true, claim })).resolves.toBe('locked')

    expect(claim).not.toHaveBeenCalled()
    expect(c.resetFailures).not.toHaveBeenCalled()
  })

  // Scenario: a replayed right code, whose claim is lost. Expected: counted as a failure and the
  // counter never cleared. Why: a replay must not lower the counter.
  it('counts a replayed code and never clears the counter', async () => {
    const c = counter()

    await expect(
      settleCode(c, 'id', { valid: true, claim: () => Promise.resolve(false) })
    ).resolves.toBe('wrong')

    expect(c.settleFailure.mock.calls).toEqual([['id']])
    expect(c.resetFailures).not.toHaveBeenCalled()
  })

  // Scenario: a replayed code whose failure lands past the threshold. Expected: 'locked'.
  it('answers locked for a replay counted past the threshold', async () => {
    const c = counter({ failure: { crossed: false, locked: true } })

    await expect(
      settleCode(c, 'id', { valid: true, claim: () => Promise.resolve(false) })
    ).resolves.toBe('locked')
  })
})
