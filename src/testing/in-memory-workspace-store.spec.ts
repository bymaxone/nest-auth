/**
 * @fileoverview The reference store read directly: the rules the kit's cases reach only through a
 * case that happens to arrange them, each shown on its own row.
 *
 * @layer Testing
 */

import { MEMBER, OWNER } from './__tests__/workspace-conformance.mutants'
import { audit, freshId, makeCaseKit, type CaseKit } from './case-kit'
import { byKey } from './in-memory-paging'
import { createInMemoryWorkspaceStore } from './in-memory-workspace-store'

/** A kit over a fresh store, with the store itself. */
function fresh(): { store: ReturnType<typeof createInMemoryWorkspaceStore>; k: CaseKit } {
  const store = createInMemoryWorkspaceStore()
  const k = makeCaseKit(
    {
      workspaces: store.workspaces,
      memberships: store.memberships,
      ownerRole: OWNER,
      memberRole: MEMBER,
      hooks: { suspendMembership: store.suspendMembership }
    },
    true
  )
  return { store, k }
}

/** The actor of a call made by `userId` as an owner. */
const asOwner = (
  k: CaseKit,
  userId: string
): CaseKit['acting'] extends (...a: never[]) => infer R ? R : never => k.acting(userId)

describe('byKey', () => {
  it('orders by instant, then by id, in both directions', () => {
    // Arrange
    const pairs: Array<[[number, string], [number, string]]> = [
      [
        [1, 'b'],
        [2, 'a']
      ],
      [
        [2, 'a'],
        [1, 'b']
      ],
      [
        [1, 'a'],
        [1, 'b']
      ],
      [
        [1, 'b'],
        [1, 'a']
      ],
      [
        [1, 'a'],
        [1, 'a']
      ]
    ]

    // Act
    const signs = pairs.map(([a, b]) => Math.sign(byKey(a, b)))

    // Assert
    expect(signs).toEqual([-1, 1, -1, 1, 0])
  })
})

describe('the store keys', () => {
  it('keeps one workspace id apart in two tenants', async () => {
    // Arrange
    const { store, k } = fresh()
    const workspaceId = freshId()
    const tenants = [freshId(), freshId()]
    const owners = [freshId(), freshId()]
    for (const [i, tenantId] of tenants.entries()) {
      await store.workspaces.createWithOwner({
        tenantId,
        workspaceId,
        name: 'Same id',
        ownerUserId: owners[i] ?? '',
        ownerRole: OWNER,
        maxWorkspacesPerUser: 0,
        audit: audit.workspace({ tenantId, workspaceId }, owners[i] ?? '')
      })
    }
    const first = { tenantId: tenants[0] ?? '', workspaceId }

    // Act
    const members = await store.memberships.listForWorkspace({ ...first, limit: 10 })
    const removed = await store.memberships.remove({
      ...first,
      userId: owners[0] ?? '',
      ownerRole: OWNER,
      audit: audit.removed(first, owners[0] ?? '', owners[0] ?? '')
    })

    // Assert
    expect([members.items.map((m) => m.userId), removed, k.tenantId.length]).toEqual([
      [owners[0]],
      'last_owner',
      36
    ])
  })
})

describe('updateStatus', () => {
  it('compares the expected scheduled instant by instant, and null only with null', async () => {
    // Arrange
    const { store, k } = fresh()
    const { ref } = await k.workspace()
    const at = new Date(Date.now() + 1000)
    const attempt = (expected: Date | null, to: 'suspended' | 'active') =>
      store.workspaces.updateStatus({
        ...ref,
        status: to,
        expectedStatus: to === 'suspended' ? 'active' : 'suspended',
        expectedDeletionScheduledAt: expected,
        deletionScheduledAt: null,
        audit: audit.workspace(ref, null, 'workspace.deletion_scheduled')
      })

    // Act
    const answers = [
      await attempt(at, 'suspended'),
      await attempt(null, 'suspended'),
      await attempt(null, 'active'),
      await attempt(null, 'suspended')
    ]

    // Assert
    expect(answers).toEqual(['status_conflict', 'ok', 'ok', 'ok'])
  })

  it('treats two equal instants as the same, and different ones as conflicting', async () => {
    // Arrange
    const { store, k } = fresh()
    const { ref } = await k.workspace()
    const at = new Date(Date.now() + 5000)
    await k.setStatus(ref, 'active', 'pending_deletion', at)
    const attempt = (expected: Date) =>
      store.workspaces.updateStatus({
        ...ref,
        status: 'active',
        expectedStatus: 'pending_deletion',
        expectedDeletionScheduledAt: expected,
        deletionScheduledAt: null,
        audit: audit.workspace(ref, null, 'workspace.deletion_scheduled')
      })

    // Act
    const answers = [await attempt(new Date(at.getTime() + 1)), await attempt(new Date(at))]

    // Assert
    expect(answers).toEqual(['status_conflict', 'ok'])
  })
})

