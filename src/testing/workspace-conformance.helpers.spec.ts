/**
 * @fileoverview The kit's own helpers, read directly: the audit templates, the fixture instants,
 * the paging and ordering helpers, and the arranging helpers that a case trusts.
 *
 * @layer Testing
 */

import { MEMBER, OWNER } from './__tests__/workspace-conformance.mutants'
import { expectOneApplies, STALE } from './concurrent-cases'
import {
  audit,
  farFuture,
  OTHER_NAME,
  freshId,
  makeCaseKit,
  moveTo,
  ownedIn,
  WorkspaceCaseSkipped
} from './case-kit'
import { createInMemoryWorkspaceStore } from './in-memory-workspace-store'
import { expectTiedRowsPage, GARBAGE_CURSORS, readAllPages } from './membership-cases'
import { runWorkspacePortConformance, workspacePortConformanceCases } from './workspace-conformance'
import type { WorkspacePortAdapter } from './workspace-conformance.types'

/** An adapter over a fresh store, its ports then overridden by `patch`. */
function adapterWith(
  patch: (store: ReturnType<typeof createInMemoryWorkspaceStore>) => Partial<WorkspacePortAdapter>
): WorkspacePortAdapter {
  const store = createInMemoryWorkspaceStore()
  return {
    workspaces: store.workspaces,
    memberships: store.memberships,
    ownerRole: OWNER,
    memberRole: MEMBER,
    hooks: { suspendMembership: store.suspendMembership },
    ...patch(store)
  }
}

describe('the audit templates', () => {
  const ref = { tenantId: 'tenant', workspaceId: 'workspace' }

  it('records a member leaving when the actor is the member, a removal otherwise', () => {
    // Arrange
    const leaving = audit.removed(ref, 'a', 'a')
    const removed = audit.removed(ref, 'a', 'b')

    // Act
    const types = [leaving.type, removed.type]

    // Assert
    expect(types).toEqual(['member.left', 'member.removed'])
  })

  it('gives a joining member an address, not the id', () => {
    // Arrange
    const joined = audit.joined(ref, 'user-1', 'member')

    // Act
    const email = 'email' in joined ? joined.email : undefined

    // Assert
    expect(email).toBe('user-1@example.test')
  })
})

describe('the removals the race cases start', () => {
  it('name the actor and the role they expect when an owner removes a member', async () => {
    // Arrange
    const sent: { expectedRole: string | undefined; actor: unknown }[] = []
    const adapter = adapterWith((s) => ({
      memberships: {
        ...s.memberships,
        remove: async (p) => {
          sent.push({ expectedRole: p.expectedRole, actor: p.actor })
          return s.memberships.remove(p)
        }
      }
    }))
    const names = ['m.concurrent.transfer-vs-removal', 'm.concurrent.removal-vs-role-change']

    // Act
    for (const c of workspacePortConformanceCases(adapter).filter((x) => names.includes(x.name))) {
      await c.run()
    }

    // Assert
    expect(sent.filter((p) => p.expectedRole === MEMBER && p.actor !== undefined)).toHaveLength(4)
  })
})

describe('the race cases that start two different writes', () => {
  const START_ORDERS: [string, string[]][] = [
    ['m.concurrent.transfer-vs-removal', ['remove', 'transfer', 'transfer', 'remove']],
    ['m.concurrent.removal-vs-role-change', ['remove', 'changeRole', 'changeRole', 'remove']]
  ]

  it.each(START_ORDERS)('%s starts each write first once', async (name, expected) => {
    // Arrange
    const started: string[] = []
    const adapter = adapterWith((s) => ({
      memberships: {
        ...s.memberships,
        remove: async (p) => {
          started.push('remove')
          return s.memberships.remove(p)
        },
        transferOwnership: async (p) => {
          started.push('transfer')
          return s.memberships.transferOwnership(p)
        },
        changeRole: async (p) => {
          started.push('changeRole')
          return s.memberships.changeRole(p)
        }
      }
    }))
    const raceCase = workspacePortConformanceCases(adapter).find((c) => c.name === name)

    // Act
    await raceCase?.run()

    // Assert
    expect(started).toEqual(expected)
  })
})

describe('the fixture instants', () => {
  it('lie ahead of now and one apart per offset', () => {
    // Arrange
    const first = farFuture(0).getTime()

    // Act
    const gap = farFuture(1).getTime() - first

    // Assert
    expect([gap, first > Date.now()]).toEqual([1, true])
  })
})

describe('the paging helpers', () => {
  it('stops after fifty pages of a list that never ends', async () => {
    // Arrange
    const endless = async (): Promise<{ items: number[]; nextCursor: string }> => ({
      items: [1],
      nextCursor: 'more'
    })

    // Act
    const read = await readAllPages(endless, 1)

    // Assert
    expect(read.pages).toBe(50)
  })
})

