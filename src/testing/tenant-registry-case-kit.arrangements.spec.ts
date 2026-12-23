import { createInMemoryTenantRegistry } from './in-memory-tenant-registry'
import { makeTenantKit, type TenantKit } from './tenant-registry-case-kit'
import type { TenantRegistryPortAdapter } from './tenant-registry-conformance.types'

describe('tenant registry case kit arrangements', () => {
  it('draws ids, labels, domains and names from twelve hexadecimal characters', () => {
    const { registry } = createInMemoryTenantRegistry()
    const row = makeTenantKit({ registry }, false).fresh()
    const token = /^conformance-([0-9a-f]{12})$/.exec(row.id)?.[1]
    expect(token).toBeDefined()
    expect(row).toMatchObject({
      hostLabel: `c${token}`,
      domains: [`${token}.conformance.test`],
      displayName: `Conformance ${token}`
    })
  })

  it('draws a different tenant every time, created a second apart', () => {
    const { registry } = createInMemoryTenantRegistry()
    const fresh = makeTenantKit({ registry }, false).fresh
    const [one, two] = [fresh(), fresh()]
    expect(one.id).not.toBe(two.id)
    expect(two.createdAt.getTime() - one.createdAt.getTime()).toBe(1000)
  })

  it('stops following a cursor after exactly two hundred pages', async () => {
    const memory = createInMemoryTenantRegistry()
    let calls = 0
    const endless: TenantRegistryPortAdapter = {
      registry: {
        ...memory.registry,
        list: async () => {
          calls += 1
          return await Promise.resolve({ items: [], nextCursor: 'again' })
        }
      }
    }
    await expect(makeTenantKit(endless, false).collect('x')).rejects.toThrow(
      'the cursor did not end within 200 pages'
    )
    expect(calls).toBe(200)
  })

  it.each([
    ['create', (kit: TenantKit): unknown => kit.creator()],
    ['update', (kit: TenantKit): unknown => kit.updater()],
    ['list', (kit: TenantKit): unknown => kit.lister()],
    ['countByStatus', (kit: TenantKit): unknown => kit.counter()]
  ])('names the missing optional `%s` in the skip and in the requireAll failure', (method, ask) => {
    const { findById, findByHostLabel, findByDomain } = createInMemoryTenantRegistry().registry
    const registry = { findById, findByHostLabel, findByDomain }
    expect(() => ask(makeTenantKit({ registry }, false))).toThrow(
      `needs the optional \`${method}\``
    )
    expect(() => ask(makeTenantKit({ registry }, true))).toThrow(
      `the adapter has no \`${method}\`, and requireAll is set`
    )
  })
})
