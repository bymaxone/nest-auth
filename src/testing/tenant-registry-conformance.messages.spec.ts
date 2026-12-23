/**
 * @fileoverview The failure message of every tenant registry kit assertion, pinned: a registry whose one
 * answer is altered makes the case fail with exactly the message the table holds.
 *
 * @layer Testing
 */

import { tenantMessageRows } from './__tests__/tenant-message-rows'
import { perturbedTenants } from './__tests__/tenant-probes'
import { createInMemoryTenantRegistry } from './in-memory-tenant-registry'
import { tenantRegistryPortConformanceCases } from './tenant-registry-conformance'

const TOKEN =
  /conformance-[0-9a-f]{12}|\b[a-z][0-9a-f]{12}\b|[0-9a-f]{12}|\d{4}-\d\d-\d\dT[\d:.]+Z/g

/** A message with the ids, labels and instants a run draws replaced by a token. */
const tokens = (message: string): string => message.replace(TOKEN, '<t>')

describe('every tenant kit assertion fails with its own message', () => {
  it('pins no empty message', () => {
    expect(tenantMessageRows.filter((row) => row.message.trim() === '')).toEqual([])
  })

  it.each(
    tenantMessageRows.map((row) => [`${row.name} @${row.at.call} ${row.at.kind}`, row] as const)
  )('%s', async (_label, row) => {
    // Arrange
    const adapter = perturbedTenants(createInMemoryTenantRegistry().adapter, row.at)
    const found = tenantRegistryPortConformanceCases(adapter, { requireAll: true }).find(
      (c) => c.name === row.name
    )

    // Act
    let message = 'the case passed'
    try {
      await found?.run()
    } catch (error) {
      message = error instanceof Error ? tokens(error.message) : String(error)
    }

    // Assert
    expect(message).toBe(row.message)
  })
})
