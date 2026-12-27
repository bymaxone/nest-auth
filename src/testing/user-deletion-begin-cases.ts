/**
 * @fileoverview The `beginDeletion` cases of the user deletion conformance kit, one per rule of the
 * port: the claim, the tenant scope, the date compared as an instant before the claim mark, the
 * repeat, the claim after a cancel and the one winner among calls made at once.
 *
 * @layer Testing
 */

import { randomUUID } from 'node:crypto'

import { expectEqual } from './case-kit'
import {
  dueDate,
  togetherFour,
  type DeletionAccount,
  type DeletionKit,
  type DeletionKitCase
} from './user-deletion-case-kit'

/** A scheduled account and the date it holds, as the stored instant. */
async function scheduled(kit: DeletionKit): Promise<Awaited<ReturnType<DeletionKit['seed']>>> {
  const account = await kit.seed(kit.freshTenant())
  await kit.schedule(account, dueDate(1))
  return account
}

/** The row of an account claimed for `dueDate(1)`: date and status kept, claim mark set. */
async function expectClaimed(kit: DeletionKit, account: DeletionAccount): Promise<void> {
  const after = await kit.stamp(account)
  expectEqual(after.scheduled, dueDate(1).toISOString(), 'a claim must keep the due date')
  expectEqual(after.status, account.status, 'a claim must keep the status')
  expectEqual(
    after.started !== null && after.started !== 'omitted',
    true,
    'a claim must set the claim mark'
  )
}

async function claimsAndKeepsTheDate(kit: DeletionKit): Promise<void> {
  const account = await scheduled(kit)
  expectEqual(
    await kit.beginAnswer(account, dueDate(1)),
    'begun',
    'a claim over the stored date must answer begun'
  )
  await expectClaimed(kit, account)
}

async function staysInItsTenant(kit: DeletionKit): Promise<void> {
  const [tenantId, other] = [kit.freshTenant(), kit.freshTenant()]
  const account = await kit.seed(tenantId)
  await kit.schedule(account, dueDate(1))
  const before = await kit.stamp(account)
  const answer = await kit.beginAnswer({ tenantId: other, id: account.id }, dueDate(1))
  expectEqual(answer, 'not_found', "a claim must not reach another tenant's account")
  await kit.expectUnchanged(account, before, 'a claim through another tenant')
  const [mine, bystander] = await kit.seedPair(tenantId, other)
  await kit.schedule(mine, dueDate(2))
  await kit.schedule(bystander, dueDate(2))
  const bystanderBefore = await kit.stamp(bystander)
  await kit.begin(mine, dueDate(2))
  await kit.expectUnchanged(
    bystander,
    bystanderBefore,
    'a claim must not touch the other tenant row'
  )
}

async function refusesAnotherDate(kit: DeletionKit): Promise<void> {
  const account = await scheduled(kit)
  const before = await kit.stamp(account)
  const later = await kit.beginAnswer(account, new Date(dueDate(1).getTime() + 1))
  expectEqual(later, 'not_scheduled', 'a claim over a later date must answer not_scheduled')
  await kit.expectUnchanged(account, before, 'a claim over a later date')
  const earlier = await kit.beginAnswer(account, new Date(dueDate(1).getTime() - 1))
  expectEqual(earlier, 'not_scheduled', 'a claim over an earlier date must answer not_scheduled')
  await kit.expectUnchanged(account, before, 'a claim over an earlier date')
  const bare = await kit.seed(kit.freshTenant())
  const bareBefore = await kit.stamp(bare)
  expectEqual(
    await kit.beginAnswer(bare, dueDate(1)),
    'not_scheduled',
    'a claim on an unscheduled account must answer not_scheduled'
  )
  await kit.expectUnchanged(bare, bareBefore, 'a claim on an unscheduled account')
}

async function comparesInstants(kit: DeletionKit): Promise<void> {
  const account = await scheduled(kit)
  const stored = new Date(Date.parse(String((await kit.stamp(account)).scheduled)))
  expectEqual(
    await kit.beginAnswer(account, stored),
    'begun',
    'a new Date holding the stored instant must claim: dates are compared as instants, never as objects'
  )
}

async function answersARepeat(kit: DeletionKit): Promise<void> {
  const account = await scheduled(kit)
  await kit.begin(account, dueDate(1))
  const before = await kit.stamp(account)
  expectEqual(
    await kit.beginAnswer(account, dueDate(1)),
    'already_begun',
    'a repeated claim with the stored date must answer already_begun'
  )
  await kit.expectUnchanged(account, before, 'a repeated claim')
}

async function judgesTheDateBeforeTheMark(kit: DeletionKit): Promise<void> {
  const account = await scheduled(kit)
  await kit.begin(account, dueDate(1))
  const before = await kit.stamp(account)
  expectEqual(
    await kit.beginAnswer(account, dueDate(5)),
    'not_scheduled',
    'a claimed row asked with another date must answer not_scheduled, never already_begun'
  )
  await kit.expectUnchanged(account, before, 'a claim over another date on a claimed row')
}

async function refusesAfterACancel(kit: DeletionKit): Promise<void> {
  const account = await scheduled(kit)
  expectEqual(
    await kit.cancelAnswer(account),
    'cancelled',
    'arranging a cancel must answer cancelled'
  )
  const before = await kit.stamp(account)
  expectEqual(
    await kit.beginAnswer(account, dueDate(1)),
    'not_scheduled',
    'a claim for a cleared date must answer not_scheduled'
  )
  await kit.expectUnchanged(account, before, 'a claim after a cancel')
}

async function missesAnUnknownId(kit: DeletionKit): Promise<void> {
  const ghost = { tenantId: kit.freshTenant(), id: randomUUID() }
  expectEqual(
    await kit.beginAnswer(ghost, dueDate(1)),
    'not_found',
    'an account the tenant does not hold must answer not_found'
  )
}

async function oneWinnerAmongCalls(kit: DeletionKit): Promise<void> {
  const account = await scheduled(kit)
  const answers = await togetherFour(
    async () => await kit.beginAnswer(account, new Date(dueDate(1).getTime()))
  )
  expectEqual(
    [...answers].sort(),
    ['already_begun', 'already_begun', 'already_begun', 'begun'],
    'four claims at once must give exactly one begun and three already_begun'
  )
  await expectClaimed(kit, account)
}

/** The `beginDeletion` cases. */
export const beginCases: DeletionKitCase[] = [
  { name: 'begin.claims-and-keeps-date', run: claimsAndKeepsTheDate },
  { name: 'begin.tenant-scope', run: staysInItsTenant },
  { name: 'begin.exact-date', run: refusesAnotherDate },
  { name: 'begin.compares-instants', run: comparesInstants },
  { name: 'begin.repeat-already-begun', run: answersARepeat },
  { name: 'begin.date-before-mark', run: judgesTheDateBeforeTheMark },
  { name: 'begin.after-cancel', run: refusesAfterACancel },
  { name: 'begin.not-found', run: missesAnUnknownId },
  { name: 'begin.concurrent-one-winner', run: oneWinnerAmongCalls }
]
