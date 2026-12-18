/**
 * @fileoverview The conformance cases of the membership port that touch one membership: the
 * reads, `create`, `changeRole` and `remove`.
 *
 * @layer Testing
 */

import type { MembershipPage } from '../server/interfaces/membership-repository.interface'
import type { WorkspaceRef } from '../server/interfaces/workspace-repository.interface'
import { audit, cur, expectEqual, freshId, ownedIn, type CaseKit } from './case-kit'
import type { KitCase } from './workspace-cases'

/** Two cursors that were never issued for the list they are used on, besides a foreign one. */
export const GARBAGE_CURSORS = ['not-a-cursor', Buffer.from('{}').toString('base64url')]

/** Reads every page of a list, `limit` rows at a time. */
export async function readAllPages<T>(
  page: (cursor: string | undefined, limit: number) => Promise<MembershipPage<T>>,
  limit: number
): Promise<{ items: T[]; pages: number }> {
  const items: T[] = []
  let cursor: string | undefined
  let pages = 0
  do {
    const next = await page(cursor, limit)
    items.push(...next.items)
    cursor = next.nextCursor ?? undefined
    pages += 1
  } while (cursor !== undefined && pages < 50)
  return { items, pages }
}

/**
 * Rows created together, and so possibly at one instant, still page one at a time without loss
 * or repeat. It does not say which of the tied rows comes first.
 *
 * @param list - One page of the list under test.
 * @param idOf - The id that tells a row apart.
 * @param created - The ids of the rows the case created.
 */
export async function expectTiedRowsPage<T>(
  list: (cursor: string | undefined, limit: number) => Promise<MembershipPage<T>>,
  idOf: (row: T) => string,
  created: readonly string[]
): Promise<void> {
  const ids = async (limit: number): Promise<string[]> =>
    (await readAllPages(list, limit)).items.map(idOf).sort()
  expectEqual(await ids(100), [...created].sort(), 'the list holds the rows created together')
  expectEqual(
    await ids(1),
    [...created].sort(),
    'rows created together page without loss or repeat'
  )
}

/** A cursor issued for another list, or none ever issued, restarts the list instead of widening it. */
export async function expectCursorsRestart<T>(
  page: (cursor: string | undefined, limit: number) => Promise<MembershipPage<T>>,
  foreign: string,
  idOf: (row: T) => string,
  what: string
): Promise<void> {
  const first = (await page(undefined, 1)).items.map(idOf)
  expectEqual(first.length, 1, `${what}: the list has a first page`)
  for (const cursor of [foreign, ...GARBAGE_CURSORS]) {
    const restarted = (await page(cursor, 1)).items.map(idOf)
    expectEqual(restarted, first, `${what}: a cursor it did not issue restarts from the first page`)
  }
}

/** `find` returns a membership in any status. */
async function findEveryStatus(k: CaseKit): Promise<void> {
  k.need('suspendMembership')
  const { ref, ownerId } = await k.workspace()
  const suspended = await k.joinSuspended(ref)
  expectEqual(
    (await k.ms.find({ ...ref, userId: ownerId }))?.status,
    'active',
    'an active member is found'
  )
  expectEqual(
    (await k.ms.find({ ...ref, userId: suspended }))?.status,
    'suspended',
    'a suspended member is found'
  )
}

/** `find` matches all three parts of the key. */
async function findAllThreeParts(k: CaseKit): Promise<void> {
  const { ref, ownerId } = await k.workspace()
  const found = await k.ms.find({ ...ref, userId: ownerId })
  expectEqual(
    [found?.tenantId, found?.workspaceId, found?.userId, found?.invitedByUserId],
    [ref.tenantId, ref.workspaceId, ownerId, null],
    'the full key finds the membership with its key and no inviter'
  )
  expectEqual(
    await k.ms.find({ ...ref, tenantId: freshId(), userId: ownerId }),
    null,
    'another tenant finds nothing'
  )
  expectEqual(
    await k.ms.find({ ...ref, workspaceId: freshId(), userId: ownerId }),
    null,
    'another workspace finds nothing'
  )
  expectEqual(await k.ms.find({ ...ref, userId: freshId() }), null, 'another user finds nothing')
}

