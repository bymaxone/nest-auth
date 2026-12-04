/**
 * @fileoverview The conformance cases of the membership port that run two writes at once: the
 * rules a store keeps by deciding with the write, not before it.
 *
 * @layer Testing
 */

import { audit, expectEqual, together, type CaseKit } from './case-kit'
import { removeAll, transfer } from './owner-cases'
import type { KitCase } from './workspace-cases'

/** The answers a racing write gives when the other one landed first. */
export const STALE = {
  demotion: ['actor_changed', 'last_owner', 'not_found'],
  lastOwner: ['last_owner'],
  transfer: ['target_not_member', 'actor_changed', 'last_owner', 'not_found'],
  missing: ['not_found']
} as const

/** A write of a race, not yet started. */
type Start = () => Promise<unknown>

/** The two orders in which a pair of racing writes can be started; the answers stay in the pair's order. */
const ORDERS = [
  (first: Start, second: Start): [Promise<unknown>, Promise<unknown>] => [first(), second()],
  (first: Start, second: Start): [Promise<unknown>, Promise<unknown>] => {
    const later = second()
    return [first(), later]
  }
]

/**
 * Expects one write to apply and the other to answer something the port allows for a lost race.
 *
 * @param answers - What the two writes answered.
 * @param stale - The answers the port allows the losing write.
 * @param what - What the failure says.
 */
export function expectOneApplies(answers: unknown[], stale: readonly string[], what: string): void {
  const kind = (a: unknown): string => (stale.includes(String(a)) ? 'stale' : String(a))
  expectEqual(answers.map(kind).sort(), ['ok', 'stale'], what)
}

/** The parameters of a role change judged on the actor's current role. */
function demote(
  k: CaseKit,
  ref: { tenantId: string; workspaceId: string },
  actor: string,
  userId: string,
  to: string,
  expected: string
): Parameters<CaseKit['ms']['changeRole']>[0] {
  return {
    ...ref,
    userId,
    role: to,
    expectedRole: expected,
    actor: k.acting(actor),
    ownerRole: k.ownerRole,
    audit: audit.roleChanged(ref, actor, userId, expected, to)
  }
}

/** The parameters of a removal; the member leaves when no actor is given. */
function remove(
  k: CaseKit,
  ref: { tenantId: string; workspaceId: string },
  userId: string,
  by?: { actor: string; expected: string }
): Parameters<CaseKit['ms']['remove']>[0] {
  return {
    ...ref,
    userId,
    ownerRole: k.ownerRole,
    audit: audit.removed(ref, by?.actor ?? userId, userId),
    ...(by === undefined ? {} : { expectedRole: by.expected, actor: k.acting(by.actor) })
  }
}

/** Two owners demoting each other at once leave an owner. */
async function mutualDemotion(k: CaseKit): Promise<void> {
  const { ref, ownerId } = await k.workspace()
  const other = await k.join(ref, k.ownerRole)
  const answers = await together([
    k.ms.changeRole(demote(k, ref, ownerId, other, k.memberRole, k.ownerRole)),
    k.ms.changeRole(demote(k, ref, other, ownerId, k.memberRole, k.ownerRole))
  ])
  expectOneApplies(
    answers,
    STALE.demotion,
    'one of two mutual demotions applies, the other is stale'
  )
  expectEqual((await k.owners(ref)).length, 1, 'the workspace keeps an owner')
}

/** Two co-owners leaving at once leave an owner. */
async function coOwnersLeave(k: CaseKit): Promise<void> {
  const { ref, ownerId } = await k.workspace()
  const other = await k.join(ref, k.ownerRole)
  const answers = await together([
    k.ms.remove(remove(k, ref, ownerId)),
    k.ms.remove(remove(k, ref, other))
  ])
  expectOneApplies(answers, STALE.lastOwner, 'one leaves, the other is the last owner')
  expectEqual((await k.owners(ref)).length, 1, 'the workspace keeps an owner')
}

