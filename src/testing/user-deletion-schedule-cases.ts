/**
 * @fileoverview The `scheduleDeletion` cases of the user deletion conformance kit, one per rule of
 * the port: what it writes, the tenant scope, the status compare, the first date that wins and the
 * one winner among calls made at once.
 *
 * @layer Testing
 */

import { randomUUID } from 'node:crypto'

import { expectEqual } from './case-kit'
import {
  dueDate,
  togetherFour,
  type DeletionKit,
  type DeletionKitCase
} from './user-deletion-case-kit'

/** The date an account holds after a first schedule, as the stored instant. */
const iso = (n: number): string => dueDate(n).toISOString()

async function writesTheDateOnly(kit: DeletionKit): Promise<void> {
  const account = await kit.seed(kit.freshTenant())
  const unscheduled = await kit.stamp(account)
  expectEqual(
    unscheduled,
    { status: account.status, scheduled: null, started: null },
    'a new account must read back both deletion columns as null, never omitted'
  )
  await kit.schedule(account, dueDate(1))
  expectEqual(
    await kit.stamp(account),
    { status: account.status, scheduled: iso(1), started: null },
    'scheduling must write the due date and leave the status and the claim mark alone'
  )
}

async function staysInItsTenant(kit: DeletionKit): Promise<void> {
  const [tenantId, other] = [kit.freshTenant(), kit.freshTenant()]
  const account = await kit.seed(tenantId)
  const before = await kit.stamp(account)
  const answer = await kit.scheduleAnswer(
    { tenantId: other, id: account.id },
    dueDate(1),
    account.status
  )
  expectEqual(answer, 'not_found', "scheduling must not reach another tenant's account")
  await kit.expectUnchanged(account, before, 'scheduling through another tenant')
  const [mine, bystander] = await kit.seedPair(tenantId, other)
  const bystanderBefore = await kit.stamp(bystander)
  await kit.schedule(mine, dueDate(2))
  await kit.expectUnchanged(
    bystander,
    bystanderBefore,
    'scheduling must not touch the other tenant row'
  )
}

async function refusesAChangedStatus(kit: DeletionKit): Promise<void> {
  const account = await kit.seed(kit.freshTenant())
  const before = await kit.stamp(account)
  const answer = await kit.scheduleAnswer(account, dueDate(1), kit.adapter.otherStatus)
  expectEqual(answer, 'status_changed', 'a stale expected status must answer status_changed')
  await kit.expectUnchanged(account, before, 'a status_changed answer')
}

async function keepsTheFirstDate(kit: DeletionKit): Promise<void> {
  const account = await kit.seed(kit.freshTenant())
  await kit.schedule(account, dueDate(1))
  const before = await kit.stamp(account)
  const answer = await kit.scheduleAnswer(account, dueDate(9), account.status)
  expectEqual(answer, 'already_scheduled', 'a second schedule must answer already_scheduled')
  await kit.expectUnchanged(account, before, 'an already_scheduled answer')
  expectEqual(before.scheduled, iso(1), 'the first date must be the one kept')
}

async function answersScheduledBeforeStatus(kit: DeletionKit): Promise<void> {
  const account = await kit.seed(kit.freshTenant())
  await kit.schedule(account, dueDate(1))
  const before = await kit.stamp(account)
  const answer = await kit.scheduleAnswer(account, dueDate(9), kit.adapter.otherStatus)
  expectEqual(
    answer,
    'already_scheduled',
    'a scheduled row with a stale status must answer already_scheduled, not status_changed'
  )
  await kit.expectUnchanged(account, before, 'an already_scheduled answer over a stale status')
}

async function answersAClaimedRow(kit: DeletionKit): Promise<void> {
  const account = await kit.seed(kit.freshTenant())
  await kit.schedule(account, dueDate(1))
  await kit.begin(account, dueDate(1))
  const before = await kit.stamp(account)
  const answer = await kit.scheduleAnswer(account, dueDate(9), account.status)
  expectEqual(answer, 'already_scheduled', 'a claimed row must answer already_scheduled')
  await kit.expectUnchanged(account, before, 'scheduling a claimed row')
}

async function missesAnUnknownId(kit: DeletionKit): Promise<void> {
  const tenantId = kit.freshTenant()
  const ghost = { tenantId, id: randomUUID() }
  const answer = await kit.scheduleAnswer(ghost, dueDate(1), kit.adapter.status)
  expectEqual(answer, 'not_found', 'an account the tenant does not hold must answer not_found')
}

async function oneWinnerAmongCalls(kit: DeletionKit): Promise<void> {
  const account = await kit.seed(kit.freshTenant())
  const answers = await togetherFour(
    async (n) => await kit.scheduleAnswer(account, dueDate(n + 1), account.status)
  )
  expectEqual(
    [...answers].sort(),
    ['already_scheduled', 'already_scheduled', 'already_scheduled', 'scheduled'],
    'four schedules at once must give exactly one scheduled and three already_scheduled'
  )
  const winner = answers.indexOf('scheduled') + 1
  expectEqual(
    (await kit.stamp(account)).scheduled,
    iso(winner),
    'the stored date must be the winner date'
  )
}

/** The `scheduleDeletion` cases. */
export const scheduleCases: DeletionKitCase[] = [
  { name: 'schedule.writes-date-only', run: writesTheDateOnly },
  { name: 'schedule.tenant-scope', run: staysInItsTenant },
  { name: 'schedule.status-changed', run: refusesAChangedStatus },
  { name: 'schedule.first-date-wins', run: keepsTheFirstDate },
  { name: 'schedule.already-scheduled-before-status', run: answersScheduledBeforeStatus },
  { name: 'schedule.claimed-row', run: answersAClaimedRow },
  { name: 'schedule.not-found', run: missesAnUnknownId },
  { name: 'schedule.concurrent-one-winner', run: oneWinnerAmongCalls }
]
