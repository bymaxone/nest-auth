/**
 * Unit tests for the `sessions_revoked` rows of the scheduled path of {@link AccountDeletionService}:
 * each sweep stores its row after the write that follows it, and a refused row answers 503 without
 * hiding the failure of that write.
 *
 * @layer Test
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

/** Lets everything that can run without waiting on a timer or the network run. */
const flush = (): Promise<void> => new Promise((resolve) => setImmediate(resolve))

/** Makes `events.settle` wait until `release` is called, so a test can see what runs meanwhile. */
function holdSettle(events: { settle: jest.Mock }): { release: () => void } {
  let release: () => void = () => undefined
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  events.settle.mockImplementation(() => gate)
  return { release: () => release() }
}

const rowsIn = (calls: Calls): string[] => calls.filter((call) => call.startsWith('row:'))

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

  // Scenario: an account is scheduled while the event store has not answered yet. Expected: the
  // `account_deletion_scheduled` event was handed to it and no sweep has stored its row; once it
  // answers, each of the two sweeps stores one row after the date, which was written before the event.
  it('stores no row of a schedule until its event is settled, then one for each of the two sweeps', async () => {
    const { service, calls, events } = build(user())
    sweepsStoring(calls)
    const held = holdSettle(events)

    const scheduling = service.deleteAccount(CALLER, 'pw', CONTEXT)
    await flush()

    expect(events.settle).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'account_deletion_scheduled' })
    )
    expect(rowsIn(calls)).toEqual([])
    held.release()
    await scheduling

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

  // Scenario: a scheduled account is cancelled while the event store has not answered yet.
  // Expected: the date was cleared and the `account_deletion_cancelled` event handed to the store,
  // and the sweep has stored no row; once the store answers, the sweep stores its row.
  it('stores no row of a cancel until its event is settled, with the date already cleared', async () => {
    const { service, calls, events } = build(
      user({ deletionScheduledAt: new Date(Date.now() + DAY) })
    )
    sweepsStoring(calls)
    const held = holdSettle(events)

    const cancelling = service.cancel(REF, CONTEXT)
    await flush()

    expect(calls).toContain('clear')
    expect(events.settle).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'account_deletion_cancelled' })
    )
    expect(rowsIn(calls)).toEqual([])
    held.release()
    await cancelling

    expect(rowsIn(calls)).toEqual(['row:all_sessions_revoked'])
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
