/**
 * @fileoverview Repositories that each break one rule of the scheduled-deletion port, run through the
 * kit: every one must fail exactly the cases listed, so the kit catches the rule and a case that
 * stops catching it is seen.
 *
 * @layer Testing
 */

import { brokenAdapter, type Flaw } from './__tests__/user-deletion-mutations'
import { runUserDeletionPortConformance } from './user-deletion-conformance'
import type { UserDeletionPortAdapter } from './user-deletion-conformance.types'

/** The flaw, the port rule it breaks and the cases that must fail. */
const ROWS: readonly (readonly [Flaw, string, readonly string[]])[] = [
  [
    'scheduleWritesStatus',
    'schedule 4: status untouched',
    ['schedule.writes-date-only', 'cancel.clears-date-only']
  ],
  [
    'scheduleOmitsNull',
    'schedule 4 / read-back: columns null, never omitted',
    ['schedule.writes-date-only', 'cancel.clears-date-only', 'race.cancel-against-begin']
  ],
  [
    'scheduleIgnoresTenant',
    'schedule 1: tenant scope',
    ['schedule.tenant-scope', 'cancel.tenant-scope', 'begin.tenant-scope']
  ],
  [
    'scheduleNotFoundIsStatusChanged',
    'schedule: unknown id is not_found',
    ['schedule.tenant-scope', 'schedule.not-found']
  ],
  ['scheduleIgnoresStatus', 'schedule 2: status compare', ['schedule.status-changed']],
  [
    'scheduleOverwritesDate',
    'schedule 3: first date wins',
    [
      'schedule.first-date-wins',
      'schedule.already-scheduled-before-status',
      'schedule.claimed-row',
      'schedule.concurrent-one-winner'
    ]
  ],
  [
    'scheduleChecksStatusFirst',
    'schedule 2+3: already_scheduled before status_changed',
    ['schedule.already-scheduled-before-status']
  ],
  ['scheduleClearsClaim', 'schedule on a claimed row writes nothing', ['schedule.claimed-row']],
  ['scheduleChecksThenWrites', 'schedule 5: one winner', ['schedule.concurrent-one-winner']],
  [
    'scheduleTruncatesToDay',
    'a date-only column keeps the day, not the instant',
    [
      'schedule.writes-date-only',
      'schedule.first-date-wins',
      'schedule.claimed-row',
      'schedule.concurrent-one-winner',
      'cancel.claimed-is-final',
      'begin.claims-and-keeps-date',
      'begin.tenant-scope',
      'begin.repeat-already-begun',
      'begin.date-before-mark',
      'begin.concurrent-one-winner'
    ]
  ],
  [
    'cancelNoop',
    'cancel 2: clears the date',
    [
      'cancel.clears-date-only',
      'cancel.repeat-not-scheduled',
      'begin.after-cancel',
      'race.cancel-against-begin'
    ]
  ],
  ['cancelWritesStatus', 'cancel 2: status kept', ['cancel.clears-date-only']],
  [
    'cancelOmitsDate',
    'cancel 2: date reads back null, never omitted',
    ['cancel.clears-date-only', 'race.cancel-against-begin']
  ],
  ['cancelIgnoresTenant', 'cancel 1: tenant scope', ['cancel.tenant-scope']],
  [
    'cancelNotFoundIsNotScheduled',
    'cancel: unknown id is not_found',
    ['cancel.tenant-scope', 'cancel.not-found']
  ],
  ['cancelRepeatCancelled', 'cancel 3: repeat is not_scheduled', ['cancel.repeat-not-scheduled']],
  [
    'cancelAfterClaim',
    'cancel 4: a claim is final',
    ['cancel.claimed-is-final', 'race.cancel-against-begin']
  ],
  ['cancelChecksThenWrites', 'cancel 5: one winner against a claim', ['race.cancel-against-begin']],
  ['beginIgnoresTenant', 'begin 1: tenant scope', ['begin.tenant-scope']],
  [
    'beginNotFoundIsNotScheduled',
    'begin: unknown id is not_found',
    ['begin.tenant-scope', 'begin.not-found']
  ],
  [
    'beginIgnoresDate',
    'begin 2: exact date',
    [
      'begin.exact-date',
      'begin.date-before-mark',
      'begin.after-cancel',
      'race.cancel-against-begin'
    ]
  ],
  [
    'beginComparesObjects',
    'begin 2: dates compared as instants, not objects',
    [
      'schedule.claimed-row',
      'cancel.claimed-is-final',
      'begin.claims-and-keeps-date',
      'begin.tenant-scope',
      'begin.compares-instants',
      'begin.repeat-already-begun',
      'begin.date-before-mark',
      'begin.concurrent-one-winner'
    ]
  ],
  ['beginMarkFirst', 'begin 2: date judged before the claim mark', ['begin.date-before-mark']],
  [
    'beginClearsDate',
    'begin 3: date kept',
    [
      'schedule.claimed-row',
      'begin.claims-and-keeps-date',
      'begin.repeat-already-begun',
      'begin.concurrent-one-winner',
      'race.cancel-against-begin'
    ]
  ],
  [
    'beginRepeatBegun',
    'begin 4: repeat is already_begun',
    ['begin.repeat-already-begun', 'begin.concurrent-one-winner']
  ],
  [
    'beginAfterCancel',
    'begin 6: a cleared date is not_scheduled',
    ['begin.exact-date', 'begin.after-cancel', 'race.cancel-against-begin']
  ],
  [
    'beginNoMark',
    'begin: the claim sets the mark',
    [
      'cancel.claimed-is-final',
      'begin.claims-and-keeps-date',
      'begin.repeat-already-begun',
      'begin.concurrent-one-winner',
      'race.cancel-against-begin'
    ]
  ],
  [
    'beginOmitsMark',
    'begin: the claim mark is a date, never omitted',
    [
      'cancel.claimed-is-final',
      'begin.claims-and-keeps-date',
      'begin.repeat-already-begun',
      'begin.concurrent-one-winner',
      'race.cancel-against-begin'
    ]
  ],
  [
    'beginAcceptsEarlier',
    'begin 6: a claim over an earlier date is not_scheduled',
    ['begin.exact-date']
  ],
  [
    'beginAcceptsLater',
    'begin 6: a claim over a later date is not_scheduled',
    ['begin.exact-date', 'begin.date-before-mark']
  ],
  ['beginTouchesBystander', 'a call changes no row of another tenant', ['begin.tenant-scope']],
  ['beginTouchesOnEarlier', 'a claim over an earlier date changes nothing', ['begin.exact-date']],
  [
    'beginTouchesOnRefusal',
    'a refused call changes nothing',
    [
      'begin.exact-date',
      'begin.repeat-already-begun',
      'begin.date-before-mark',
      'begin.after-cancel'
    ]
  ],
  [
    'beginTouchesOnUnscheduled',
    'a claim on an unscheduled row changes nothing',
    ['begin.exact-date', 'begin.after-cancel']
  ],
  [
    'beginTouchesOtherTenant',
    'a refused call changes no row of another tenant',
    ['begin.tenant-scope']
  ],
  [
    'cancelAnswersNotScheduled',
    'cancel: a scheduled account answers cancelled',
    [
      'cancel.clears-date-only',
      'cancel.tenant-scope',
      'cancel.claimed-is-final',
      'cancel.not-found',
      'begin.after-cancel',
      'race.cancel-against-begin'
    ]
  ],
  ['cancelTouchesBystander', 'a call changes no row of another tenant', ['cancel.tenant-scope']],
  [
    'cancelTouchesOnRefusal',
    'a refused call changes nothing',
    ['cancel.repeat-not-scheduled', 'cancel.claimed-is-final']
  ],
  [
    'cancelTouchesOtherTenant',
    'a refused call changes no row of another tenant',
    ['cancel.tenant-scope']
  ],
  [
    'scheduleTouchesBystander',
    'a call changes no row of another tenant',
    ['schedule.tenant-scope', 'cancel.tenant-scope', 'begin.tenant-scope']
  ],
  [
    'scheduleTouchesOnRefusal',
    'a refused call changes nothing',
    [
      'schedule.status-changed',
      'schedule.first-date-wins',
      'schedule.already-scheduled-before-status',
      'schedule.claimed-row'
    ]
  ],
  [
    'scheduleTouchesOtherTenant',
    'a refused call changes no row of another tenant',
    ['schedule.tenant-scope']
  ],
  [
    'cancelRefusesBesideAScheduledRow',
    'cancel: a scheduled account answers cancelled beside another tenant',
    [
      'cancel.clears-date-only',
      'cancel.tenant-scope',
      'begin.after-cancel',
      'race.cancel-against-begin'
    ]
  ],
  ['cancelTouchesOnRepeat', 'a repeated cancel changes nothing', ['cancel.repeat-not-scheduled']],
  [
    'beginChecksThenWrites',
    'begin 5: one winner among claims',
    ['begin.concurrent-one-winner', 'race.cancel-against-begin']
  ]
]

