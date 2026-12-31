/**
 * @fileoverview The conformance cases of the workspace port: creation, reads, rename and the
 * status compare-and-set, with the race between two writers of one status.
 *
 * @layer Testing
 */

import {
  audit,
  expectEqual,
  expectTrue,
  farFuture,
  freshId,
  OTHER_NAME,
  together,
  WORKSPACE_NAME,
  type CaseKit
} from './case-kit'

/** One conformance case: a rule id and the body that checks it through a {@link CaseKit}. */
export interface KitCase {
  /** The rule id. */
  name: string
  /** Checks the rule; rejects when it is broken. */
  run: (k: CaseKit) => Promise<void>
}

/** A workspace created through `createWithOwner` is active, found by id and held by its owner. */
async function createActiveWithOwner(k: CaseKit): Promise<void> {
  const { ref, ownerId, workspace } = await k.workspace()
  expectEqual(workspace.status, 'active', 'a created workspace is active')
  expectEqual(workspace.id, ref.workspaceId, 'the created workspace keeps the id it was given')
  expectEqual(workspace.deletionScheduledAt, null, 'a created workspace has no scheduled deletion')
  expectEqual((await k.ws.findById(ref))?.name, 'Conformance', 'the workspace is stored')
  const owner = await k.ms.find({ ...ref, userId: ownerId })
  expectEqual([owner?.role, owner?.status], [k.ownerRole, 'active'], 'the creator is an owner')
}

/** At the cap, `createWithOwner` answers `limit_reached` and writes nothing. */
async function createLimitReached(k: CaseKit): Promise<void> {
  k.need('enforcesOwnerCap')
  const ownerId = await k.user()
  await k.workspace({ ownerId })
  const ref = { tenantId: k.tenantId, workspaceId: freshId() }
  const result = await k.ws.createWithOwner({
    ...ref,
    name: WORKSPACE_NAME,
    ownerUserId: ownerId,
    ownerRole: k.ownerRole,
    maxWorkspacesPerUser: 1,
    audit: audit.workspace(ref, ownerId)
  })
  expectEqual(result, { status: 'limit_reached' }, 'a creator at the cap is refused')
  expectEqual(await k.ws.findById(ref), null, 'a refused creation stores no workspace')
  expectEqual(await k.ms.find({ ...ref, userId: ownerId }), null, 'nor an owner membership')
}

/** `findById` returns a workspace in every status. */
async function findEveryStatus(k: CaseKit): Promise<void> {
  const { ref } = await k.workspace()
  await k.setStatus(ref, 'active', 'suspended')
  expectEqual((await k.ws.findById(ref))?.status, 'suspended', 'a suspended workspace is found')
  const at = farFuture(0)
  await k.setStatus(ref, 'suspended', 'pending_deletion', at)
  const pending = await k.ws.findById(ref)
  expectEqual(pending?.status, 'pending_deletion', 'a workspace pending deletion is found')
  expectEqual(pending?.deletionScheduledAt?.getTime(), at.getTime(), 'with its deletion instant')
  await k.setStatus(ref, 'pending_deletion', 'deleted')
  expectEqual((await k.ws.findById(ref))?.status, 'deleted', 'a deleted workspace is found')
}

/** `findById` matches both halves of the key. */
async function findBothHalves(k: CaseKit): Promise<void> {
  const { ref } = await k.workspace()
  expectEqual((await k.ws.findById(ref))?.id, ref.workspaceId, 'the full key finds it')
  const otherTenant = await k.ws.findById({ ...ref, tenantId: freshId() })
  expectEqual(otherTenant, null, 'the workspace id alone, under another tenant, finds nothing')
  const otherId = await k.ws.findById({ ...ref, workspaceId: freshId() })
  expectEqual(otherId, null, 'the tenant alone, with another workspace id, finds nothing')
}

/** An owner who still holds the role renames the workspace. */
async function renameOk(k: CaseKit): Promise<void> {
  const { ref, ownerId } = await k.workspace()
  const result = await k.ws.rename({
    ...ref,
    name: 'Renamed',
    actor: k.acting(ownerId),
    audit: audit.workspace(ref, ownerId, 'workspace.renamed')
  })
  expectEqual(result, 'ok', 'a rename by the owner applies')
  expectEqual((await k.ws.findById(ref))?.name, 'Renamed', 'the new name is stored')
}

/** A workspace that does not exist cannot be renamed, whatever the actor. */
async function renameMissing(k: CaseKit): Promise<void> {
  const ownerId = await k.user()
  const ref = { tenantId: k.tenantId, workspaceId: freshId() }
  const result = await k.ws.rename({
    ...ref,
    name: OTHER_NAME,
    actor: k.acting(ownerId),
    audit: audit.workspace(ref, ownerId, 'workspace.renamed')
  })
  expectTrue(
    result === 'not_found' || result === 'actor_changed',
    `renaming a missing workspace answers not_found or actor_changed, got ${result}`
  )
  expectEqual(await k.ws.findById(ref), null, 'a refused rename creates nothing')
}

