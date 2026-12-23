import { createInMemoryTenantRegistry } from './in-memory-tenant-registry'
import {
  runTenantRegistryPortConformance,
  tenantRegistryConformanceCaseNames,
  tenantRegistryPortConformanceCases
} from './tenant-registry-conformance'
import type { TenantRegistryPortAdapter } from './tenant-registry-conformance.types'

describe('tenant registry conformance kit', () => {
  it('passes every case on the in-memory registry with requireAll', async () => {
    const { adapter } = createInMemoryTenantRegistry()
    const report = await runTenantRegistryPortConformance(adapter, { requireAll: true })
    expect(report.results.filter((r) => r.status !== 'passed')).toEqual([])
    expect(report.passed).toBe(tenantRegistryConformanceCaseNames.length)
  })

  it('exposes the cases for a caller runner', async () => {
    const { adapter } = createInMemoryTenantRegistry()
    const cases = tenantRegistryPortConformanceCases(adapter)
    expect(cases.map((c) => c.name)).toEqual([...tenantRegistryConformanceCaseNames])
    await expect(cases[0]?.run()).resolves.toBeUndefined()
  })

  it('skips the cases that need an optional method, and fails them under requireAll', async () => {
    const { registry } = createInMemoryTenantRegistry()
    const readOnly: TenantRegistryPortAdapter = {
      registry: {
        findById: registry.findById,
        findByHostLabel: registry.findByHostLabel,
        findByDomain: registry.findByDomain
      },
      seed: async (row) => await registry.create({ ...row })
    }
    const lax = await runTenantRegistryPortConformance(readOnly)
    expect(lax.failed).toBe(0)
    expect(lax.skipped).toBeGreaterThan(0)
    const strict = await runTenantRegistryPortConformance(readOnly, { requireAll: true })
    expect(strict.skipped).toBe(0)
    expect(strict.failed).toBe(lax.skipped)
  })

  it('reports a broken rule as a failure naming it', async () => {
    const { adapter, registry } = createInMemoryTenantRegistry()
    const broken: TenantRegistryPortAdapter = {
      ...adapter,
      registry: { ...registry, findById: async () => await Promise.resolve(null) }
    }
    const report = await runTenantRegistryPortConformance(broken)
    expect(report.failed).toBeGreaterThan(0)
    expect(report.results.find((r) => r.name === 'read.find-by-id.hit')?.error).toContain(
      'findById'
    )
  })
})
