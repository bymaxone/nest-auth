/**
 * Unit tests — effectiveAccountState
 *
 * The one place that turns a user row into "may it act": a host block wins, then a scheduled
 * deletion, else ok. Pure function, no mocks.
 */

import { AuthException } from '../errors/auth-exception'
import { assertAccountUsable, effectiveAccountState } from './assert-not-blocked'

const BLOCKED = ['BANNED', 'INACTIVE', 'SUSPENDED']
const DUE = new Date('2030-01-01T00:00:00.000Z')

describe('effectiveAccountState', () => {
  it('is ok for an active row with no scheduled deletion', () => {
    expect(effectiveAccountState({ status: 'ACTIVE', deletionScheduledAt: null }, BLOCKED)).toEqual(
      {
        kind: 'ok'
      }
    )
  })

  it('is ok when the adapter does not carry the column at all', () => {
    expect(effectiveAccountState({ status: 'ACTIVE' }, BLOCKED)).toEqual({ kind: 'ok' })
  })

  it('is pending_deletion, with the due date, for a scheduled row whose status is not blocked', () => {
    expect(effectiveAccountState({ status: 'ACTIVE', deletionScheduledAt: DUE }, BLOCKED)).toEqual({
      kind: 'pending_deletion',
      deleteAfter: DUE
    })
  })

  it('lets a host block win over a scheduled deletion, compared case-insensitively', () => {
    expect(effectiveAccountState({ status: 'banned', deletionScheduledAt: DUE }, BLOCKED)).toEqual({
      kind: 'blocked',
      status: 'banned'
    })
  })

  it('is blocked for a blocked status with no scheduled deletion', () => {
    expect(
      effectiveAccountState({ status: 'SUSPENDED', deletionScheduledAt: null }, BLOCKED)
    ).toEqual({
      kind: 'blocked',
      status: 'SUSPENDED'
    })
  })
})

describe('assertAccountUsable', () => {
  const rejection = (user: Parameters<typeof assertAccountUsable>[0]) => {
    try {
      assertAccountUsable(user, BLOCKED)
    } catch (error) {
      const exception = error as AuthException
      const body = exception.getResponse() as { error: { code: string; details: unknown } }
      return { code: body.error.code, details: body.error.details, status: exception.getStatus() }
    }
    throw new Error('expected a rejection')
  }

  it('lets an unscheduled active account through', () => {
    expect(() =>
      assertAccountUsable({ status: 'ACTIVE', deletionScheduledAt: null }, BLOCKED)
    ).not.toThrow()
  })

  it('refuses a scheduled account with 403 and the due date', () => {
    expect(rejection({ status: 'ACTIVE', deletionScheduledAt: DUE })).toEqual({
      code: 'auth.account_pending_deletion',
      details: { deleteAfter: DUE.toISOString() },
      status: 403
    })
  })

  it('names the host block, not the deletion, when both apply', () => {
    expect(rejection({ status: 'BANNED', deletionScheduledAt: DUE }).code).toBe(
      'auth.account_banned'
    )
  })
})