/** `listForUser` lists active memberships of active workspaces only. */
async function listForUserOnlyActive(k: CaseKit): Promise<void> {
  const userId = await k.user()
  const live = await ownedIn(k, userId)
  for (const status of ['suspended', 'deleted', 'pending_deletion'] as const) {
    await ownedIn(k, userId, status)
  }
  if (k.has('suspendMembership')) {
    const other = await k.workspace()
    await k.join(other.ref, k.memberRole, userId)
    await k.suspend(other.ref, userId)
  }
  const page = await k.ms.listForUser({ tenantId: k.tenantId, userId, limit: 100 })
  expectEqual(
    page.items.map((m) => m.workspaceId),
    [live.workspaceId],
    'only the active membership of an active workspace is listed'
  )
  expectEqual(page.items[0]?.workspace.id, live.workspaceId, 'each row carries its workspace')
  expectEqual(page.items[0]?.workspace.status, 'active', 'in its current status')
}

/** `listForUser` orders by membership creation, then workspace id, and pages without loss. */
async function listForUserOrder(k: CaseKit): Promise<void> {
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
  ): Promise<MembershipPage<{ workspaceId: string; createdAt: Date }>> =>
    k.ms.listForUser({ tenantId: k.tenantId, userId, ...cur(cursor), limit })
  const whole = await readAllPages(list, 100)
  expectEqual(
    whole.items.map((m) => m.workspaceId),
    ids,
    'rows come in creation order'
  )
  const paged = await readAllPages(list, 2)
  expectEqual(
    [paged.items.map((m) => m.workspaceId), paged.pages],
    [ids, 2],
    'pages of two cover the list once'
  )
}

/** `listForUser` restarts on a cursor it did not issue. */
async function listForUserBadCursor(k: CaseKit): Promise<void> {
  const [a, b] = [await k.user(), await k.user()]
  for (const owner of [a, a, b, b]) await k.workspace({ ownerId: owner })
  const list = (
    cursor: string | undefined,
    limit: number
  ): Promise<MembershipPage<{ workspaceId: string }>> =>
    k.ms.listForUser({ tenantId: k.tenantId, userId: a, ...cur(cursor), limit })
  const foreign = (await k.ms.listForUser({ tenantId: k.tenantId, userId: b, limit: 1 })).nextCursor
  if (foreign === null) throw new Error('the other member has a second page')
  await expectCursorsRestart(list, foreign, (m) => m.workspaceId, 'listForUser')
}

/** `listForWorkspace` lists members in every status. */
async function listForWorkspaceEveryStatus(k: CaseKit): Promise<void> {
  k.need('suspendMembership')
  const { ref, ownerId } = await k.workspace()
  const suspended = await k.joinSuspended(ref)
  const rows = await k.members(ref)
  const statusOf = (userId: string): string | undefined =>
    rows.find((m) => m.userId === userId)?.status
  expectEqual(
    [rows.length, statusOf(ownerId), statusOf(suspended)],
    [2, 'active', 'suspended'],
    'a suspended member is listed'
  )
}

/** Memberships of one user created together page one at a time without loss or repeat. */
async function listForUserTied(k: CaseKit): Promise<void> {
  const userId = await k.user()
  const created = [
    (await ownedIn(k, userId)).workspaceId,
    (await ownedIn(k, userId)).workspaceId,
    (await ownedIn(k, userId)).workspaceId
  ]
  await expectTiedRowsPage(
    (cursor, limit) => k.ms.listForUser({ tenantId: k.tenantId, userId, ...cur(cursor), limit }),
    (m) => m.workspaceId,
    created
  )
}

/** Members of one workspace created together page one at a time without loss or repeat. */
async function listForWorkspaceTied(k: CaseKit): Promise<void> {
  const { ref, ownerId } = await k.workspace()
  const created = [ownerId, await k.join(ref), await k.join(ref)]
  await expectTiedRowsPage(
    (cursor, limit) => k.ms.listForWorkspace({ ...ref, ...cur(cursor), limit }),
    (m) => m.userId,
    created
  )
}

/** `countForWorkspace` counts the active members of one workspace and no one else's. */
async function countForWorkspaceActiveOnly(k: CaseKit): Promise<void> {
  k.need('countForWorkspace')
  k.need('suspendMembership')
  const count = async (ref: WorkspaceRef): Promise<number> => {
    // `need` above has already skipped the case for an adapter without the method.
    const counter = k.ms.countForWorkspace as (of: WorkspaceRef) => Promise<number>
    return counter.call(k.ms, ref)
  }
  const { ref } = await k.workspace()
  const other = await k.workspace()
  await k.join(ref)
  await k.joinSuspended(ref)
  await k.join(other.ref)
  await k.join(other.ref)
  expectEqual(
    [await count(ref), await count(other.ref)],
    [2, 3],
    'a suspended member is not counted, and another workspace is not counted'
  )
  // Stryker disable next-line StringLiteral: any tenant but the kit's own answers 0 from a correct store, the empty one too
  const elsewhere = `${k.tenantId}-elsewhere`
  expectEqual(await count({ ...ref, tenantId: elsewhere }), 0, 'the count is scoped by the tenant')
}

