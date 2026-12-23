import { tenantConflict } from '../shared/utils/tenant-conflict'
import { createInMemoryTenantRegistry } from './in-memory-tenant-registry'
import {
  allOf,
  expectThat,
  makeTenantKit,
  must,
  TenantRegistryCaseSkipped,
  timeOf
} from './tenant-registry-case-kit'
import { runTenantRegistryPortConformance } from './tenant-registry-conformance'
import type { TenantRegistryPortAdapter } from './tenant-registry-conformance.types'

describe('tenant registry case kit helpers', () => {
  it('expectThat throws its message only when the condition fails', () => {
    expect(() => expectThat(true, 'fine')).not.toThrow()
    expect(() => expectThat(false, 'broken rule')).toThrow('broken rule')
  })

  it('allOf is true only when every condition holds', () => {
    expect(allOf(true, true)).toBe(true)
    expect(allOf(true, false)).toBe(false)
  })

  it('must returns a value and fails on null', () => {
    expect(must('row')).toBe('row')
    expect(() => must(null)).toThrow('lookup returned null')
  })

  it('timeOf maps a date to its epoch milliseconds and null to null', () => {
    expect(timeOf(new Date(5))).toBe(5)
    expect(timeOf(null)).toBeNull()
  })

  it('names the skip after the missing method', () => {
    const skip = new TenantRegistryCaseSkipped('list')
    expect(skip.name).toBe('TenantRegistryCaseSkipped')
    expect(skip.message).toContain('`list`')
  })
})

describe('tenant registry kit over a broken adapter', () => {
  const memory = createInMemoryTenantRegistry()
  const kitOf = (
    adapter: TenantRegistryPortAdapter,
    requireAll = false
  ): ReturnType<typeof makeTenantKit> => makeTenantKit(adapter, requireAll)

  it('rejection fails when the call resolves', async () => {
    await expect(kitOf(memory.adapter).rejection(Promise.resolve(1))).rejects.toThrow(
      'rejection was required'
    )
  })

  it('conflictOf fails on an error that is not a tenant conflict', async () => {
    await expect(
      kitOf(memory.adapter).conflictOf(Promise.reject(new Error('boom')))
    ).rejects.toThrow('tenantConflict(field)')
    await expect(
      kitOf(memory.adapter).conflictOf(Promise.reject(tenantConflict('domain')))
    ).resolves.toBe('domain')
  })

  it('change fails when update answers with a failure string', async () => {
    const row = await kitOf(memory.adapter).store()
    const stale = { ...row, version: row.version + 5 }
    await expect(kitOf(memory.adapter).change(stale, { displayName: 'x' })).rejects.toThrow(
      "answered 'stale'"
    )
  })

  it('collect fails when the cursor never ends', async () => {
    const endless: TenantRegistryPortAdapter = {
      registry: {
        ...memory.registry,
        list: async () => await Promise.resolve({ items: [], nextCursor: 'again' })
      }
    }
    await expect(kitOf(endless).collect('x')).rejects.toThrow('did not end')
  })

  it('collect hands the status filter and cursor to the registry', async () => {
    const seen: unknown[] = []
    const paged: TenantRegistryPortAdapter = {
      registry: {
        ...memory.registry,
        list: async (params) => {
          seen.push(params)
          return await Promise.resolve({ items: [], nextCursor: seen.length === 1 ? 'next' : null })
        }
      }
    }
    await kitOf(paged).collect('q', 'suspended')
    expect(seen).toEqual([
      { limit: 100, search: 'q', status: 'suspended' },
      { limit: 100, search: 'q', status: 'suspended', cursor: 'next' }
    ])
  })

  it('a missing optional method skips, or fails under requireAll', () => {
    const { findById, findByHostLabel, findByDomain } = memory.registry
    const bare: TenantRegistryPortAdapter = {
      registry: { findById, findByHostLabel, findByDomain }
    }
    expect(() => kitOf(bare).lister()).toThrow(TenantRegistryCaseSkipped)
    expect(() => kitOf(bare, true).lister()).toThrow('requireAll')
  })

  it('reports a non-Error throw as a failure', async () => {
    const throwing: TenantRegistryPortAdapter = {
      ...memory.adapter,
      reset: async () =>
        await new Promise<void>((_resolve, reject) => {
          reject('plain string')
        })
    }
    const report = await runTenantRegistryPortConformance(throwing)
    expect(report.failed).toBe(report.results.length)
    expect(report.results[0]?.error).toBe('plain string')
  })
})

describe('in-memory tenant registry cursors', () => {
  it.each([
    'not-a-cursor',
    Buffer.from('[1]').toString('base64url'),
    Buffer.from('["a",1]').toString('base64url')
  ])('restarts from the first page for the malformed cursor %s', async (cursor) => {
    const { registry } = createInMemoryTenantRegistry()
    const kit = makeTenantKit({ registry }, false)
    const row = await registry.create(kit.fresh())
    const page = await registry.list({ limit: 5, cursor })
    expect(page.items.map((r) => r.id)).toEqual([row.id])
  })
})

describe('in-memory tenant registry list without a search', () => {
  it('returns every tenant, newest first', async () => {
    const { registry } = createInMemoryTenantRegistry()
    const kit = makeTenantKit({ registry }, false)
    const older = await registry.create(kit.fresh())
    const newer = await registry.create(kit.fresh())
    const page = await registry.list({ limit: 10 })
    expect(page.items.map((r) => r.id)).toEqual([newer.id, older.id])
  })
})

describe('in-memory tenant registry ties', () => {
  it.each([
    ['a', 'b'],
    ['b', 'a']
  ])(
    'orders rows created at one instant by id, largest first (insert %s then %s)',
    async (first, second) => {
      const { registry } = createInMemoryTenantRegistry()
      const kit = makeTenantKit({ registry }, false)
      const at = new Date(0)
      await registry.create(kit.fresh({ id: first, createdAt: at }))
      await registry.create(kit.fresh({ id: second, createdAt: at }))
      const page = await registry.list({ limit: 10 })
      expect(page.items.map((r) => r.id)).toEqual(['b', 'a'])
    }
  )
})
