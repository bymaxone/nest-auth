/**
 * @fileoverview The `accountDeletion` option group: the grace period before a deletion is carried
 * out. Zero keeps the immediate deletion; a value above it schedules.
 */

import { PENDING_DELETION_STATUS_MARKER } from '../constants/pending-deletion'
import { assertAccountDeletionOptions, resolveAccountDeletion } from './account-deletion-options'
import type { ResolvedOptions } from './resolved-options'

describe('resolveAccountDeletion', () => {
  it('defaults to an immediate deletion', () => {
    expect(resolveAccountDeletion(undefined)).toEqual({ graceDays: 0 })
    expect(resolveAccountDeletion({})).toEqual({ graceDays: 0 })
    expect(resolveAccountDeletion({ graceDays: undefined } as never)).toEqual({ graceDays: 0 })
  })

  it.each([0, 1, 30, 90])('accepts %s days', (graceDays) => {
    expect(resolveAccountDeletion({ graceDays })).toEqual({ graceDays })
  })

  it.each([-1, 91, 1.5, Number.NaN, Number.POSITIVE_INFINITY, '7', null])(
    'refuses %p, naming the option',
    (graceDays) => {
      expect(() => resolveAccountDeletion({ graceDays } as never)).toThrow(
        /accountDeletion\.graceDays must be an integer from 0 to 90/
      )
    }
  )
})

const NO_SCHEDULING = /does not schedule deletions; accountDeletion\.graceDays accepts only 0/

describe('assertAccountDeletionOptions', () => {
  const resolved = (over: {
    graceDays?: number
    blockedStatuses?: string[]
    oauth?: object
  }): ResolvedOptions =>
    ({
      accountDeletion: { graceDays: over.graceDays ?? 0 },
      blockedStatuses: over.blockedStatuses ?? ['BANNED'],
      oauth: over.oauth
    }) as ResolvedOptions
  const on = { accountDeletion: true, passwordReset: true }

  it('asks nothing of a host that deletes at once', () => {
    expect(() =>
      assertAccountDeletionOptions(resolved({ oauth: {} }), {
        accountDeletion: false,
        passwordReset: false
      })
    ).not.toThrow()
  })

  // No component reads the grace period, so a value above zero would delete at once while the host
  // believes it schedules; the check runs after the others, which keep their own messages.
  it('refuses any grace period above zero, whatever else is configured', () => {
    expect(() => assertAccountDeletionOptions(resolved({ graceDays: 7 }), on)).toThrow(
      NO_SCHEDULING
    )
    expect(() => assertAccountDeletionOptions(resolved({ graceDays: 90, oauth: {} }), on)).toThrow(
      NO_SCHEDULING
    )
  })

  it('refuses a grace period without controllers.accountDeletion', () => {
    expect(() =>
      assertAccountDeletionOptions(resolved({ graceDays: 7 }), { ...on, accountDeletion: false })
    ).toThrow(/accountDeletion\.graceDays.*requires controllers\.accountDeletion/)
  })

  it('refuses the reserved pending marker among the blocked statuses, in any case', () => {
    expect(() =>
      assertAccountDeletionOptions(
        resolved({ graceDays: 7, blockedStatuses: [PENDING_DELETION_STATUS_MARKER.toUpperCase()] }),
        on
      )
    ).toThrow(
      '[BymaxAuthModule] blockedStatuses contains the status the library reserves for an account ' +
        'pending deletion; remove it.'
    )
  })

  it('finds the reserved marker among other blocked statuses', () => {
    expect(() =>
      assertAccountDeletionOptions(
        resolved({ graceDays: 7, blockedStatuses: ['BANNED', PENDING_DELETION_STATUS_MARKER] }),
        on
      )
    ).toThrow(/blockedStatuses contains the status the library reserves/)
  })

  it('refuses OAuth with a grace period while password reset is off', () => {
    expect(() =>
      assertAccountDeletionOptions(resolved({ graceDays: 7, oauth: {} }), {
        ...on,
        passwordReset: false
      })
    ).toThrow(
      '[BymaxAuthModule] accountDeletion.graceDays above 0 together with oauth requires ' +
        'controllers.passwordReset: an OAuth account sets a password only by resetting it, and ' +
        'cancelling a deletion takes the password.'
    )
  })

  it('asks no password reset of a host without OAuth', () => {
    expect(() =>
      assertAccountDeletionOptions(resolved({ graceDays: 7 }), { ...on, passwordReset: false })
    ).toThrow(NO_SCHEDULING)
  })

  it('reads an omitted passwordReset flag as mounted, as the module does', () => {
    expect(() =>
      assertAccountDeletionOptions(resolved({ graceDays: 7, oauth: {} }), { accountDeletion: true })
    ).toThrow(NO_SCHEDULING)
  })

  it('refuses a grace period when the accountDeletion flag is omitted', () => {
    expect(() => assertAccountDeletionOptions(resolved({ graceDays: 7 }), {})).toThrow(
      /requires controllers\.accountDeletion/
    )
  })

  it('passes OAuth with a grace period while password reset is on to the last check', () => {
    expect(() => assertAccountDeletionOptions(resolved({ graceDays: 7, oauth: {} }), on)).toThrow(
      NO_SCHEDULING
    )
  })
})
