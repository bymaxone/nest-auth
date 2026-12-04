/**
 * @fileoverview The kit against adapters that answer in the unusual ways a real store can: a failing
 * arrangement, a racing writer that loses first, and rows that share an instant.
 *
 * @layer Testing
 */

import { createInMemoryWorkspaceStore } from './in-memory-workspace-store'
import { runWorkspacePortConformance } from './workspace-conformance'
import type { WorkspacePortAdapter } from './workspace-conformance.types'

/** An adapter over a fresh store, its ports then overridden by `patch`. */
function adapterWith(
  patch: (store: ReturnType<typeof createInMemoryWorkspaceStore>) => Partial<WorkspacePortAdapter>
): WorkspacePortAdapter {
  const store = createInMemoryWorkspaceStore()
  return {
    workspaces: store.workspaces,
    memberships: store.memberships,
    ownerRole: 'OWNER',
    memberRole: 'MEMBER',
    reset: store.reset,
    hooks: { suspendMembership: store.suspendMembership, enforcesOwnerCap: true },
    ...patch(store)
  }
}

/** The names of the cases that failed. */
async function failedCases(adapter: WorkspacePortAdapter): Promise<string[]> {
  const report = await runWorkspacePortConformance(adapter, { requireAll: true })
  return report.results.filter((r) => r.status === 'failed').map((r) => r.name)
}

describe('workspace conformance kit against unusual stores', () => {
  it('fails a case whose workspace cannot be arranged', async () => {
    // Arrange
    const adapter = adapterWith((s) => ({
      workspaces: {
        ...s.workspaces,
        createWithOwner: async () => ({ status: 'limit_reached' as const })
      }
    }))

    // Act
    const failed = await failedCases(adapter)

    // Assert
    expect(failed).toContain('m.changeRole.ok')
  })

  it('fails a case whose member cannot be arranged', async () => {
    // Arrange
    const adapter = adapterWith((s) => ({
      memberships: { ...s.memberships, create: async () => 'already_member' as const }
    }))

    // Act
    const failed = await failedCases(adapter)

    // Assert
    expect(failed).toContain('m.changeRole.ok')
  })

  it('fails account removal that is refused although nothing is owned alone', async () => {
    // Arrange
    const adapter = adapterWith((s) => ({
      memberships: {
        ...s.memberships,
        removeAllForUser: async () => ({ result: 'last_owner' as const, workspaceIds: [] })
      }
    }))

    // Act
    const failed = await failedCases(adapter)

    // Assert
    expect(failed).toContain('m.removeAll.every-status-and-workspace')
  })

  it('passes when the second writer of a race is the one that wins', async () => {
    // Arrange
    const adapter = adapterWith((s) => {
      let calls = 0
      return {
        workspaces: {
          ...s.workspaces,
          updateStatus: async (p) => {
            if (calls++ % 2 === 0) await new Promise((resolve) => setTimeout(resolve, 5))
            return s.workspaces.updateStatus(p)
          }
        }
      }
    })

    // Act
    const failed = await failedCases(adapter)

    // Assert
    expect(failed).not.toContain('ws.status.lost-cas-race')
  })

  it('passes when the transfer lands before the removal of its target', async () => {
    // Arrange
    const adapter = adapterWith((s) => ({
      memberships: {
        ...s.memberships,
        remove: async (p) => {
          await new Promise((resolve) => setTimeout(resolve, 5))
          return s.memberships.remove(p)
        }
      }
    }))

    // Act
    const failed = await failedCases(adapter)

    // Assert
    expect(failed).not.toContain('m.concurrent.transfer-vs-removal')
  })

  it('passes when every row shares one instant', async () => {
    // Arrange
    jest.useFakeTimers({
      now: new Date(1_700_000_000_000),
      doNotFake: ['setTimeout', 'setInterval', 'setImmediate', 'nextTick', 'queueMicrotask']
    })
    const adapter = adapterWith(() => ({}))

    // Act
    let failed: string[]
    try {
      failed = await failedCases(adapter)
    } finally {
      jest.useRealTimers()
    }

    // Assert
    expect(failed).toEqual([])
  })

  it('lists the sole ownerships of a store that stamps every workspace with one instant', async () => {
    // Arrange
    const instant = new Date(1_700_000_000_000)
    const adapter = adapterWith((s) => ({
      memberships: {
        ...s.memberships,
        listSoleOwned: async (p) => {
          const page = await s.memberships.listSoleOwned(p)
          const items = page.items.map((w) => ({ ...w, createdAt: instant }))
          return { ...page, items: items.sort((a, b) => (a.id < b.id ? 1 : -1)) }
        }
      }
    }))

    // Act
    const failed = await failedCases(adapter)

    // Assert
    expect(failed).not.toContain('m.listSoleOwned.excludes-co-owned-and-deleted')
  })

  it.each([
    ['m.listForUser.bad-cursor-restarts', 'listForUser'],
    ['m.listForWorkspace.bad-cursor-restarts', 'listForWorkspace'],
    ['m.listSoleOwned.bad-cursor-restarts', 'listSoleOwned']
  ] as const)('%s fails when the other list has no second page', async (name, method) => {
    // Arrange
    const adapter = adapterWith((s) => ({
      memberships: {
        ...s.memberships,
        [method]: async (p: never) => ({ ...(await s.memberships[method](p)), nextCursor: null })
      }
    }))

    // Act
    const failed = await failedCases(adapter)

    // Assert
    expect(failed).toContain(name)
  })

  it('refuses to suspend a membership that does not exist', async () => {
    // Arrange
    const store = createInMemoryWorkspaceStore()

    // Act
    const suspend = store.suspendMembership({ tenantId: 't', workspaceId: 'w', userId: 'u' })

    // Assert
    await expect(suspend).rejects.toThrow('No such membership')
  })

  it('fails a racing case when one of its writers rejects', async () => {
    // Arrange
    const adapter = adapterWith((s) => ({
      memberships: {
        ...s.memberships,
        remove: async () => {
          throw new Error('store went away')
        }
      }
    }))

    // Act
    const report = await runWorkspacePortConformance(adapter, { requireAll: true })

    // Assert
    const race = report.results.find((r) => r.name === 'm.concurrent.co-owners-leave-keep-an-owner')
    expect(race).toMatchObject({ status: 'failed', error: 'store went away' })
  })

  it('passes the every-status listing when the store lists a suspended member before the owner', async () => {
    // Arrange: members sharing an instant may come back in either id order, so the store lists the
    // suspended one first on every call.
    const adapter = adapterWith((s) => ({
      memberships: {
        ...s.memberships,
        listForWorkspace: async (p) => {
          const page = await s.memberships.listForWorkspace(p)
          const rank = (status: string): number => (status === 'suspended' ? 0 : 1)
          return { ...page, items: [...page.items].sort((a, b) => rank(a.status) - rank(b.status)) }
        }
      }
    }))

    // Act
    const report = await runWorkspacePortConformance(adapter, { requireAll: true })

    // Assert
    const listing = report.results.find(
      (r) => r.name === 'm.listForWorkspace.includes-every-status'
    )
    expect(listing).toMatchObject({ status: 'passed' })
  })
})
