/**
 * @fileoverview The conformance cases of the membership port that decide ownership: the transfer,
 * the removal of a whole account, the owner counts and the last-active workspace.
 *
 * @layer Testing
 */

import type { MembershipPage } from '../server/interfaces/membership-repository.interface'
import type {
  WorkspaceRef,
  WorkspaceStatus
} from '../server/interfaces/workspace-repository.interface'
import { audit, cur, expectEqual, freshId, moveTo, ownedIn, type CaseKit } from './case-kit'
import { expectCursorsRestart, expectTiedRowsPage, readAllPages } from './membership-cases'
import type { KitCase } from './workspace-cases'

/** The parameters of a `transferOwnership` call. */
export function transfer(
  k: CaseKit,
  ref: WorkspaceRef,
  from: string,
  to: string,
  demoteTo: string | null = k.memberRole
): Parameters<CaseKit['ms']['transferOwnership']>[0] {
  return {
    ...ref,
    fromUserId: from,
    toUserId: to,
    ownerRole: k.ownerRole,
    demoteFromTo: demoteTo,
    audit: audit.transferred(ref, from, to)
  }
}

/** The parameters of a `removeAllForUser` call. */
export function removeAll(
  k: CaseKit,
  userId: string,
  tenantId = k.tenantId
): Parameters<CaseKit['ms']['removeAllForUser']>[0] {
  return { tenantId, userId, ownerRole: k.ownerRole, audit: audit.accountRemoval(tenantId, userId) }
}

/** The transfer hands the role over and demotes the previous owner. */
async function transferOk(k: CaseKit): Promise<void> {
  const { ref, ownerId } = await k.workspace()
  const target = await k.join(ref)
  expectEqual(
    await k.ms.transferOwnership(transfer(k, ref, ownerId, target)),
    'ok',
    'the transfer applies'
  )
  expectEqual(
    [await k.roleOf(ref, ownerId), await k.roleOf(ref, target)],
    [k.memberRole, k.ownerRole],
    'roles are swapped'
  )
}

/** A `null` demotion keeps the previous owner an owner. */
async function transferKeepsBoth(k: CaseKit): Promise<void> {
  const { ref, ownerId } = await k.workspace()
  const target = await k.join(ref)
  expectEqual(
    await k.ms.transferOwnership(transfer(k, ref, ownerId, target, null)),
    'ok',
    'the transfer applies'
  )
  expectEqual(
    [await k.roleOf(ref, ownerId), await k.roleOf(ref, target)],
    [k.ownerRole, k.ownerRole],
    'both are owners'
  )
}

/** Only an active owner can hand ownership over. */
async function transferFromNonOwner(k: CaseKit): Promise<void> {
  const { ref, ownerId } = await k.workspace()
  const member = await k.join(ref)
  expectEqual(
    await k.ms.transferOwnership(transfer(k, ref, member, ownerId)),
    'not_found',
    'a member cannot hand ownership over'
  )
  expectEqual(
    [await k.roleOf(ref, ownerId), await k.roleOf(ref, member)],
    [k.ownerRole, k.memberRole],
    'nothing moved'
  )
  const ghost = { tenantId: k.tenantId, workspaceId: freshId() }
  expectEqual(
    await k.ms.transferOwnership(transfer(k, ghost, ownerId, member)),
    'not_found',
    'a missing workspace is not found'
  )
}

/** The target must be an active member. */
async function transferTargetNotMember(k: CaseKit): Promise<void> {
  const { ref, ownerId } = await k.workspace()
  expectEqual(
    await k.ms.transferOwnership(transfer(k, ref, ownerId, freshId())),
    'target_not_member',
    'a stranger cannot receive ownership'
  )
  if (k.has('suspendMembership')) {
    const suspended = await k.joinSuspended(ref)
    expectEqual(
      await k.ms.transferOwnership(transfer(k, ref, ownerId, suspended)),
      'target_not_member',
      'nor can a suspended member'
    )
    expectEqual(await k.roleOf(ref, suspended), k.memberRole, 'the suspended member keeps the role')
  }
  expectEqual(await k.roleOf(ref, ownerId), k.ownerRole, 'the owner keeps the role')
}

/** Every membership of an account goes, whatever the status of the membership or the workspace. */
async function removeAllEveryStatus(k: CaseKit): Promise<void> {
  const userId = await k.user()
  const statuses = ['active', 'suspended', 'pending_deletion', 'deleted'] as const
  const joined: Array<{ ref: WorkspaceRef; role: string }> = []
  for (const status of statuses) {
    const { ref } = await k.workspace()
    await k.join(ref, k.memberRole, userId)
    await moveTo(k, ref, status)
    joined.push({ ref, role: k.memberRole })
  }
  const { ref } = await k.workspace()
  await k.join(ref, k.memberRole, userId)
  await k.suspend(ref, userId)
  joined.push({ ref, role: k.memberRole })
  const result = await k.ms.removeAllForUser(removeAll(k, userId))
  const removed = result.result === 'ok' ? result.removed.map((m) => m.workspaceId).sort() : []
  expectEqual(
    removed,
    joined.map((j) => j.ref.workspaceId).sort(),
    'every membership is reported as removed'
  )
  for (const { ref } of joined)
    expectEqual(await k.ms.find({ ...ref, userId }), null, 'each membership is gone')
}

