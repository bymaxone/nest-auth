/**
 * @fileoverview The `accountDeletion` option group: the grace period before a deletion is carried
 * out. Zero keeps the immediate deletion; a value above it schedules.
 */

import { PENDING_DELETION_STATUS_MARKER } from '../constants/pending-deletion'
import {
  assertAccountDeletionOptions,
  assertSchedulingPort,
  resolveAccountDeletion
} from './account-deletion-options'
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

  it('accepts a grace period when everything it needs is configured', () => {
    expect(() => assertAccountDeletionOptions(resolved({ graceDays: 7 }), on)).not.toThrow()
    expect(() =>
      assertAccountDeletionOptions(resolved({ graceDays: 90, oauth: {} }), on)
    ).not.toThrow()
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

  it('accepts OAuth with a grace period while password reset is on', () => {
    expect(() =>
      assertAccountDeletionOptions(resolved({ graceDays: 7, oauth: {} }), {
        ...on,
        passwordReset: true
      })
    ).not.toThrow()
  })

  it('asks no password reset of a host without OAuth', () => {
    expect(() =>
      assertAccountDeletionOptions(resolved({ graceDays: 7 }), { ...on, passwordReset: false })
    ).not.toThrow()
  })

  it('reads an omitted passwordReset flag as mounted, as the module does', () => {
    expect(() =>
      assertAccountDeletionOptions(resolved({ graceDays: 7, oauth: {} }), { accountDeletion: true })
    ).not.toThrow()
  })

  it('refuses a grace period when the accountDeletion flag is omitted', () => {
    expect(() => assertAccountDeletionOptions(resolved({ graceDays: 7 }), {})).toThrow(
      /requires controllers\.accountDeletion/
    )
  })
})

describe('assertSchedulingPort', () => {
  const METHODS = ['scheduleDeletion', 'cancelScheduledDeletion', 'beginDeletion'] as const
  const full = () => Object.fromEntries(METHODS.map((name) => [name, jest.fn()]))

  it('asks nothing of a repository when the deletion is immediate', () => {
    expect(() => assertSchedulingPort({} as never, 0)).not.toThrow()
  })

  it('accepts a repository that implements all three', () => {
    expect(() => assertSchedulingPort(full() as never, 7)).not.toThrow()
  })

  it.each(METHODS)('names %s when it is the one missing', (missing) => {
    const repo: Record<string, unknown> = full()
    delete repo[missing]

    expect(() => assertSchedulingPort(repo as never, 7)).toThrow(
      `[BymaxAuthModule] accountDeletion.graceDays above 0 requires the user repository to implement ${missing}.`
    )
  })

  it('names every method that is missing, in the order the port declares them', () => {
    expect(() => assertSchedulingPort({} as never, 30)).toThrow(
      '[BymaxAuthModule] accountDeletion.graceDays above 0 requires the user repository to implement ' +
        'scheduleDeletion, cancelScheduledDeletion, and beginDeletion.'
    )
  })

  // The service calls each one as `repo.method?.()`, so a value that is not callable would boot and
  // then skip the write.
  it.each([[null], [1], ['scheduleDeletion'], [{}]])('refuses %p as an implementation', (value) => {
    const repo = { ...full(), beginDeletion: value }

    expect(() => assertSchedulingPort(repo as never, 7)).toThrow(/implement beginDeletion\./)
  })
})