describe('the arranging helpers', () => {
  it('fails an arrangement a port refuses, naming the answer', async () => {
    // Arrange
    const kit = makeCaseKit(
      adapterWith((s) => ({
        memberships: { ...s.memberships, create: async () => 'already_member' as const },
        workspaces: { ...s.workspaces, updateStatus: async () => 'status_conflict' as const }
      })),
      true
    )
    const { ref } = await kit.workspace()

    // Act
    const failures = await Promise.allSettled([
      kit.join(ref),
      kit.setStatus(ref, 'active', 'suspended')
    ])

    // Assert
    expect(failures.map((f) => (f.status === 'rejected' ? String(f.reason) : 'passed'))).toEqual([
      "Error: arranging a member: create answered 'already_member'",
      "Error: arranging a status: updateStatus answered 'status_conflict'"
    ])
  })

  it('reads every page of a workspace and only the active owners', async () => {
    // Arrange
    const kit = makeCaseKit(
      adapterWith((s) => ({
        memberships: {
          ...s.memberships,
          listForWorkspace: (p) => s.memberships.listForWorkspace({ ...p, limit: 1 })
        }
      })),
      true
    )
    const { ref, ownerId } = await kit.workspace()
    const member = await kit.join(ref)
    const suspended = await kit.joinSuspended(ref, OWNER)

    // Act
    const members = (await kit.members(ref)).map((m) => m.userId).sort()
    const owners = await kit.owners(ref)

    // Assert
    expect([members, owners]).toEqual([[ownerId, member, suspended].sort(), [ownerId]])
  })

  it('provides the last-active hook only when the adapter has both methods', () => {
    // Arrange
    const store = createInMemoryWorkspaceStore()
    const only = (name: 'getLastActiveWorkspaceId' | 'setLastActiveWorkspaceId'): boolean =>
      makeCaseKit(
        adapterWith(() => ({
          memberships: { ...store.memberships, [name]: undefined }
        })),
        true
      ).has('lastActiveWorkspace')

    // Act
    const verdicts = [only('getLastActiveWorkspaceId'), only('setLastActiveWorkspaceId')]

    // Assert
    expect(verdicts).toEqual([false, false])
  })

  it('provides the count hook only when the adapter has the method', () => {
    // Arrange
    const { countForWorkspace, ...rest } = createInMemoryWorkspaceStore().memberships
    void countForWorkspace
    const without = makeCaseKit(
      adapterWith(() => ({ memberships: rest })),
      true
    )
    const withIt = makeCaseKit(
      adapterWith(() => ({})),
      true
    )

    // Act
    const verdicts = [without.has('countForWorkspace'), withIt.has('countForWorkspace')]

    // Assert
    expect(verdicts).toEqual([false, true])
  })

  it('knows the last-active hook of a store that has both methods', () => {
    // Arrange
    const kit = makeCaseKit(
      adapterWith(() => ({})),
      true
    )

    // Act
    const has = kit.has('lastActiveWorkspace')

    // Assert
    expect([has, freshId().length]).toEqual([true, 36])
  })
})

describe('the fixed values', () => {
  it('names a skipped case after its class and the hook it needs', () => {
    // Arrange
    const skipped = new WorkspaceCaseSkipped('suspendMembership')

    // Act
    const shown = [skipped.name, skipped.message]

    // Assert
    expect(shown).toEqual(['WorkspaceCaseSkipped', 'needs `suspendMembership`'])
  })

  it('holds the cursors that were never issued and the answers a lost race gives', () => {
    // Arrange
    const empty = Buffer.from('{}').toString('base64url')

    // Act
    const values = [GARBAGE_CURSORS, STALE]

    // Assert
    expect(values).toEqual([
      ['not-a-cursor', empty],
      {
        demotion: ['actor_changed', 'last_owner', 'not_found'],
        lastOwner: ['last_owner'],
        transfer: ['target_not_member', 'actor_changed', 'last_owner', 'not_found'],
        missing: ['not_found']
      }
    ])
  })

  it('refuses a workspace that is not in the status, or not owned, as the case arranged it', async () => {
    // Arrange
    const kit = makeCaseKit(
      adapterWith((s) => ({
        workspaces: { ...s.workspaces, updateStatus: async () => 'ok' as const },
        memberships: { ...s.memberships, find: async () => null }
      })),
      true
    )
    const { ref } = await kit.workspace()

    // Act
    const failures = await Promise.allSettled([
      moveTo(kit, ref, 'suspended'),
      ownedIn(kit, freshId())
    ])

    // Assert
    expect(failures.map((f) => (f.status === 'rejected' ? String(f.reason) : 'passed'))).toEqual([
      'Error: the arranged workspace is in the status the case needs: expected "suspended", got "active"',
      `Error: the arranged workspace is owned by them: expected "${OWNER}", got null`
    ])
  })

  it('accepts either refusal the port allows for renaming a missing workspace', async () => {
    // Arrange
    const adapter = adapterWith((s) => ({
      workspaces: { ...s.workspaces, rename: async () => 'actor_changed' as const }
    }))
    const found = workspacePortConformanceCases(adapter, { requireAll: true }).find(
      (c) => c.name === 'ws.rename.missing-writes-nothing'
    )

    // Act
    const outcome = await found?.run().then(
      () => 'passed',
      (error: unknown) => String(error)
    )

    // Assert
    expect(outcome).toBe('passed')
  })

  it('arranges a suspended member only when the adapter has the hook', async () => {
    // Arrange
    const adapter = adapterWith(() => ({ hooks: {} }))

    // Act
    const report = await runWorkspacePortConformance(adapter)

    // Assert
    expect([report.failed, report.skipped > 0]).toEqual([0, true])
  })
})