/** An actor who no longer holds the judged role is refused and the name is kept. */
async function renameDemotedActor(k: CaseKit): Promise<void> {
  const { ref } = await k.workspace()
  const demoted = await k.join(ref)
  const result = await k.ws.rename({
    ...ref,
    name: OTHER_NAME,
    actor: k.acting(demoted, k.ownerRole),
    audit: audit.workspace(ref, demoted, 'workspace.renamed')
  })
  expectEqual(result, 'actor_changed', 'an actor who no longer owns is refused')
  expectEqual((await k.ws.findById(ref))?.name, 'Conformance', 'the name is kept')
}

/** A status change applies while the stored status is the expected one. */
async function statusCasOk(k: CaseKit): Promise<void> {
  const { ref, ownerId } = await k.workspace()
  const at = farFuture(1)
  await k.setStatus(ref, 'active', 'pending_deletion', at)
  const found = await k.ws.findById(ref)
  expectEqual(
    [found?.status, found?.deletionScheduledAt?.getTime()],
    ['pending_deletion', at.getTime()],
    'the status and instant are stored'
  )
  const restored = await k.ws.updateStatus({
    ...ref,
    actor: k.acting(ownerId),
    status: 'active',
    expectedStatus: 'pending_deletion',
    deletionScheduledAt: null,
    audit: audit.workspace(ref, ownerId)
  })
  expectEqual(restored, 'ok', 'a restore by the owner applies')
  expectEqual((await k.ws.findById(ref))?.deletionScheduledAt, null, 'the instant is cleared')
}

/** A status that moved since the caller read it answers `status_conflict` and changes nothing. */
async function statusStaleStatus(k: CaseKit): Promise<void> {
  const { ref } = await k.workspace()
  const result = await k.ws.updateStatus({
    ...ref,
    status: 'deleted',
    expectedStatus: 'suspended',
    deletionScheduledAt: null,
    audit: audit.workspace(ref, null)
  })
  expectEqual(result, 'status_conflict', 'an expected status that is not stored conflicts')
  expectEqual((await k.ws.findById(ref))?.status, 'active', 'nothing moved')
}

/** A deletion instant that differs from the one the caller read answers `status_conflict`. */
async function statusStaleInstant(k: CaseKit): Promise<void> {
  const { ref } = await k.workspace()
  const stored = farFuture(2)
  await k.setStatus(ref, 'active', 'pending_deletion', stored)
  const attempt = async (expected: Date | null): Promise<string> =>
    k.ws.updateStatus({
      ...ref,
      status: 'deleted',
      expectedStatus: 'pending_deletion',
      expectedDeletionScheduledAt: expected,
      deletionScheduledAt: null,
      audit: audit.workspace(ref, null)
    })
  expectEqual(await attempt(farFuture(3)), 'status_conflict', 'another instant conflicts')
  expectEqual(await attempt(null), 'status_conflict', 'no instant, when one is stored, conflicts')
  const found = await k.ws.findById(ref)
  expectEqual(
    [found?.status, found?.deletionScheduledAt?.getTime()],
    ['pending_deletion', stored.getTime()],
    'nothing moved'
  )
}

/** Two dates are equal when they are the same instant, even as different objects. */
async function statusEqualInstantOtherObject(k: CaseKit): Promise<void> {
  const { ref } = await k.workspace()
  await k.setStatus(ref, 'active', 'pending_deletion', farFuture(4))
  const result = await k.ws.updateStatus({
    ...ref,
    status: 'deleted',
    expectedStatus: 'pending_deletion',
    expectedDeletionScheduledAt: new Date(farFuture(4).getTime()),
    deletionScheduledAt: null,
    audit: audit.workspace(ref, null)
  })
  expectEqual(result, 'ok', 'the same instant, as another Date object, matches')
}

/** An absent expected instant is not compared. */
async function statusUndefinedInstant(k: CaseKit): Promise<void> {
  const { ref } = await k.workspace()
  await k.setStatus(ref, 'active', 'pending_deletion', farFuture(5))
  const result = await k.ws.updateStatus({
    ...ref,
    status: 'active',
    expectedStatus: 'pending_deletion',
    deletionScheduledAt: null,
    audit: audit.workspace(ref, null)
  })
  expectEqual(result, 'ok', 'an absent expected instant is not compared')
}

/** An actor who no longer holds the judged role is refused and the status is kept. */
async function statusDemotedActor(k: CaseKit): Promise<void> {
  const { ref } = await k.workspace()
  const demoted = await k.join(ref)
  const result = await k.ws.updateStatus({
    ...ref,
    actor: k.acting(demoted, k.ownerRole),
    status: 'suspended',
    expectedStatus: 'active',
    deletionScheduledAt: null,
    audit: audit.workspace(ref, demoted)
  })
  expectEqual(result, 'actor_changed', 'an actor who no longer owns is refused')
  expectEqual((await k.ws.findById(ref))?.status, 'active', 'the status is kept')
}