/** Two co-owners removing their accounts at once leave an owner. */
async function removeAllCoOwners(k: CaseKit): Promise<void> {
  const { ref, ownerId } = await k.workspace()
  const other = await k.join(ref, k.ownerRole)
  const answers = await together([
    k.ms.removeAllForUser(removeAll(k, ownerId)),
    k.ms.removeAllForUser(removeAll(k, other))
  ])
  expectOneApplies(
    answers.map((a) => a.result),
    STALE.lastOwner,
    'one account is removed, the other is the last owner'
  )
  expectEqual((await k.owners(ref)).length, 1, 'the workspace keeps an owner')
}

/** A transfer racing the removal of its target ends consistently, whichever starts first. */
async function transferVersusRemoval(k: CaseKit): Promise<void> {
  for (const order of ORDERS) {
    const { ref, ownerId } = await k.workspace()
    const target = await k.join(ref)
    const removal = (): Promise<unknown> =>
      k.ms.remove(remove(k, ref, target, { actor: ownerId, expected: k.memberRole }))
    const handover = (): Promise<unknown> =>
      k.ms.transferOwnership(transfer(k, ref, ownerId, target))
    const answers = await together(order(removal, handover))
    expectOneApplies(answers, STALE.transfer, 'one of the two applies, the other is stale')
    const owners = await k.owners(ref)
    expectEqual(owners.length, 1, 'the workspace has one owner')
    const kept = await k.roleOf(ref, target)
    expectEqual(
      kept === null ? ownerId : target,
      owners[0],
      'the owner is the target, or the old owner when the target is gone'
    )
  }
}

/** Two transfers from one owner apply once. */
async function doubleTransfer(k: CaseKit): Promise<void> {
  const { ref, ownerId } = await k.workspace()
  const [a, b] = [await k.join(ref), await k.join(ref)]
  const answers = await together([
    k.ms.transferOwnership(transfer(k, ref, ownerId, a)),
    k.ms.transferOwnership(transfer(k, ref, ownerId, b))
  ])
  expectOneApplies(answers, STALE.missing, 'one transfer applies, the other finds no owner')
  expectEqual((await k.owners(ref)).length, 1, 'one owner remains')
}

/** Two promotions of one member apply once. */
async function expectedRoleRace(k: CaseKit): Promise<void> {
  const { ref, ownerId } = await k.workspace()
  const member = await k.join(ref)
  const answers = await together([
    k.ms.changeRole(demote(k, ref, ownerId, member, k.ownerRole, k.memberRole)),
    k.ms.changeRole(demote(k, ref, ownerId, member, k.ownerRole, k.memberRole))
  ])
  expectOneApplies(answers, STALE.missing, 'one applies, the other sees a moved role')
}

/** A removal racing a role change of the same member applies once, whichever starts first. */
async function removeVersusRoleChange(k: CaseKit): Promise<void> {
  for (const order of ORDERS) {
    const { ref, ownerId } = await k.workspace()
    const member = await k.join(ref)
    const removal = (): Promise<unknown> =>
      k.ms.remove(remove(k, ref, member, { actor: ownerId, expected: k.memberRole }))
    const promotion = (): Promise<unknown> =>
      k.ms.changeRole(demote(k, ref, ownerId, member, k.ownerRole, k.memberRole))
    const answers = await together(order(removal, promotion))
    expectOneApplies(
      answers,
      STALE.missing,
      'one applies, the other finds a member it did not judge'
    )
  }
}

/** The concurrent cases. */
export const concurrentCases: KitCase[] = [
  { name: 'm.concurrent.mutual-demotion-keeps-an-owner', run: mutualDemotion },
  { name: 'm.concurrent.co-owners-leave-keep-an-owner', run: coOwnersLeave },
  { name: 'm.concurrent.removeAll-co-owners-keep-an-owner', run: removeAllCoOwners },
  { name: 'm.concurrent.transfer-vs-removal', run: transferVersusRemoval },
  { name: 'm.concurrent.double-transfer-applies-once', run: doubleTransfer },
  { name: 'm.concurrent.expected-role-applies-once', run: expectedRoleRace },
  { name: 'm.concurrent.removal-vs-role-change', run: removeVersusRoleChange }
]
