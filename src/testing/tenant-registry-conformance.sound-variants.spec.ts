/**
 * @fileoverview Registries that differ from the in-memory reference only where the port leaves the
 * choice open: each must pass every case of the kit.
 *
 * @layer Testing
 */

import type { AuthTenant, ITenantRegistry } from '../server/interfaces/tenant-registry.interface'
import { createInMemoryTenantRegistry } from './in-memory-tenant-registry'
import { runTenantRegistryPortConformance } from './tenant-registry-conformance'

/** The row with its metadata keys and its domains in the opposite order. */
const reversed = (row: AuthTenant): AuthTenant => ({
  ...row,
  domains: [...row.domains].reverse(),
  metadata: Object.fromEntries(Object.entries(row.metadata).reverse())
})

/** A correct registry whose rows carry their metadata keys and domains in the reverse of the order given. */
function reversingMetadata(): ITenantRegistry {
  const base = createInMemoryTenantRegistry().registry
  const back = async (found: Promise<AuthTenant | null>): Promise<AuthTenant | null> => {
    const row = await found
    return row === null ? null : reversed(row)
  }
  return {
    ...base,
    create: async (input) => reversed(await base.create(input)),
    update: async (id, version, patch) => {
      const answer = await base.update(id, version, patch)
      return typeof answer === 'string' ? answer : reversed(answer)
    },
    findById: async (id) => await back(base.findById(id)),
    findByHostLabel: async (label) => await back(base.findByHostLabel(label)),
    findByDomain: async (domain) => await back(base.findByDomain(domain)),
    list: async (params) => {
      const page = await base.list(params)
      return { ...page, items: page.items.map(reversed) }
    }
  }
}

/** A correct registry that yields to other calls before each one runs; the write itself stays atomic. */
function yielding(): ITenantRegistry {
  const base = createInMemoryTenantRegistry().registry
  const later = async (): Promise<void> => {
    await new Promise<void>((resolve) => setImmediate(resolve))
  }
  return {
    ...base,
    findById: async (id) => (await later(), await base.findById(id)),
    findByHostLabel: async (label) => (await later(), await base.findByHostLabel(label)),
    findByDomain: async (domain) => (await later(), await base.findByDomain(domain)),
    create: async (input) => (await later(), await base.create(input)),
    update: async (id, version, patch) => (await later(), await base.update(id, version, patch)),
    list: async (params) => (await later(), await base.list(params))
  }
}

describe('a correct registry that the port allows to differ from the reference', () => {
  it('passes every case when it returns metadata keys and domains in another order', async () => {
    const report = await runTenantRegistryPortConformance(
      { registry: reversingMetadata() },
      { requireAll: true }
    )

    expect(report.results.filter((r) => r.status === 'failed')).toEqual([])
    expect(report.results.every((r) => r.status === 'passed')).toBe(true)
  })

  it('passes every case when each call yields before its atomic write', async () => {
    const report = await runTenantRegistryPortConformance(
      { registry: yielding() },
      { requireAll: true }
    )

    expect(report.results.filter((r) => r.status === 'failed')).toEqual([])
    expect(report.results.every((r) => r.status === 'passed')).toBe(true)
  })
})
