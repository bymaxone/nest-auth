/**
 * @fileoverview The workspace kit run with ids that sort in the reverse of the order they are
 * drawn in, so the order a case lists rows in and the order it sorts them into never agree.
 *
 * @layer Testing
 */

import { createInMemoryWorkspaceStore } from './in-memory-workspace-store'
import { runWorkspacePortConformance, workspacePortConformanceCases } from './workspace-conformance'

describe('workspace conformance kit with ids that sort against the creation order', () => {
  afterEach(() => {
    jest.restoreAllMocks()
  })

  it('passes every case on a correct store', async () => {
    // Arrange: each id sorts below the one drawn before it, so sorting a list of ids reverses the
    // creation order, which is the order the in-memory store lists them in.
    let drawn = 0
    jest.spyOn(globalThis.crypto, 'randomUUID').mockImplementation(() => {
      drawn += 1
      return `00000000-0000-4000-8000-${(0xffffffffffff - drawn).toString(16).padStart(12, '0')}`
    })
    const store = createInMemoryWorkspaceStore()

    // Act
    const report = await runWorkspacePortConformance(
      {
        workspaces: store.workspaces,
        memberships: store.memberships,
        ownerRole: 'OWNER',
        memberRole: 'MEMBER',
        reset: store.reset,
        hooks: { suspendMembership: store.suspendMembership, enforcesOwnerCap: true }
      },
      { requireAll: true }
    )

    // Assert
    expect(drawn).toBeGreaterThan(0)
    expect(report.results.filter((r) => r.status !== 'passed')).toEqual([])
  })

  it('passes the lost race when the second writer is the one that wins', async () => {
    // Arrange: the first status write is held back until the second has been answered, so the
    // answers arrive as ['status_conflict', 'ok'], the order a sorted comparison must not depend on.
    const store = createInMemoryWorkspaceStore()
    let calls = 0
    const updateStatus: typeof store.workspaces.updateStatus = async (params) => {
      calls += 1
      if (calls === 1) await new Promise((resolve) => setTimeout(resolve, 20))
      return await store.workspaces.updateStatus(params)
    }
    const adapter = {
      workspaces: { ...store.workspaces, updateStatus },
      memberships: store.memberships,
      ownerRole: 'OWNER',
      memberRole: 'MEMBER',
      reset: store.reset,
      hooks: { suspendMembership: store.suspendMembership, enforcesOwnerCap: true }
    }
    const lostRace = workspacePortConformanceCases(adapter, { requireAll: true }).find(
      (c) => c.name === 'ws.status.lost-cas-race'
    )

    // Act
    const run = lostRace?.run()

    // Assert
    await expect(run).resolves.toBeUndefined()
    expect(calls).toBeGreaterThanOrEqual(2)
  })
})