/** A change no member made carries no actor and checks none. */
async function statusNoActor(k: CaseKit): Promise<void> {
  const { ref } = await k.workspace()
  await k.setStatus(ref, 'active', 'suspended')
  expectEqual((await k.ws.findById(ref))?.status, 'suspended', 'a change without an actor applies')
}

/** A workspace that does not exist answers `not_found`. */
async function statusMissing(k: CaseKit): Promise<void> {
  const ref = { tenantId: k.tenantId, workspaceId: freshId() }
  const result = await k.ws.updateStatus({
    ...ref,
    status: 'suspended',
    expectedStatus: 'active',
    deletionScheduledAt: null,
    audit: audit.workspace(ref, null)
  })
  expectEqual(result, 'not_found', 'a missing workspace is not found')
}

/** Two writers expecting the same status: exactly one applies. */
async function statusLostCasRace(k: CaseKit): Promise<void> {
  const { ref } = await k.workspace()
  const move = (
    status: 'suspended' | 'pending_deletion',
    deletionScheduledAt: Date | null
  ): Promise<string> =>
    k.ws.updateStatus({
      ...ref,
      status,
      expectedStatus: 'active',
      deletionScheduledAt,
      audit: audit.workspace(ref, null)
    })
  const results = await together([move('suspended', null), move('pending_deletion', farFuture(6))])
  expectEqual(
    [...results].sort(),
    ['ok', 'status_conflict'],
    'one writer wins, the other conflicts'
  )
  const winner = results[0] === 'ok' ? 'suspended' : 'pending_deletion'
  expectEqual((await k.ws.findById(ref))?.status, winner, "the stored status is the winner's")
}

/**
 * An operator suspends and reactivates a workspace: no member actor, the audit event carries the
 * operator, and reactivating stores no schedule. A repeat finds the status already moved. The audit
 * row is not read back, because the port has no read for it: the kit does not verify that a store
 * keeps the event's type, `actorPlane`, `actorId` or `reason`.
 */
async function statusOperatorRoundTrip(k: CaseKit): Promise<void> {
  const { ref } = await k.workspace()
  const operator = { actorPlane: 'platform', actorId: 'operator-1' } as const
  const suspended = {
    ...audit.workspace(ref, null),
    ...operator,
    type: 'workspace.suspended',
    reason: 'a reason'
  } as const
  const reactivated = {
    ...audit.workspace(ref, null),
    ...operator,
    type: 'workspace.reactivated'
  } as const
  const move = (
    status: 'suspended' | 'active',
    expectedStatus: 'active' | 'suspended',
    event: typeof suspended | typeof reactivated
  ): Promise<string> =>
    k.ws.updateStatus({ ...ref, status, expectedStatus, deletionScheduledAt: null, audit: event })
  expectEqual(
    await move('suspended', 'active', suspended),
    'ok',
    'an operator suspends an active workspace'
  )
  expectEqual((await k.ws.findById(ref))?.status, 'suspended', 'the workspace is suspended')
  expectEqual(
    await move('suspended', 'active', suspended),
    'status_conflict',
    'a repeat finds it moved'
  )
  expectEqual(await move('active', 'suspended', reactivated), 'ok', 'an operator reactivates it')
  const found = await k.ws.findById(ref)
  expectEqual(
    [found?.status, found?.deletionScheduledAt],
    ['active', null],
    'it is active with no schedule'
  )
  expectEqual(
    await move('active', 'suspended', reactivated),
    'status_conflict',
    'a second repeat conflicts'
  )
}

/** The workspace port's cases. */
export const workspaceCases: KitCase[] = [
  { name: 'ws.create.active-with-owner', run: createActiveWithOwner },
  { name: 'ws.create.limit-reached-writes-nothing', run: createLimitReached },
  { name: 'ws.find.every-status', run: findEveryStatus },
  { name: 'ws.find.both-halves', run: findBothHalves },
  { name: 'ws.rename.ok', run: renameOk },
  { name: 'ws.rename.missing-writes-nothing', run: renameMissing },
  { name: 'ws.rename.demoted-actor-actor_changed-name-kept', run: renameDemotedActor },
  { name: 'ws.status.cas-ok', run: statusCasOk },
  { name: 'ws.status.stale-status-conflict', run: statusStaleStatus },
  { name: 'ws.status.stale-instant-conflict', run: statusStaleInstant },
  { name: 'ws.status.equal-instant-other-object-ok', run: statusEqualInstantOtherObject },
  { name: 'ws.status.undefined-instant-not-compared', run: statusUndefinedInstant },
  { name: 'ws.status.demoted-actor-actor_changed', run: statusDemotedActor },
  { name: 'ws.status.no-actor-skips-check', run: statusNoActor },
  { name: 'ws.status.missing-not-found', run: statusMissing },
  { name: 'ws.status.lost-cas-race', run: statusLostCasRace },
  { name: 'ws.status.operator-round-trip', run: statusOperatorRoundTrip }
]