/** An account that is the only owner of a live workspace blocks its removal, and nothing is removed. */
async function removeAllSoleOwner(k: CaseKit): Promise<void> {
  const userId = await k.user()
  const first = await k.workspace({ ownerId: userId })
  const second = await k.workspace({ ownerId: userId })
  const suspended = await k.workspace({ ownerId: userId })
  await k.setStatus(suspended.ref, 'active', 'suspended')
  const third = await k.workspace()
  await k.join(third.ref, k.memberRole, userId)
  const result = await k.ms.removeAllForUser(removeAll(k, userId))
  const named = result.result === 'last_owner' ? [...result.workspaceIds].sort() : []
  expectEqual(
    named,
    [first.ref.workspaceId, second.ref.workspaceId, suspended.ref.workspaceId].sort(),
    'the blocking workspaces are named, a suspended one among them'
  )
  expectEqual(await k.roleOf(first.ref, userId), k.ownerRole, 'the first ownership is kept')
  expectEqual(
    await k.roleOf(third.ref, userId),
    k.memberRole,
    'and the membership that did not block'
  )
}

/** A workspace pending deletion, or deleted, does not block the removal of its owner. */
async function removeAllPendingDeletion(k: CaseKit): Promise<void> {
  const userId = await k.user()
  const pending = await ownedIn(k, userId, 'pending_deletion')
  const deleted = await ownedIn(k, userId, 'deleted')
  const result = await k.ms.removeAllForUser(removeAll(k, userId))
  expectEqual(result.result, 'ok', 'a workspace that cannot be finalized early does not block')
  expectEqual(await k.ms.find({ ...pending, userId }), null, 'the membership in it is removed')
  expectEqual(await k.ms.find({ ...deleted, userId }), null, 'so is the one in a deleted workspace')
}

/** The removal stays inside its tenant. */
async function removeAllStaysInTenant(k: CaseKit): Promise<void> {
  const userId = await k.user()
  const mine = await k.workspace()
  await k.join(mine.ref, k.memberRole, userId)
  const otherTenant = freshId()
  await k.user(otherTenant, userId)
  const theirs = await k.workspace({ tenantId: otherTenant })
  await k.join(theirs.ref, k.memberRole, userId)
  const result = await k.ms.removeAllForUser(removeAll(k, userId))
  expectEqual(
    result.result === 'ok' && result.removed.length,
    1,
    'only the memberships of the tenant are removed'
  )
  expectEqual(await k.roleOf(theirs.ref, userId), k.memberRole, 'another tenant is untouched')
}

/** `countOwned` counts active ownerships of workspaces that are not deleted. */
async function countOwnedCases(k: CaseKit): Promise<void> {
  const userId = await k.user()
  await k.workspace({ ownerId: userId })
  await ownedIn(k, userId, 'pending_deletion')
  await ownedIn(k, userId, 'suspended')
  await ownedIn(k, userId, 'deleted')
  const others = await k.workspace()
  await k.join(others.ref, k.memberRole, userId)
  expectEqual(
    await k.ms.countOwned({ tenantId: k.tenantId, userId, ownerRole: k.ownerRole }),
    3,
    'active, pending and suspended workspaces count, a deleted one and a plain membership do not'
  )
  if (k.has('suspendMembership')) {
    const extra = await k.workspace()
    await k.join(extra.ref, k.ownerRole, userId)
    await k.suspend(extra.ref, userId)
    expectEqual(
      await k.ms.countOwned({ tenantId: k.tenantId, userId, ownerRole: k.ownerRole }),
      3,
      'a suspended ownership does not count'
    )
  }
}

/** Arranges the workspaces `listSoleOwned` is judged on, returning the ids it must list, in order. */
async function arrangeSoleOwned(k: CaseKit, userId: string): Promise<string[]> {
  const expected: string[] = []
  const sole = await k.workspace({ ownerId: userId })
  expected.push(sole.ref.workspaceId)
  const shared = await ownedIn(k, userId)
  await k.join(shared, k.ownerRole)
  await ownedIn(k, userId, 'deleted')
  expected.push((await ownedIn(k, userId, 'pending_deletion')).workspaceId)
  expected.push((await ownedIn(k, userId, 'suspended')).workspaceId)
  const plain = await k.workspace()
  await k.join(plain.ref, k.memberRole, userId)
  return expected
}