describe('user deletion conformance kit against a repository that breaks one rule', () => {
  it('has a correct repository to start from: it passes every case', async () => {
    const report = await runUserDeletionPortConformance(brokenAdapter(), { requireAll: true })

    expect(report).toMatchObject({ failed: 0, skipped: 0 })
  })

  it('passes every case when the status column is an enum that throws on a value outside it', async () => {
    const report = await runUserDeletionPortConformance(brokenAdapter(undefined, true), {
      requireAll: true
    })

    expect(report).toMatchObject({ failed: 0, skipped: 0 })
  })

  it.each(ROWS)('%s (%s) fails exactly the cases listed', async (flaw, _rule, failing) => {
    const report = await runUserDeletionPortConformance(brokenAdapter(flaw), { requireAll: true })

    expect(report.results.filter((r) => r.status === 'failed').map((r) => r.name)).toEqual([
      ...failing
    ])
    expect(report.skipped).toBe(0)
  })

  describe('the repeat-cancel flaw tracks the row it cancelled, not a joined key', () => {
    const due = new Date('2030-01-01T00:00:00.000Z')

    const cancelOnce = async (adapter: UserDeletionPortAdapter, tenantId: string, id: string) => {
      const row = await adapter.seedWithId?.({ tenantId, status: adapter.status }, id)
      await adapter.repository.scheduleDeletion?.({
        tenantId,
        id,
        deleteAfter: due,
        expectedStatus: adapter.status
      })
      return { row, outcome: await adapter.repository.cancelScheduledDeletion?.({ tenantId, id }) }
    }

    it('keeps two accounts whose fields join to one string apart', async () => {
      const adapter = brokenAdapter('cancelTouchesOnRepeat')
      await cancelOnce(adapter, 'a:b', 'c')
      await adapter.seedWithId?.({ tenantId: 'a', status: adapter.status }, 'b:c')

      const outcome = await adapter.repository.cancelScheduledDeletion?.({
        tenantId: 'a',
        id: 'b:c'
      })
      const after = await adapter.repository.findById({ tenantId: 'a', id: 'b:c' })

      expect(outcome).toBe('not_scheduled')
      expect(after?.status).toBe(adapter.status)
    })

    it('does not carry a cancel from one adapter into another that holds the same account', async () => {
      const first = brokenAdapter('cancelTouchesOnRepeat')
      const second = brokenAdapter('cancelTouchesOnRepeat')
      await cancelOnce(first, 't', 'same')
      await second.seedWithId?.({ tenantId: 't', status: second.status }, 'same')

      const outcome = await second.repository.cancelScheduledDeletion?.({
        tenantId: 't',
        id: 'same'
      })
      const after = await second.repository.findById({ tenantId: 't', id: 'same' })

      expect(outcome).toBe('not_scheduled')
      expect(after?.status).toBe(second.status)
    })
  })

  it('covers every flaw the repository can break', () => {
    expect(ROWS.map((r) => r[0]).sort()).toEqual([
      'beginAcceptsEarlier',
      'beginAcceptsLater',
      'beginAfterCancel',
      'beginChecksThenWrites',
      'beginClearsDate',
      'beginComparesObjects',
      'beginIgnoresDate',
      'beginIgnoresTenant',
      'beginMarkFirst',
      'beginNoMark',
      'beginNotFoundIsNotScheduled',
      'beginOmitsMark',
      'beginRepeatBegun',
      'beginTouchesBystander',
      'beginTouchesOnEarlier',
      'beginTouchesOnRefusal',
      'beginTouchesOnUnscheduled',
      'beginTouchesOtherTenant',
      'cancelAfterClaim',
      'cancelAnswersNotScheduled',
      'cancelChecksThenWrites',
      'cancelIgnoresTenant',
      'cancelNoop',
      'cancelNotFoundIsNotScheduled',
      'cancelOmitsDate',
      'cancelRefusesBesideAScheduledRow',
      'cancelRepeatCancelled',
      'cancelTouchesBystander',
      'cancelTouchesOnRefusal',
      'cancelTouchesOnRepeat',
      'cancelTouchesOtherTenant',
      'cancelWritesStatus',
      'scheduleChecksStatusFirst',
      'scheduleChecksThenWrites',
      'scheduleClearsClaim',
      'scheduleIgnoresStatus',
      'scheduleIgnoresTenant',
      'scheduleNotFoundIsStatusChanged',
      'scheduleOmitsNull',
      'scheduleOverwritesDate',
      'scheduleTouchesBystander',
      'scheduleTouchesOnRefusal',
      'scheduleTouchesOtherTenant',
      'scheduleTruncatesToDay',
      'scheduleWritesStatus'
    ])
  })
})