describe('the membership writes', () => {
  it('lets a role change that keeps the owner role, or leaves a member alone, through', async () => {
    // Arrange
    const { store, k } = fresh()
    const { ref, ownerId } = await k.workspace()
    const member = await k.join(ref)
    const change = (userId: string, expected: string, role: string) =>
      store.memberships.changeRole({
        ...ref,
        userId,
        role,
        expectedRole: expected,
        actor: asOwner(k, ownerId),
        ownerRole: OWNER,
        audit: audit.roleChanged(ref, ownerId, userId, expected, role)
      })

    // Act
    const answers = [
      await change(ownerId, OWNER, OWNER),
      await change(member, MEMBER, 'VIEWER'),
      await change(ownerId, OWNER, MEMBER)
    ]

    // Assert
    expect(answers).toEqual(['ok', 'ok', 'last_owner'])
  })

  it('judges a removal on the role and status the caller read', async () => {
    // Arrange
    const { store, k } = fresh()
    const { ref, ownerId } = await k.workspace()
    const suspended = await k.joinSuspended(ref)
    const plain = await k.join(ref)
    const removal = (userId: string, expected: string) =>
      store.memberships.remove({
        ...ref,
        userId,
        expectedRole: expected,
        actor: asOwner(k, ownerId),
        ownerRole: OWNER,
        audit: audit.removed(ref, ownerId, userId)
      })

    // Act
    const answers = [
      await removal(suspended, MEMBER),
      await removal(plain, OWNER),
      await removal(plain, MEMBER)
    ]

    // Assert
    expect(answers).toEqual(['not_found', 'not_found', 'ok'])
  })

  it('removes a suspended owner while another owner is active', async () => {
    // Arrange
    const { store, k } = fresh()
    const { ref, ownerId } = await k.workspace()
    const suspendedOwner = await k.joinSuspended(ref, OWNER)

    // Act
    const answer = await store.memberships.remove({
      ...ref,
      userId: suspendedOwner,
      ownerRole: OWNER,
      audit: audit.removed(ref, ownerId, suspendedOwner)
    })

    // Assert
    expect(answer).toBe('ok')
  })

  it('keeps the owner role when an owner hands over to themselves', async () => {
    // Arrange
    const { store, k } = fresh()
    const { ref, ownerId } = await k.workspace()

    // Act
    const answer = await store.memberships.transferOwnership({
      ...ref,
      fromUserId: ownerId,
      toUserId: ownerId,
      ownerRole: OWNER,
      demoteFromTo: MEMBER,
      audit: audit.transferred(ref, ownerId, ownerId)
    })

    // Assert
    expect([answer, await k.roleOf(ref, ownerId)]).toEqual(['ok', OWNER])
  })
})