/** `listSoleOwned` lists only the live workspaces the account alone owns, less any status it is told to leave out. */
async function soleOwnedExcludes(k: CaseKit): Promise<void> {
  const userId = await k.user()
  const expected = await arrangeSoleOwned(k, userId)
  if (k.has('suspendMembership')) {
    const withSuspended = await k.workspace({ ownerId: userId })
    await k.joinSuspended(withSuspended.ref, k.ownerRole)
    expected.push(withSuspended.ref.workspaceId)
  }
  const page = await k.ms.listSoleOwned({
    tenantId: k.tenantId,
    userId,
    ownerRole: k.ownerRole,
    limit: 100
  })
  expectEqual(
    page.items.map((w) => w.id).sort(),
    [...expected].sort(),
    'the sole ownerships of live workspaces, whatever their order'
  )
  const [, pending] = expected
  const withoutPending = await k.ms.listSoleOwned({
    tenantId: k.tenantId,
    userId,
    ownerRole: k.ownerRole,
    limit: 100,
    excludeStatuses: ['pending_deletion']
  })
  expectEqual(
    withoutPending.items.map((w) => w.id).sort(),
    expected.filter((id) => id !== pending).sort(),
    'a status named in excludeStatuses is left out of the list'
  )
}

/** Sole ownerships created together page one at a time without loss or repeat. */
async function soleOwnedTied(k: CaseKit): Promise<void> {
  const userId = await k.user()
  const created = [
    (await ownedIn(k, userId)).workspaceId,
    (await ownedIn(k, userId)).workspaceId,
    (await ownedIn(k, userId)).workspaceId
  ]
  await expectTiedRowsPage(
    (cursor, limit) =>
      k.ms.listSoleOwned({
        tenantId: k.tenantId,
        userId,
        ownerRole: k.ownerRole,
        ...cur(cursor),
        limit
      }),
    (w) => w.id,
    created
  )
}

/** `listSoleOwned` orders by workspace creation, then id, and pages without loss. */
async function soleOwnedOrder(k: CaseKit): Promise<void> {
  const userId = await k.user()
  const next = async (): Promise<string> => {
    const { workspaceId } = await ownedIn(k, userId)
    await k.pause()
    return workspaceId
  }
  const ids = [await next(), await next(), await next()]
  const list = (
    cursor: string | undefined,
    limit: number
  ): Promise<MembershipPage<{ id: string; createdAt: Date }>> =>
    k.ms.listSoleOwned({
      tenantId: k.tenantId,
      userId,
      ownerRole: k.ownerRole,
      ...cur(cursor),
      limit
    })
  const whole = await readAllPages(list, 100)
  expectEqual(
    whole.items.map((w) => w.id),
    ids,
    'rows come in creation order'
  )
  const paged = await readAllPages(list, 2)
  expectEqual(
    [paged.items.map((w) => w.id), paged.pages],
    [ids, 2],
    'pages of two cover the list once'
  )
}

/** `listSoleOwned` restarts on a cursor it did not issue. */
async function soleOwnedBadCursor(k: CaseKit): Promise<void> {
  const [a, b] = [await k.user(), await k.user()]
  for (const owner of [a, a, b, b]) await k.workspace({ ownerId: owner })
  const list = (
    cursor: string | undefined,
    limit: number
  ): Promise<MembershipPage<{ id: string }>> =>
    k.ms.listSoleOwned({
      tenantId: k.tenantId,
      userId: a,
      ownerRole: k.ownerRole,
      ...cur(cursor),
      limit
    })
  const foreign = (
    await k.ms.listSoleOwned({ tenantId: k.tenantId, userId: b, ownerRole: k.ownerRole, limit: 1 })
  ).nextCursor
  if (foreign === null) throw new Error('the other member has a second page')
  await expectCursorsRestart(list, foreign, (w) => w.id, 'listSoleOwned')
}

/**
 * A `listSoleOwned` cursor belongs to the exclusion it was issued under: another exclusion restarts the
 * list, and the same one resumes it.
 */
async function soleOwnedCursorExclusion(k: CaseKit): Promise<void> {
  const userId = await k.user()
  const arrange = async (status?: WorkspaceStatus): Promise<string> => {
    const { workspaceId } = await ownedIn(k, userId, status)
    await k.pause()
    return workspaceId
  }
  const first = await arrange()
  await arrange('pending_deletion')
  const last = await arrange()
  const list = (
    excludeStatuses: WorkspaceStatus[],
    cursor?: string
  ): Promise<MembershipPage<{ id: string }>> =>
    k.ms.listSoleOwned({
      tenantId: k.tenantId,
      userId,
      ownerRole: k.ownerRole,
      excludeStatuses,
      ...cur(cursor),
      limit: 1
    })
  const issued = (await list(['pending_deletion'])).nextCursor
  if (issued === null) throw new Error('the list has a second page')
  expectEqual(
    (await list([], issued)).items.map((w) => w.id),
    [first],
    'a cursor issued under another exclusion restarts from the first page'
  )
  expectEqual(
    (await list(['pending_deletion'], issued)).items.map((w) => w.id),
    [last],
    'a cursor issued under the same exclusion resumes the list'
  )
}