/** `listForWorkspace` orders by membership creation, then user id, and pages without loss. */
async function listForWorkspaceOrder(k: CaseKit): Promise<void> {
  const { ref, ownerId } = await k.workspace()
  const next = async (): Promise<string> => {
    await k.pause()
    return k.join(ref)
  }
  const ids = [ownerId, await next(), await next()]
  const list = (
    cursor: string | undefined,
    limit: number
  ): Promise<MembershipPage<{ userId: string; createdAt: Date }>> =>
    k.ms.listForWorkspace({ ...ref, ...cur(cursor), limit })
  const whole = await readAllPages(list, 100)
  expectEqual(
    whole.items.map((m) => m.userId),
    ids,
    'rows come in creation order'
  )
  const paged = await readAllPages(list, 2)
  expectEqual(
    [paged.items.map((m) => m.userId), paged.pages],
    [ids, 2],
    'pages of two cover the list once'
  )
}

/** `listForWorkspace` restarts on a cursor it did not issue. */
async function listForWorkspaceBadCursor(k: CaseKit): Promise<void> {
  const mine = await k.workspace()
  const theirs = await k.workspace()
  await k.join(mine.ref)
  await k.join(theirs.ref)
  const list = (
    cursor: string | undefined,
    limit: number
  ): Promise<MembershipPage<{ userId: string }>> =>
    k.ms.listForWorkspace({ ...mine.ref, ...cur(cursor), limit })
  const foreign = (await k.ms.listForWorkspace({ ...theirs.ref, limit: 1 })).nextCursor
  if (foreign === null) throw new Error('the other workspace has a second page')
  await expectCursorsRestart(list, foreign, (m) => m.userId, 'listForWorkspace')
}

/** `create` adds an active member with the inviter recorded. */
async function createOk(k: CaseKit): Promise<void> {
  const { ref, ownerId } = await k.workspace()
  const userId = await k.user()
  const result = await k.ms.create({
    ...ref,
    userId,
    role: k.memberRole,
    invitedByUserId: ownerId,
    audit: audit.joined(ref, userId, k.memberRole)
  })
  expectEqual(result, 'ok', 'a new member is added')
  const row = await k.ms.find({ ...ref, userId })
  expectEqual(
    [row?.role, row?.status, row?.invitedByUserId],
    [k.memberRole, 'active', ownerId],
    'with its role, status and inviter'
  )
}

/** `create` for an existing member answers `already_member` and changes nothing. */
async function createDuplicate(k: CaseKit): Promise<void> {
  const { ref, ownerId } = await k.workspace()
  const result = await k.ms.create({
    ...ref,
    userId: ownerId,
    role: k.memberRole,
    invitedByUserId: null,
    audit: audit.joined(ref, ownerId, k.memberRole)
  })
  expectEqual(result, 'already_member', 'an existing member is refused')
  expectEqual(await k.roleOf(ref, ownerId), k.ownerRole, 'the role is kept')
}

/** A suspended member is still a member. */
async function createSuspendedDuplicate(k: CaseKit): Promise<void> {
  k.need('suspendMembership')
  const { ref } = await k.workspace()
  const userId = await k.joinSuspended(ref)
  const result = await k.ms.create({
    ...ref,
    userId,
    role: k.ownerRole,
    invitedByUserId: null,
    audit: audit.joined(ref, userId, k.ownerRole)
  })
  expectEqual(result, 'already_member', 'a suspended member is refused')
  const row = await k.ms.find({ ...ref, userId })
  expectEqual([row?.role, row?.status], [k.memberRole, 'suspended'], 'and stays as it was')
}

/** `create` into a workspace that does not exist answers `workspace_not_found`. */
async function createMissingWorkspace(k: CaseKit): Promise<void> {
  const ref = { tenantId: k.tenantId, workspaceId: freshId() }
  const userId = await k.user()
  const result = await k.ms.create({
    ...ref,
    userId,
    role: k.memberRole,
    invitedByUserId: null,
    audit: audit.joined(ref, userId, k.memberRole)
  })
  expectEqual(result, 'workspace_not_found', 'a missing workspace is reported')
  expectEqual(await k.ms.find({ ...ref, userId }), null, 'and no membership is stored')
}