describe('the reads', () => {
  it('leaves the statuses it is told to exclude out of the sole ownerships, and a deleted one always', async () => {
    // Arrange
    const { store, k } = fresh()
    const userId = await k.user()
    const live = await k.workspace({ ownerId: userId })
    const pending = await k.workspace({ ownerId: userId })
    const gone = await k.workspace({ ownerId: userId })
    const at = new Date('2026-01-01T00:00:00Z')
    await k.setStatus(pending.ref, 'active', 'pending_deletion', at)
    await k.setStatus(gone.ref, 'active', 'deleted', at)
    const list = (excludeStatuses?: Array<'pending_deletion' | 'suspended'>) =>
      store.memberships.listSoleOwned({
        tenantId: k.tenantId,
        userId,
        ownerRole: OWNER,
        limit: 10,
        ...(excludeStatuses === undefined ? {} : { excludeStatuses })
      })

    // Act
    const [all, withoutPending, none] = await Promise.all([
      list(),
      list(['pending_deletion']),
      list([])
    ])

    // Assert
    expect(all.items.map((w) => w.id)).toEqual([live.ref.workspaceId, pending.ref.workspaceId])
    expect(withoutPending.items.map((w) => w.id)).toEqual([live.ref.workspaceId])
    expect(none.items.map((w) => w.id)).toEqual(all.items.map((w) => w.id))
  })

  it('restarts a sole-ownership cursor read under another exclusion, and keeps it under the same one', async () => {
    // Arrange
    const { store, k } = fresh()
    const userId = await k.user()
    const ids = [
      (await k.workspace({ ownerId: userId })).ref.workspaceId,
      (await k.workspace({ ownerId: userId })).ref.workspaceId,
      (await k.workspace({ ownerId: userId })).ref.workspaceId
    ]
    const list = (
      excludeStatuses: Array<'deleted' | 'pending_deletion' | 'suspended'>,
      cursor?: string
    ) =>
      store.memberships.listSoleOwned({
        tenantId: k.tenantId,
        userId,
        ownerRole: OWNER,
        limit: 1,
        excludeStatuses,
        ...(cursor === undefined ? {} : { cursor })
      })
    const issued = (await list(['suspended', 'pending_deletion'])).nextCursor
    if (issued === null) throw new Error('the member has a second page')

    // Act
    const sameSet = await list(['deleted', 'pending_deletion', 'suspended', 'suspended'], issued)
    const otherSet = await list(['pending_deletion'], issued)

    // Assert
    expect(sameSet.items.map((w) => w.id)).toEqual([ids[1]])
    expect(otherSet.items.map((w) => w.id)).toEqual([ids[0]])
  })

  it('leaves a workspace out of the sole ownerships while the owner is suspended in it', async () => {
    // Arrange
    const { store, k } = fresh()
    const userId = await k.user()
    const { ref } = await k.workspace()
    await k.join(ref, OWNER, userId)
    await k.suspend(ref, userId)

    // Act
    const page = await store.memberships.listSoleOwned({
      tenantId: k.tenantId,
      userId,
      ownerRole: OWNER,
      limit: 10
    })

    // Assert
    expect(page.items).toEqual([])
  })

  it('lists the sole ownerships by workspace creation, whichever membership came first', async () => {
    // Arrange
    const { store, k } = fresh()
    const userId = await k.user()
    const older = await k.workspace()
    const newer = await k.workspace({ ownerId: userId })
    await k.join(older.ref, MEMBER, userId)
    await store.memberships.transferOwnership({
      ...older.ref,
      fromUserId: older.ownerId,
      toUserId: userId,
      ownerRole: OWNER,
      demoteFromTo: MEMBER,
      audit: audit.transferred(older.ref, older.ownerId, userId)
    })

    // Act
    const page = await store.memberships.listSoleOwned({
      tenantId: k.tenantId,
      userId,
      ownerRole: OWNER,
      limit: 10
    })

    // Assert
    expect(page.items.map((w) => w.id)).toEqual([older.ref.workspaceId, newer.ref.workspaceId])
  })

  it('refuses a cursor of the wrong length, and issues a cursor of a page of no rows', async () => {
    // Arrange
    const { store, k } = fresh()
    const userId = await k.user()
    const first = await k.workspace({ ownerId: userId })
    await k.workspace({ ownerId: userId })
    const list = (cursor: string | undefined, limit: number) =>
      store.memberships.listSoleOwned({
        tenantId: k.tenantId,
        userId,
        ownerRole: OWNER,
        limit,
        ...(cursor === undefined ? {} : { cursor })
      })
    const page = await list(undefined, 1)
    const issued = JSON.parse(Buffer.from(page.nextCursor ?? '', 'base64url').toString('utf8'))
    const padded = Buffer.from(JSON.stringify([...issued, 'extra'])).toString('base64url')
    const empty = await list(undefined, 0)

    // Act
    const restarted = await list(padded, 1)

    // Assert
    expect([
      restarted.items.map((w) => w.id),
      JSON.parse(Buffer.from(empty.nextCursor ?? '', 'base64url').toString('utf8')).slice(1)
    ]).toEqual([[first.ref.workspaceId], [0, '']])
  })
})

describe('reset and the clock', () => {
  it('clears every table on reset, and stamps instants no earlier than now', async () => {
    // Arrange
    const { store, k } = fresh()
    const before = Date.now()
    const { ref, ownerId, workspace } = await k.workspace()
    await store.memberships.setLastActiveWorkspaceId?.({
      tenantId: ref.tenantId,
      userId: ownerId,
      workspaceId: ref.workspaceId
    })

    // Act
    await store.reset()

    // Assert
    expect([
      workspace.createdAt.getTime() >= before,
      await store.workspaces.findById(ref),
      await k.ms.find({ ...ref, userId: ownerId }),
      await store.memberships.getLastActiveWorkspaceId?.({
        tenantId: ref.tenantId,
        userId: ownerId
      })
    ]).toEqual([true, null, null, null])
  })
})
