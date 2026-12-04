/**
 * @fileoverview The order a sign-in reads an account in: the token epoch first, the record second.
 *
 * @layer Test
 */

import { readEpochThenLoad } from './read-epoch-then-load'
import type { AuthUser } from '../interfaces/user-repository.interface'

const REF = { id: 'u1', tenantId: 't1' } as AuthUser
const FRESH: AuthUser = { ...REF, status: 'fresh' }

/** Collaborators that record the order they were asked in. */
function recording(record: AuthUser | null) {
  const order: string[] = []
  const tokens = {
    readEpoch: jest.fn(async () => (order.push('readEpoch'), 9))
  }
  const repo = {
    findById: jest.fn(async () => (order.push('findById'), record))
  }
  return { order, tokens, repo }
}

describe('readEpochThenLoad', () => {
  // Scenario: an account resolved earlier in the request. Expected: the epoch is read, then the
  // record is loaded by id and tenant. Why: read the other way round, a revocation between the
  // two reads is in neither.
  it('reads the epoch before it loads the record, and returns both', async () => {
    const { order, tokens, repo } = recording(FRESH)

    await expect(readEpochThenLoad(tokens, repo, REF)).resolves.toStrictEqual({
      epoch: 9,
      account: FRESH
    })

    expect(order).toStrictEqual(['readEpoch', 'findById'])
    expect(tokens.readEpoch).toHaveBeenCalledWith('u1', 't1', 'dashboard')
    expect(repo.findById).toHaveBeenCalledWith({ id: 'u1', tenantId: 't1' })
  })

  // Scenario: the account is gone. Expected: null, not a throw; the caller decides the refusal.
  it('answers null for an account that no longer exists', async () => {
    const { tokens, repo } = recording(null)

    await expect(readEpochThenLoad(tokens, repo, REF)).resolves.toStrictEqual({
      epoch: 9,
      account: null
    })
  })

  // Scenario: an account this request created. Expected: the epoch is read and the record is
  // not loaded again. Why: nothing could have revoked an account that did not exist a moment ago.
  it('does not load again when told the account was just created', async () => {
    const { order, tokens, repo } = recording(FRESH)

    await expect(readEpochThenLoad(tokens, repo, REF, false)).resolves.toStrictEqual({
      epoch: 9,
      account: REF
    })

    expect(order).toStrictEqual(['readEpoch'])
    expect(repo.findById).not.toHaveBeenCalled()
  })
})