/** The parameters of a `changeRole` call by `actor` on `userId`. */
function change(
  k: CaseKit,
  ref: { tenantId: string; workspaceId: string },
  actor: string,
  userId: string,
  to: string,
  expected: string,
  actorRole = k.ownerRole
): Parameters<CaseKit['ms']['changeRole']>[0] {
  return {
    ...ref,
    userId,
    role: to,
    expectedRole: expected,
    actor: k.acting(actor, actorRole),
    ownerRole: k.ownerRole,
    audit: audit.roleChanged(ref, actor, userId, expected, to)
  }
}

/** An owner promotes a member, and an owner can be demoted while another remains. */
async function changeRoleOk(k: CaseKit): Promise<void> {
  const { ref, ownerId } = await k.workspace()
  const second = await k.join(ref)
  expectEqual(
    await k.ms.changeRole(change(k, ref, ownerId, second, k.ownerRole, k.memberRole)),
    'ok',
    'a member is promoted'
  )
  expectEqual(await k.roleOf(ref, second), k.ownerRole, 'the new role is stored')
  expectEqual(
    await k.ms.changeRole(change(k, ref, second, ownerId, k.memberRole, k.ownerRole)),
    'ok',
    'an owner is demoted while another remains'
  )
  expectEqual(await k.roleOf(ref, ownerId), k.memberRole, 'the demotion is stored')
}

/** The only active owner cannot be demoted. */
async function changeRoleSoleOwner(k: CaseKit): Promise<void> {
  const { ref, ownerId } = await k.workspace()
  await k.join(ref)
  expectEqual(
    await k.ms.changeRole(change(k, ref, ownerId, ownerId, k.memberRole, k.ownerRole)),
    'last_owner',
    'the sole owner is protected'
  )
  expectEqual(await k.roleOf(ref, ownerId), k.ownerRole, 'and keeps the role')
}

/** A suspended owner does not count as an owner. */
async function changeRoleSuspendedOwner(k: CaseKit): Promise<void> {
  k.need('suspendMembership')
  const { ref, ownerId } = await k.workspace()
  await k.joinSuspended(ref, k.ownerRole)
  expectEqual(
    await k.ms.changeRole(change(k, ref, ownerId, ownerId, k.memberRole, k.ownerRole)),
    'last_owner',
    'a suspended co-owner does not count'
  )
  expectEqual(await k.roleOf(ref, ownerId), k.ownerRole, 'the active owner keeps the role')
}

/** A member whose role moved since the library read it answers `not_found` and keeps it. */
async function changeRoleStaleExpected(k: CaseKit): Promise<void> {
  const { ref, ownerId } = await k.workspace()
  const member = await k.join(ref)
  expectEqual(
    await k.ms.changeRole(change(k, ref, ownerId, member, k.ownerRole, k.ownerRole)),
    'not_found',
    'a role other than the stored one is not found'
  )
  expectEqual(await k.roleOf(ref, member), k.memberRole, 'the role is kept')
  expectEqual(
    await k.ms.changeRole(change(k, ref, ownerId, freshId(), k.ownerRole, k.memberRole)),
    'not_found',
    'a missing member is not found'
  )
}

/** An actor who no longer holds the judged role is refused. */
async function changeRoleDemotedActor(k: CaseKit): Promise<void> {
  const { ref } = await k.workspace()
  const [actor, member] = [await k.join(ref), await k.join(ref)]
  expectEqual(
    await k.ms.changeRole(change(k, ref, actor, member, k.ownerRole, k.memberRole)),
    'actor_changed',
    'a demoted actor is refused'
  )
  expectEqual(await k.roleOf(ref, member), k.memberRole, 'the member is unchanged')
}

/** The parameters of a `remove` call. */
function removal(
  k: CaseKit,
  ref: { tenantId: string; workspaceId: string },
  userId: string,
  judged?: { actor: string; expected: string; actorRole?: string }
): Parameters<CaseKit['ms']['remove']>[0] {
  const by = judged?.actor ?? userId
  return {
    ...ref,
    userId,
    ownerRole: k.ownerRole,
    audit: audit.removed(ref, by, userId),
    ...(judged === undefined
      ? {}
      : { expectedRole: judged.expected, actor: k.acting(judged.actor, judged.actorRole) })
  }
}

/** An owner removes a member. */
async function removeOk(k: CaseKit): Promise<void> {
  const { ref, ownerId } = await k.workspace()
  const member = await k.join(ref)
  expectEqual(
    await k.ms.remove(removal(k, ref, member, { actor: ownerId, expected: k.memberRole })),
    'ok',
    'a member is removed'
  )
  expectEqual(await k.ms.find({ ...ref, userId: member }), null, 'the membership is gone')
}

