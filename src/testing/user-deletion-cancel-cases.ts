/**
 * @fileoverview The `cancelScheduledDeletion` cases of the user deletion conformance kit, one per
 * rule of the port: what a cancel clears, the tenant scope, the repeat and the claim that makes a
 * cancel final.
 *
 * @layer Testing
 */

import { randomUUID } from 'node:crypto'

import { expectEqual } from './case-kit'
import { dueDate, type DeletionKit, type DeletionKitCase } from './user-deletion-case-kit'

async function clearsTheDateOnly(kit: DeletionKit): Promise<void> {
  const account = await kit.seed(kit.freshTenant())
  await kit.schedule(account, dueDate(1))
  expectEqual(
    await kit.cancelAnswer(account),
    'cancelled',
    'cancelling a scheduled account must answer cancelled'
  )
  expectEqual(
    await kit.stamp(account),
    { status: account.status, scheduled: null, started: null },
    'a cancel must clear the date to null, never omit it, and keep the status'
  )
}

async function staysInItsTenant(kit: DeletionKit): Promise<void> {
  const [tenantId, other] = [kit.freshTenant(), kit.freshTenant()]
  const account = await kit.seed(tenantId)
  await kit.schedule(account, dueDate(1))
  const before = await kit.stamp(account)
  const answer = await kit.cancelAnswer({ tenantId: other, id: account.id })
  expectEqual(answer, 'not_found', "a cancel must not reach another tenant's account")
  await kit.expectUnchanged(account, before, 'a cancel through another tenant')
  const [mine, bystander] = await kit.seedPair(tenantId, other)
  await kit.schedule(mine, dueDate(2))
  await kit.schedule(bystander, dueDate(3))
  const bystanderBefore = await kit.stamp(bystander)
  expectEqual(
    await kit.cancelAnswer(mine),
    'cancelled',
    'a cancel of the own account must answer cancelled'
  )
  await kit.expectUnchanged(
    bystander,
    bystanderBefore,
    'a cancel must not touch the other tenant row'
  )
}

async function answersARepeat(kit: DeletionKit): Promise<void> {
  const account = await kit.seed(kit.freshTenant())
  const unscheduled = await kit.stamp(account)
  expectEqual(
    await kit.cancelAnswer(account),
    'not_scheduled',
    'a cancel of an account that was never scheduled must answer not_scheduled'
  )
  await kit.expectUnchanged(account, unscheduled, 'a cancel of an unscheduled account')
  await kit.schedule(account, dueDate(1))
  await kit.cancelAnswer(account)
  const cancelled = await kit.stamp(account)
  expectEqual(
    await kit.cancelAnswer(account),
    'not_scheduled',
    'a repeated cancel must answer not_scheduled'
  )
  await kit.expectUnchanged(account, cancelled, 'a repeated cancel')
}

async function refusesAClaimedRow(kit: DeletionKit): Promise<void> {
  const account = await kit.seed(kit.freshTenant())
  await kit.schedule(account, dueDate(1))
  await kit.begin(account, dueDate(1))
  const before = await kit.stamp(account)
  expectEqual(
    await kit.cancelAnswer(account),
    'in_progress',
    'a cancel after the claim must answer in_progress'
  )
  await kit.expectUnchanged(account, before, 'a cancel after the claim')
}

async function missesAnUnknownId(kit: DeletionKit): Promise<void> {
  const ghost = { tenantId: kit.freshTenant(), id: randomUUID() }
  expectEqual(
    await kit.cancelAnswer(ghost),
    'not_found',
    'an account the tenant does not hold must answer not_found'
  )
}

/** The `cancelScheduledDeletion` cases. */
export const cancelCases: DeletionKitCase[] = [
  { name: 'cancel.clears-date-only', run: clearsTheDateOnly },
  { name: 'cancel.tenant-scope', run: staysInItsTenant },
  { name: 'cancel.repeat-not-scheduled', run: answersARepeat },
  { name: 'cancel.claimed-is-final', run: refusesAClaimedRow },
  { name: 'cancel.not-found', run: missesAnUnknownId }
]
