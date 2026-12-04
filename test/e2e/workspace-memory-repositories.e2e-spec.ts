/**
 * @fileoverview Pins the in-memory repositories the workspace e2e suites rely on.
 *
 * @layer Test
 */

import { membershipKey, memoryRepositories } from './workspace-memory-repositories'

/**
 * Builds a store in which `u1` solely owns `active` and `pending` (the latter pending deletion) in
 * tenant `t1`, and is a viewer of `other`, owned by `u2`.
 */
async function soleOwnerOfActiveAndPending(): Promise<ReturnType<typeof memoryRepositories>> {
  const repositories = memoryRepositories()
  const { workspaces, seedMember } = repositories
  const audit = { type: 'workspace.created', actorUserId: 'u1', at: '' } as const
  for (const workspaceId of ['active', 'pending', 'other']) {
    const ref = { tenantId: 't1', workspaceId }
    await workspaces.createWithOwner({
      ...ref,
      name: workspaceId,
      ownerUserId: workspaceId === 'other' ? 'u2' : 'u1',
      ownerRole: 'owner',
      maxWorkspacesPerUser: 0,
      audit: { ...audit, ...ref }
    })
  }
  seedMember('other', 'u1', 'viewer')
  await workspaces.updateStatus({
    tenantId: 't1',
    workspaceId: 'pending',
    status: 'pending_deletion',
    expectedStatus: 'active',
    deletionScheduledAt: new Date(1_000),
    audit: {
      ...audit,
      type: 'workspace.deletion_scheduled',
      tenantId: 't1',
      workspaceId: 'pending'
    }
  })
  return repositories
}

describe('workspace memory repositories', () => {
  it('keeps two memberships apart when their identifiers share the delimiter character', async () => {
    // Arrange: ('a/b', 'c') and ('a', 'b/c') would collide under a '/'-joined key
    const { memberships, seedMember } = memoryRepositories()
    seedMember('a/b', 'c', 'admin')
    seedMember('a', 'b/c', 'member')

    // Act
    const first = await memberships.find({ tenantId: 't1', workspaceId: 'a/b', userId: 'c' })
    const second = await memberships.find({ tenantId: 't1', workspaceId: 'a', userId: 'b/c' })

    // Assert
    expect(first?.role).toBe('admin')
    expect(second?.role).toBe('member')
    expect(membershipKey('a/b', 'c')).not.toBe(membershipKey('a', 'b/c'))
  })

  it('refuses a status change whose expected deletion deadline is no longer the stored one', async () => {
    // Arrange: a workspace scheduled for deletion at one instant
    const { workspaces } = memoryRepositories()
    const ref = { tenantId: 't1', workspaceId: 'w1' }
    await workspaces.createWithOwner({
      ...ref,
      name: 'Acme',
      ownerUserId: 'u1',
      ownerRole: 'owner',
      audit: { type: 'workspace.created', ...ref, actorUserId: 'u1', at: new Date(0).toISOString() }
    } as never)
    const scheduled = new Date(1_000)
    const audit = { type: 'workspace.deleted', ...ref, actorUserId: null, at: '' } as never
    await workspaces.updateStatus({
      ...ref,
      status: 'pending_deletion',
      expectedStatus: 'active',
      deletionScheduledAt: scheduled,
      audit
    })

    // Act: a finalizer that read an earlier schedule, then one that read the current one
    const stale = await workspaces.updateStatus({
      ...ref,
      status: 'deleted',
      expectedStatus: 'pending_deletion',
      expectedDeletionScheduledAt: new Date(500),
      deletionScheduledAt: null,
      audit
    })
    const current = await workspaces.updateStatus({
      ...ref,
      status: 'deleted',
      expectedStatus: 'pending_deletion',
      expectedDeletionScheduledAt: new Date(1_000),
      deletionScheduledAt: null,
      audit
    })

    // Assert
    expect(stale).toBe('status_conflict')
    expect(current).toBe('ok')
  })

  /*
   * Scenario: an account is the sole owner of an active workspace and of one pending deletion, and
   *   a viewer of a third; its account removal is asked before and after the active one is shared.
   * Expected: the first answer names only the active workspace and removes nothing; the second
   *   removes all three memberships.
   * Why: the e2e suites rely on this fake deciding the account-removal last-owner rule the way the
   *   port's JSDoc states it, pending deletions excepted.
   */
  it('blocks an account removal only on a sole-owned workspace that is not pending deletion', async () => {
    // Arrange
    const { memberships, seedMember } = await soleOwnerOfActiveAndPending()
    const removal = { tenantId: 't1', userId: 'u1', ownerRole: 'owner' }
    const event = {
      type: 'member.removed',
      tenantId: 't1',
      actorUserId: null,
      userId: 'u1',
      at: ''
    } as const

    // Act
    const blocked = await memberships.removeAllForUser({ ...removal, audit: event })
    seedMember('active', 'u3', 'owner')
    const done = await memberships.removeAllForUser({ ...removal, audit: event })

    // Assert
    expect(blocked).toEqual({ result: 'last_owner', workspaceIds: ['active'] })
    expect(done.result).toBe('ok')
    const removed = done.result === 'ok' ? done.removed : []
    expect([...removed].sort((a, b) => a.workspaceId.localeCompare(b.workspaceId))).toEqual([
      { workspaceId: 'active', role: 'owner' },
      { workspaceId: 'other', role: 'viewer' },
      { workspaceId: 'pending', role: 'owner' }
    ])
    expect(
      await memberships.find({ tenantId: 't1', workspaceId: 'other', userId: 'u1' })
    ).toBeNull()
  })
})