/** The only active owner cannot be removed. */
async function removeSoleOwner(k: CaseKit): Promise<void> {
  const { ref, ownerId } = await k.workspace()
  await k.join(ref)
  expectEqual(
    await k.ms.remove(removal(k, ref, ownerId, { actor: ownerId, expected: k.ownerRole })),
    'last_owner',
    'the sole owner is protected'
  )
  expectEqual(await k.roleOf(ref, ownerId), k.ownerRole, 'and stays')
}

/** A member leaves without an actor; the last owner cannot. */
async function removeLeave(k: CaseKit): Promise<void> {
  const { ref, ownerId } = await k.workspace()
  const second = await k.join(ref, k.ownerRole)
  expectEqual(await k.ms.remove(removal(k, ref, second)), 'ok', 'a co-owner leaves')
  expectEqual(
    await k.ms.remove(removal(k, ref, ownerId)),
    'last_owner',
    'the last owner cannot leave'
  )
  expectEqual(await k.roleOf(ref, ownerId), k.ownerRole, 'and stays')
}

/** A member whose role moved since the library read it answers `not_found` and stays. */
async function removeStaleExpected(k: CaseKit): Promise<void> {
  const { ref, ownerId } = await k.workspace()
  const member = await k.join(ref)
  expectEqual(
    await k.ms.remove(removal(k, ref, member, { actor: ownerId, expected: k.ownerRole })),
    'not_found',
    'a role other than the stored one is not found'
  )
  expectEqual(await k.roleOf(ref, member), k.memberRole, 'the member stays')
  expectEqual(
    await k.ms.remove(removal(k, ref, freshId(), { actor: ownerId, expected: k.memberRole })),
    'not_found',
    'a missing member is not found'
  )
}

/** An actor who no longer holds the judged role is refused. */
async function removeDemotedActor(k: CaseKit): Promise<void> {
  const { ref } = await k.workspace()
  const [actor, member] = [await k.join(ref), await k.join(ref)]
  expectEqual(
    await k.ms.remove(removal(k, ref, member, { actor, expected: k.memberRole })),
    'actor_changed',
    'a demoted actor is refused'
  )
  expectEqual(await k.roleOf(ref, member), k.memberRole, 'the member stays')
}

/** The cases of the membership port that touch one membership. */
export const membershipCases: KitCase[] = [
  { name: 'm.find.every-status', run: findEveryStatus },
  { name: 'm.find.all-three-parts', run: findAllThreeParts },
  { name: 'm.listForUser.only-active-in-active', run: listForUserOnlyActive },
  { name: 'm.listForUser.order-and-pages', run: listForUserOrder },
  { name: 'm.listForUser.same-instant-pages', run: listForUserTied },
  { name: 'm.listForUser.bad-cursor-restarts', run: listForUserBadCursor },
  { name: 'm.listForWorkspace.includes-every-status', run: listForWorkspaceEveryStatus },
  { name: 'm.listForWorkspace.order-and-pages', run: listForWorkspaceOrder },
  { name: 'm.listForWorkspace.same-instant-pages', run: listForWorkspaceTied },
  { name: 'm.listForWorkspace.bad-cursor-restarts', run: listForWorkspaceBadCursor },
  { name: 'm.countForWorkspace.active-only', run: countForWorkspaceActiveOnly },
  { name: 'm.create.ok', run: createOk },
  { name: 'm.create.duplicate-is-already_member', run: createDuplicate },
  { name: 'm.create.suspended-is-already_member', run: createSuspendedDuplicate },
  { name: 'm.create.missing-workspace', run: createMissingWorkspace },
  { name: 'm.changeRole.ok', run: changeRoleOk },
  { name: 'm.changeRole.sole-owner-last_owner', run: changeRoleSoleOwner },
  { name: 'm.changeRole.suspended-owner-does-not-count', run: changeRoleSuspendedOwner },
  { name: 'm.changeRole.stale-expected-role-not_found', run: changeRoleStaleExpected },
  { name: 'm.changeRole.demoted-actor-actor_changed', run: changeRoleDemotedActor },
  { name: 'm.remove.ok', run: removeOk },
  { name: 'm.remove.sole-owner-last_owner', run: removeSoleOwner },
  { name: 'm.remove.leave-without-actor', run: removeLeave },
  { name: 'm.remove.stale-expected-role-not_found', run: removeStaleExpected },
  { name: 'm.remove.demoted-actor-actor_changed', run: removeDemotedActor }
]
