/**
 * @fileoverview Every kit case, run against a store broken for the rule it checks: each must fail.
 *
 * @layer Testing
 */

import {
  allMutants,
  MEMBER,
  OWNER,
  variantMutants
} from './__tests__/workspace-conformance.mutants'
import { createInMemoryWorkspaceStore } from './in-memory-workspace-store'
import {
  workspaceConformanceCaseNames,
  workspacePortConformanceCases
} from './workspace-conformance'
import type { WorkspacePortAdapter } from './workspace-conformance.types'

/** An adapter over a fresh in-memory store, broken by the mutant of `name` when one is given. */
function adapterFor(name?: string): WorkspacePortAdapter {
  const store = createInMemoryWorkspaceStore()
  const ports = { ws: store.workspaces, ms: store.memberships }
  const mutant = name === undefined ? undefined : (allMutants[name] ?? variantMutants[name])
  const patch = mutant?.(ports) ?? {}
  return {
    workspaces: { ...store.workspaces, ...patch.ws },
    memberships: { ...store.memberships, ...patch.ms },
    ownerRole: OWNER,
    memberRole: MEMBER,
    hooks: { suspendMembership: store.suspendMembership, enforcesOwnerCap: true }
  }
}

/** Runs the one case called `name` against the adapter and answers whether it rejected. */
async function rejects(adapter: WorkspacePortAdapter, name: string): Promise<boolean> {
  const found = workspacePortConformanceCases(adapter, { requireAll: true }).find(
    (c) => c.name === name
  )
  if (found === undefined) throw new Error(`no case called ${name}`)
  return found.run().then(
    () => false,
    (error: unknown) => {
      if (error instanceof TypeError || error instanceof RangeError) throw error
      return true
    }
  )
}

describe('every kit case fails against a store broken for its rule', () => {
  it('has a broken store for every case, and only for cases that exist', () => {
    // Arrange
    const names = [...workspaceConformanceCaseNames].sort()

    // Act
    const mutants = Object.keys(allMutants).sort()

    // Assert
    expect(mutants).toEqual(names)
  })

  it.each(workspaceConformanceCaseNames.map((name) => [name]))(
    '%s passes a correct store',
    async (name) => {
      // Arrange
      const adapter = adapterFor()

      // Act
      const failed = await rejects(adapter, name)

      // Assert
      expect(failed).toBe(false)
    }
  )

  it.each(workspaceConformanceCaseNames.map((name) => [name]))(
    '%s fails its broken store',
    async (name) => {
      // Arrange
      const adapter = adapterFor(name)

      // Act
      const failed = await rejects(adapter, name)

      // Assert
      expect(failed).toBe(true)
    }
  )

  it.each(Object.keys(variantMutants).map((name) => [name]))(
    '%s fails its broken store',
    async (name) => {
      // Arrange
      const adapter = adapterFor(name)

      // Act
      const failed = await rejects(adapter, name.split('#')[0] ?? name)

      // Assert
      expect(failed).toBe(true)
    }
  )
})
