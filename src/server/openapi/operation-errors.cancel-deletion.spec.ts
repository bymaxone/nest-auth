/**
 * @fileoverview The withdrawal of a scheduled deletion answers the status error of a blocked
 * account that has no scheduled date, and its table row declares each code the real record service
 * answers with.
 *
 * @layer Test
 */

import { Logger } from '@nestjs/common'

import { MfaRecordService } from '../services/mfa-record.service'
import { OPERATION_ERRORS } from './operation-errors'

const ROW = OPERATION_ERRORS.accountDeletion['AccountDeletionController.cancelDeletion'] ?? []
const BLOCKED_STATUSES = ['BANNED', 'SUSPENDED', 'PENDING_APPROVAL', 'INACTIVE']

/** The record service the recovery-code proof reads through, over a store that holds `user`. */
function build(user: Record<string, unknown>): MfaRecordService {
  const repo = { findById: jest.fn().mockResolvedValue(user), updateMfa: jest.fn() }
  const redis = { setIfAbsent: jest.fn().mockResolvedValue(true), eval: jest.fn() }
  const options = { hmacKey: 'k'.repeat(48), blockedStatuses: BLOCKED_STATUSES }
  return new MfaRecordService(options as never, repo as never, null, redis as never)
}

/** The code the proof's transition answers with, or `undefined` when it goes through. */
async function answered(service: MfaRecordService): Promise<unknown> {
  try {
    await service.transitionForDeletionProof('u1', 't1', () => null)
  } catch (err) {
    return (err as { response: { error: { code: string } } }).response.error.code
  }
  return undefined
}

describe('the cancelDeletion row against the record service it reaches', () => {
  beforeEach(() => {
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined)
  })

  // Scenario: an account with no scheduled date holds each blocked status, and the proof runs a
  // recovery code through the real record service. Expected: the answer is the status error and the
  // row declares it. Why: a code the route can answer but the table omits is invisible to a client.
  it.each([
    ['BANNED', 'auth.account_banned'],
    ['SUSPENDED', 'auth.account_suspended'],
    ['PENDING_APPROVAL', 'auth.pending_approval'],
    ['INACTIVE', 'auth.account_inactive']
  ])('declares the code a %s account answers with', async (status, code) => {
    const service = build({ id: 'u1', tenantId: 't1', status, deletionScheduledAt: null })

    const got = await answered(service)

    expect(got).toBe(code)
    expect(ROW).toContain(got)
  })

  // Scenario: the same blocked account, with a scheduled date. Expected: the proof goes through, so
  // no status error and no `auth.account_pending_deletion` is answered. Why: that code is then not
  // reachable on this route, which is why the row omits it.
  it('answers nothing for a scheduled account, whatever its status', async () => {
    const date = new Date('2031-01-01T00:00:00.000Z')
    const service = build({ id: 'u1', tenantId: 't1', status: 'BANNED', deletionScheduledAt: date })

    await expect(answered(service)).resolves.toBeUndefined()
    expect(ROW).not.toContain('auth.account_pending_deletion')
  })
})
