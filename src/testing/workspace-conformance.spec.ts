/**
 * @fileoverview The kit run against the in-memory reference store, with and without its arrange hooks.
 *
 * @layer Testing
 */

import { audit } from './case-kit'
import { createInMemoryWorkspaceStore } from './in-memory-workspace-store'
import { runWorkspacePortConformance, workspacePortConformanceCases } from './workspace-conformance'
import type { WorkspacePortAdapter } from './workspace-conformance.types'

type Store = ReturnType<typeof createInMemoryWorkspaceStore>

/** An adapter over the store, with every hook unless told otherwise. */
function adapterOf(store: Store, withHooks = true): WorkspacePortAdapter {
  return {
    workspaces: store.workspaces,
    memberships: store.memberships,
    ownerRole: 'OWNER',
    memberRole: 'MEMBER',
    reset: store.reset,
    ...(withHooks
      ? { hooks: { suspendMembership: store.suspendMembership, enforcesOwnerCap: true } }
      : {})
  }
}

describe('workspace conformance kit on the in-memory store', () => {
  it('passes every case with every hook and requireAll', async () => {
    // Arrange
    const adapter = adapterOf(createInMemoryWorkspaceStore())

    // Act
    const report = await runWorkspacePortConformance(adapter, { requireAll: true })

    // Assert
    expect(report.results.filter((r) => r.status !== 'passed')).toEqual([])
    expect(report).toMatchObject({ failed: 0, skipped: 0 })
  })

  it('skips and counts the cases that need a hook the adapter does not give', async () => {
    // Arrange
    const adapter = adapterOf(createInMemoryWorkspaceStore(), false)

    // Act
    const report = await runWorkspacePortConformance(adapter)

    // Assert
    expect(report.failed).toBe(0)
    expect(report.skipped).toBeGreaterThan(0)
    expect(report.passed + report.skipped).toBe(report.results.length)
    expect(report.results.find((r) => r.status === 'skipped')?.error).toMatch(/needs `/)
  })

  it('turns every skip into a failure under requireAll', async () => {
    // Arrange
    const adapter = adapterOf(createInMemoryWorkspaceStore(), false)

    // Act
    const report = await runWorkspacePortConformance(adapter, { requireAll: true })

    // Assert
    expect(report.skipped).toBe(0)
    expect(report.failed).toBeGreaterThan(0)
    expect(report.results.find((r) => r.status === 'failed')?.error).toMatch(/does not provide/)
  })

  it('skips the last-active case when the repository does not store it', async () => {
    // Arrange
    const store = createInMemoryWorkspaceStore()
    const { setLastActiveWorkspaceId, getLastActiveWorkspaceId, ...rest } = store.memberships
    void setLastActiveWorkspaceId
    void getLastActiveWorkspaceId
    const adapter = { ...adapterOf(store), memberships: rest }

    // Act
    const report = await runWorkspacePortConformance(adapter)

    // Assert
    const skipped = report.results.filter((r) => r.status === 'skipped')
    expect(skipped.map((r) => r.name)).toEqual(['m.lastActive.round-trip'])
  })

  it('runs without a reset, and calls prepareUser with every fresh user', async () => {
    // Arrange
    const store = createInMemoryWorkspaceStore()
    const prepared: string[] = []
    const { reset, ...base } = adapterOf(store)
    void reset
    const adapter: WorkspacePortAdapter = {
      ...base,
      hooks: {
        ...base.hooks,
        prepareUser: async ({ userId }): Promise<void> => {
          prepared.push(userId)
        }
      }
    }

    // Act
    const report = await runWorkspacePortConformance(adapter, { requireAll: true })

    // Assert
    expect(report.failed).toBe(0)
    expect(prepared.length).toBeGreaterThan(0)
  })

  it('reports a case that throws a value that is not an Error as failed', async () => {
    // Arrange
    const store = createInMemoryWorkspaceStore()
    const adapter = adapterOf(store)
    const broken: WorkspacePortAdapter = {
      ...adapter,
      reset: (): Promise<void> => {
        return Promise.reject('boom')
      }
    }

    // Act
    const report = await runWorkspacePortConformance(broken)

    // Assert
    expect(report.failed).toBe(report.results.length)
    expect(report.results[0]?.error).toBe('boom')
  })

  it('lists one runnable case per rule', async () => {
    // Arrange
    const cases = workspacePortConformanceCases(adapterOf(createInMemoryWorkspaceStore()))

    // Act
    const names = cases.map((c) => c.name)

    // Assert
    expect(new Set(names).size).toBe(names.length)
    await expect(cases[0]?.run()).resolves.toBeUndefined()
  })

  it('creates a workspace when the cap is 0, which the port defines as no limit', async () => {
    // Arrange
    const store = createInMemoryWorkspaceStore()
    const ref = { tenantId: 't-cap', workspaceId: '00000000-0000-4000-8000-000000000001' }
    const params = {
      ...ref,
      name: 'Uncapped',
      ownerUserId: 'u-cap',
      ownerRole: 'OWNER',
      maxWorkspacesPerUser: 0,
      audit: audit.workspace(ref, 'u-cap')
    }

    // Act
    const first = await store.workspaces.createWithOwner(params)
    const second = await store.workspaces.createWithOwner({
      ...params,
      workspaceId: '00000000-0000-4000-8000-000000000002'
    })

    // Assert
    expect([first.status, second.status]).toEqual(['created', 'created'])
  })
})
