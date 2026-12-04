/**
 * @fileoverview The failure message of every kit assertion, pinned: a port whose one answer is
 * altered makes the case fail with exactly the message the table holds.
 *
 * @layer Testing
 */

import { messageRows } from './__tests__/message-rows'
import { perturbed } from './__tests__/message-probes'
import { MEMBER, OWNER } from './__tests__/workspace-conformance.mutants'
import { createInMemoryWorkspaceStore } from './in-memory-workspace-store'
import { workspacePortConformanceCases } from './workspace-conformance'
import type { WorkspacePortAdapter } from './workspace-conformance.types'

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g
const INSTANT = /\d{4}-\d\d-\d\dT[\d:.]+Z/g

/** A message with the ids and instants a run draws replaced by tokens. */
const tokens = (message: string): string => message.replace(UUID, '<id>').replace(INSTANT, '<at>')

/** An adapter over a fresh in-memory store, with every hook. */
function freshAdapter(): WorkspacePortAdapter {
  const store = createInMemoryWorkspaceStore()
  return {
    workspaces: store.workspaces,
    memberships: store.memberships,
    ownerRole: OWNER,
    memberRole: MEMBER,
    hooks: { suspendMembership: store.suspendMembership, enforcesOwnerCap: true }
  }
}

describe('every kit assertion fails with its own message', () => {
  it.each(messageRows.map((row) => [`${row.name} @${row.at.call} ${row.at.kind}`, row] as const))(
    '%s',
    async (_label, row) => {
      // Arrange
      const adapter = perturbed(freshAdapter(), row.at)
      const found = workspacePortConformanceCases(adapter, { requireAll: true }).find(
        (c) => c.name === row.name
      )

      // Act
      const message = await found?.run().then(
        () => 'the case passed',
        (error: unknown) => (error instanceof Error ? tokens(error.message) : String(error))
      )

      // Assert
      expect(message).toBe(row.message)
    }
  )
})