/** What a cursor taken from one list is called when another list is given it. */
const ANOTHER_LIST = 'a cursor issued for another list'

/** A cursor issued for `listForUser` restarts `listSoleOwned` and the reverse, for the same member. */
async function cursorsOfAnotherList(k: CaseKit): Promise<void> {
  const userId = await k.user()
  await ownedIn(k, userId)
  await ownedIn(k, userId)
  const forUser = (
    cursor: string | undefined,
    limit: number
  ): Promise<MembershipPage<{ workspaceId: string }>> =>
    k.ms.listForUser({ tenantId: k.tenantId, userId, ...cur(cursor), limit })
  const sole = (
    cursor: string | undefined,
    limit: number
  ): Promise<MembershipPage<{ id: string }>> =>
    k.ms.listSoleOwned({
      tenantId: k.tenantId,
      userId,
      ownerRole: k.ownerRole,
      ...cur(cursor),
      limit
    })
  const fromUser = (await forUser(undefined, 1)).nextCursor
  const fromSole = (await sole(undefined, 1)).nextCursor
  if (fromUser === null || fromSole === null) throw new Error('the member has a second page')
  await expectCursorsRestart(sole, fromUser, (w) => w.id, ANOTHER_LIST)
  await expectCursorsRestart(forUser, fromSole, (m) => m.workspaceId, ANOTHER_LIST)
}

/** The last-active workspace round-trips per tenant and member. */
async function lastActiveRoundTrip(k: CaseKit): Promise<void> {
  k.need('lastActiveWorkspace')
  const userId = await k.user()
  const first = { ref: await ownedIn(k, userId) }
  const second = { ref: await ownedIn(k, userId) }
  const ref = { tenantId: k.tenantId, userId }
  expectEqual(await k.ms.getLastActiveWorkspaceId?.(ref), null, 'none is recorded at first')
  await k.ms.setLastActiveWorkspaceId?.({ ...ref, workspaceId: first.ref.workspaceId })
  expectEqual(
    await k.ms.getLastActiveWorkspaceId?.(ref),
    first.ref.workspaceId,
    'the recorded workspace is returned'
  )
  await k.ms.setLastActiveWorkspaceId?.({ ...ref, workspaceId: second.ref.workspaceId })
  expectEqual(
    await k.ms.getLastActiveWorkspaceId?.(ref),
    second.ref.workspaceId,
    'the latest one replaces it'
  )
  expectEqual(
    await k.ms.getLastActiveWorkspaceId?.({ tenantId: k.tenantId, userId: freshId() }),
    null,
    'another member has none'
  )
  expectEqual(
    await k.ms.getLastActiveWorkspaceId?.({ tenantId: freshId(), userId }),
    null,
    'the same account in another tenant has none'
  )
}

/** The ownership cases. */
export const ownerCases: KitCase[] = [
  { name: 'm.transfer.ok-demotes', run: transferOk },
  { name: 'm.transfer.null-keeps-two-owners', run: transferKeepsBoth },
  { name: 'm.transfer.non-owner-from-not_found', run: transferFromNonOwner },
  { name: 'm.transfer.target-not-active-member', run: transferTargetNotMember },
  { name: 'm.removeAll.every-status-and-workspace', run: removeAllEveryStatus },
  { name: 'm.removeAll.sole-owner-blocks-names-ids-writes-nothing', run: removeAllSoleOwner },
  { name: 'm.removeAll.pending-deletion-does-not-block', run: removeAllPendingDeletion },
  { name: 'm.removeAll.stays-in-tenant', run: removeAllStaysInTenant },
  {
    name: 'm.countOwned.counts-pending-and-suspended-workspaces-not-deleted',
    run: countOwnedCases
  },
  { name: 'm.listSoleOwned.excludes-co-owned-and-deleted', run: soleOwnedExcludes },
  { name: 'm.listSoleOwned.order-and-pages', run: soleOwnedOrder },
  { name: 'm.listSoleOwned.same-instant-pages', run: soleOwnedTied },
  { name: 'm.listSoleOwned.bad-cursor-restarts', run: soleOwnedBadCursor },
  { name: 'm.listSoleOwned.cursor-bound-to-exclusion', run: soleOwnedCursorExclusion },
  { name: 'm.cursors.another-list-restarts', run: cursorsOfAnotherList },
  { name: 'm.lastActive.round-trip', run: lastActiveRoundTrip }
]
