/**
 * Unit tests for the `sessions_revoked` rows of the scheduled path of {@link AccountDeletionService}:
 * each sweep stores its row after the write that follows it, and a refused row answers 503 without
 * hiding the failure of that write.
 *
 * @layer Service
 */

import { AUTH_ERROR_CODES } from '../errors/auth-error-codes'
import { AuthException } from '../errors/auth-exception'
import { revokeEverySession as revokeEverySession_ } from '../utils/session-revocation'
import {
  build,
  CALLER,
  CONTEXT,
  DAY,
  REF,
  codeOf,
  refusal,
  user,
  type Calls
} from './__tests__/account-deletion.scheduling.fixtures'

jest.mock('../utils/session-revocation', () => ({ revokeEverySession: jest.fn() }))

const revokeEverySession = jest.mocked(revokeEverySession_)

describe('AccountDeletionService, the sessions_revoked rows of a sweep', () => {
  /** Wires every sweep to a row that logs itself as `row:<reason>`, refusing the listed reasons. */
  function sweepsStoring(calls: Calls, refused: readonly string[] = []): void {
    revokeEverySession.mockImplementation(async (_r, _h, _l, input: { reason: string }) => {
      calls.push(`revoke:${input.reason}`)
      return async () => {
        calls.push(`row:${input.reason}`)
        if (refused.includes(input.reason))
          throw new AuthException(AUTH_ERROR_CODES.SERVICE_UNAVAILABLE)
      }
    })
  }

  // Scenario: an account is scheduled. Expected: the date is written and the event settled before
  // either sweep stores its row, and each of the two sweeps stores one.
  it('stores the rows of both sweeps after the schedule is written and its event settled', async () => {
    const { service, calls } = build(user())
    sweepsStoring(calls)

    await service.deleteAccount(CALLER, 'pw', CONTEXT)

    expect(calls.slice(-2)).toEqual(['row:all_sessions_revoked', 'row:all_sessions_revoked'])
    expect(calls.indexOf('schedule')).toBeLessThan(calls.indexOf('row:all_sessions_revoked'))
  })

  // Scenario: the row of the first sweep is refused on a schedule. Expected: 503, with the date
  // written and the second sweep's row still attempted.
  it('answers 503 for a refused row with the date written and the other row attempted', async () => {
    const { service, calls } = build(user())
    let seen = 0
    revokeEverySession.mockImplementation(async (_r, _h, _l, input: { reason: string }) => {
      calls.push(`revoke:${input.reason}`)
      const mine = (seen += 1)
      return async () => {
        calls.push(`row:${mine}`)
        if (mine === 1) throw new AuthException(AUTH_ERROR_CODES.SERVICE_UNAVAILABLE)
      }
    })

    const error = await refusal(service.deleteAccount(CALLER, 'pw', CONTEXT))

    expect(codeOf(error)).toBe(AUTH_ERROR_CODES.SERVICE_UNAVAILABLE)
    expect(calls).toEqual(expect.arrayContaining(['schedule', 'row:1', 'row:2']))
  })

  // Scenario: a scheduled account is cancelled. Expected: the date is cleared before the row.
  it('stores the row of a cancel after the date is cleared', async () => {
    const { service, calls } = build(user({ deletionScheduledAt: new Date(Date.now() + DAY) }))
    sweepsStoring(calls)

    await service.cancel(REF, CONTEXT)

    expect(calls.indexOf('clear')).toBeLessThan(calls.indexOf('row:all_sessions_revoked'))
  })

  // Scenario: the row of a cancel is refused. Expected: 503 after the date was cleared.
  it('answers 503 for the refused row of a cancel with the date cleared', async () => {
    const { service, calls } = build(user({ deletionScheduledAt: new Date(Date.now() + DAY) }))
    sweepsStoring(calls, ['all_sessions_revoked'])

    const error = await refusal(service.cancel(REF, CONTEXT))

    expect(codeOf(error)).toBe(AUTH_ERROR_CODES.SERVICE_UNAVAILABLE)
    expect(calls).toContain('clear')
  })

  // Scenario: the write of a cancel fails after its sweep ran, and the row is refused too.
  // Expected: the write's error is the one raised, and the row was attempted.
  it('raises the failure of the write, not the row, when both fail on a cancel', async () => {
    const { service, calls } = build(user({ deletionScheduledAt: new Date(Date.now() + DAY) }), {
      repo: {
        cancelScheduledDeletion: jest.fn(async () => {
          throw new Error('store down')
        })
      }
    })
    sweepsStoring(calls, ['all_sessions_revoked'])

    await expect(service.cancel(REF, CONTEXT)).rejects.toThrow('store down')

    expect(calls).toContain('row:all_sessions_revoked')
  })
})
