import { tenantConflict } from '../shared/utils/tenant-conflict'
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

  it('fails a store that treats the values a tenant already owns as a conflict', async () => {
    const { adapter, registry } = createInMemoryTenantRegistry()
    const broken: TenantRegistryPortAdapter = {
      ...adapter,
      registry: {
        ...registry,
        update: async (id, version, patch) => {
          const current = await registry.findById(id)
          if (patch.domains !== undefined && current !== null) {
            const kept = patch.domains.some((domain) => current.domains.includes(domain))
            if (kept) throw tenantConflict('domain')
          }
          return await registry.update(id, version, patch)
        }
      }
    }
    const report = await runTenantRegistryPortConformance(broken)
    const row = report.results.find((r) => r.name === 'write.update.keeps-own-values')
    expect(row?.status).toBe('failed')
  })

  it('fails a store that answers a malformed cursor with an empty page', async () => {
    const { adapter, registry } = createInMemoryTenantRegistry()
    const broken: TenantRegistryPortAdapter = {
      ...adapter,
      registry: {
        ...registry,
        list: async (params) =>
          params.cursor === '!not-a-cursor!'
            ? { items: [], nextCursor: null }
            : await registry.list(params)
      }
    }
    const report = await runTenantRegistryPortConformance(broken)
    const row = report.results.find((r) => r.name === 'list.malformed-cursor')
    expect(row?.status).toBe('failed')
  })
})