describe('the rows created together', () => {
  const rows = ['b', 'a']
  const whole = (limit: number): { items: string[]; nextCursor: string | null } => ({
    items: rows.slice(0, limit),
    nextCursor: limit < rows.length ? 'more' : null
  })
  const run = (
    list: (c: string | undefined, l: number) => Promise<ReturnType<typeof whole>>
  ): Promise<void> => expectTiedRowsPage(list, (row) => row, ['a', 'b'])

  it('accepts a list that holds them, in any order, a page at a time', async () => {
    // Arrange
    const list = (c: string | undefined, l: number): Promise<ReturnType<typeof whole>> =>
      Promise.resolve(c === undefined ? whole(l) : { items: rows.slice(1), nextCursor: null })

    // Act
    const outcome = await run(list)

    // Assert
    expect(outcome).toBeUndefined()
  })

  it('names the whole list when a row is missing from it', async () => {
    // Arrange
    const list = (): Promise<ReturnType<typeof whole>> =>
      Promise.resolve({ items: ['a'], nextCursor: null })

    // Act
    const outcome = run(list)

    // Assert
    await expect(outcome).rejects.toThrow(
      'the list holds the rows created together: expected ["a","b"], got ["a"]'
    )
  })

  it('names the paging when a page at a time loses a row', async () => {
    // Arrange
    const list = (c: string | undefined, l: number): Promise<ReturnType<typeof whole>> =>
      Promise.resolve(l === 1 ? { items: ['a'], nextCursor: null } : whole(l))

    // Act
    const outcome = run(list)

    // Assert
    await expect(outcome).rejects.toThrow(
      'rows created together page without loss or repeat: expected ["a","b"], got ["a"]'
    )
  })
})

describe('the answers of two racing writes', () => {
  it('accepts one applied and one stale, in either order', () => {
    // Act
    const outcomes = [
      expectOneApplies(['ok', 'actor_changed'], STALE.demotion, 'x'),
      expectOneApplies(['not_found', 'ok'], STALE.demotion, 'x')
    ]

    // Assert
    expect(outcomes).toEqual([undefined, undefined])
  })

  it('names an answer the port does not allow, and what the case checks', () => {
    // Act
    const failing = (): void => expectOneApplies(['ok', 'boom'], STALE.demotion, 'the race')

    // Assert
    expect(failing).toThrow('the race: expected ["ok","stale"], got ["boom","ok"]')
  })

  it('refuses two writes that both applied', () => {
    // Act
    const failing = (): void => expectOneApplies(['ok', 'ok'], STALE.demotion, 'the race')

    // Assert
    expect(failing).toThrow('the race: expected ["ok","stale"], got ["ok","ok"]')
  })
})

describe('the cases that arrange more only when they can', () => {
  const noHooks = (name: string): Promise<string> => {
    const adapter = adapterWith(() => ({ hooks: {} }))
    const found = workspacePortConformanceCases(adapter).find((c) => c.name === name)
    return (found?.run() ?? Promise.reject(new Error('no such case'))).then(
      () => 'passed',
      (error: unknown) => String(error)
    )
  }

  it('runs the removal of every membership without the suspension hook', async () => {
    // Act
    const outcome = await noHooks('m.removeAll.every-status-and-workspace')

    // Assert
    expect(outcome).toBe('passed')
  })

  it('accepts a missing-workspace rename answered with not_found', async () => {
    // Arrange
    const adapter = adapterWith((s) => ({
      workspaces: { ...s.workspaces, rename: async () => 'not_found' as const }
    }))
    const found = workspacePortConformanceCases(adapter).find(
      (c) => c.name === 'ws.rename.missing-writes-nothing'
    )

    // Act
    const outcome = await found?.run().then(
      () => 'passed',
      (error: unknown) => String(error)
    )

    // Assert
    expect(outcome).toBe('passed')
  })

  it('names the name a refused rename is tried with', () => {
    // Assert
    expect(OTHER_NAME).toBe('Renamed')
  })
})
