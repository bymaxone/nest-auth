/**
 * @fileoverview Pins what the helper cases of the tenant registry kit ask a registry: the near-miss
 * lookups send exactly the texts one edit away from a stored value, the newest rows lie beyond every
 * database row, and a registry without a list still runs every state case.
 *
 * @layer Testing
 */

import { createInMemoryTenantRegistry } from './in-memory-tenant-registry'
import { runTenantRegistryPortConformance } from './tenant-registry-conformance'
import type {
  AuthTenant,
  ITenantRegistry,
  NewAuthTenant
} from '../server/interfaces/tenant-registry.interface'
import { makeTenantKit } from './tenant-registry-case-kit'
import { nearMissCases } from './tenant-registry-near-miss-cases'
import { scribbleOn, storeNewest } from './tenant-registry-state-helpers'

/** What a registry was asked for, by lookup. */
interface Asked {
  findById: string[]
  findByDomain: string[]
  findByHostLabel: string[]
}

/** The lookups a near-miss case sends, read from a registry that records them. */
async function askedBy(name: string): Promise<{ asked: Asked; stored: Record<string, string> }> {
  const base = createInMemoryTenantRegistry().registry
  const asked: Asked = { findById: [], findByDomain: [], findByHostLabel: [] }
  const registry: ITenantRegistry = {
    ...base,
    findById: async (id) => (asked.findById.push(id), await base.findById(id)),
    findByDomain: async (domain) => (
      asked.findByDomain.push(domain),
      await base.findByDomain(domain)
    ),
    findByHostLabel: async (label) => (
      asked.findByHostLabel.push(label),
      await base.findByHostLabel(label)
    )
  }
  let stored: Record<string, string> = {}
  const kit = makeTenantKit({ registry }, true)
  const row = nearMissCases.find((c) => c.name === name)
  if (row === undefined) throw new Error(name)
  const rows = await (async () => {
    await row.run({
      ...kit,
      store: async (over) => {
        const made = await kit.store(over)
        stored = { id: made.id, domain: String(made.domains[0]), label: String(made.hostLabel) }
        return made
      }
    })
    return stored
  })()
  return { asked, stored: rows }
}

/** The texts one edit away from a stored value that every lookup is asked for. */
const patterns = (text: string): string[] => [
  `${text.slice(0, -1)}_`,
  `${text.slice(0, 4)}%`,
  '%',
  '_'
]

describe('the near-miss cases', () => {
  it('ask for the id with one character added or a space around it, and for the patterns', async () => {
    const { asked, stored } = await askedBy('read.near-miss.id')
    const id = String(stored.id)
    expect(asked.findById).toEqual([`${id} `, ` ${id}`, `${id}x`, ...patterns(id)])
    expect(id).toHaveLength(128)
  })

  it('ask for the neighbours of the domain, and for the patterns', async () => {
    const { asked, stored } = await askedBy('read.near-miss.domain')
    const domain = String(stored.domain)
    expect(asked.findByDomain).toEqual([
      `x.${domain}`,
      domain.slice(domain.indexOf('.') + 1),
      `${domain}.x`,
      `www.${domain}`,
      `${String(stored.label)}.unrelated.test`,
      ...patterns(domain)
    ])
  })

  it('ask for the prefix and the extension of the label, and for the patterns', async () => {
    const { asked, stored } = await askedBy('read.near-miss.label')
    const label = String(stored.label)
    expect(asked.findByHostLabel).toEqual([
      label.slice(0, -1),
      `${label}x`,
      `${label}.unrelated.test`,
      ...patterns(label)
    ])
  })
})

describe('the newest rows', () => {
  it('lie beyond the year 2100 and grow with every call', async () => {
    const kit = makeTenantKit({ registry: createInMemoryTenantRegistry().registry }, true)
    const first = await storeNewest(kit, 2)
    const second = await storeNewest(kit, 1)
    const instants = [...first, ...second].map((row) => row.createdAt.getTime())
    expect(instants.every((at) => at > Date.UTC(2100, 0, 1))).toBe(true)
    expect(instants.every((at) => at - Date.UTC(2100, 0, 1) < Date.now())).toBe(true)
    expect(instants).toEqual([...instants].sort((a, b) => a - b))
    expect(new Set(instants).size).toBe(3)
  })
})

describe('a registry without a list', () => {
  it('runs every state case and every read case instead of skipping them', async () => {
    const { list: _list, countByStatus: _count, ...bare } = createInMemoryTenantRegistry().registry
    const report = await runTenantRegistryPortConformance({ registry: bare })
    const states = report.results.filter((r) => r.name.startsWith('state.'))
    expect(states.length).toBeGreaterThan(0)
    expect(states.filter((r) => r.status !== 'passed')).toEqual([])
  })
})

describe('scribbleOn', () => {
  const held = (status: AuthTenant['status']): AuthTenant => ({
    id: 'a',
    status,
    displayName: 'Ab',
    hostLabel: 'h',
    version: 3,
    domains: ['d.example'],
    metadata: {},
    createdAt: new Date(5),
    suspendedAt: null,
    deletionScheduledFor: null
  })

  it('changes the status, the names and the version of an active row', () => {
    const row = held('active')
    scribbleOn(row)
    expect(row).toMatchObject({
      status: 'suspended',
      displayName: 'AbAb',
      hostLabel: 'hh',
      version: 1003
    })
    expect(row.domains).toEqual(['d.example', 'a'])
    expect(row.metadata).toEqual({ a: 'a' })
    expect(row.createdAt.getTime()).toBe(0)
  })

  it('changes the status of a suspended row to active, and a missing host label to text', () => {
    const row = { ...held('suspended'), hostLabel: null }
    scribbleOn(row)
    expect(row).toMatchObject({ status: 'active', hostLabel: 'nullnull' })
  })
})

describe('an adapter written as a class', () => {
  it('has its seed called on the adapter, so a seed that reads its own state works', async () => {
    class SeedingAdapter {
      private readonly held = createInMemoryTenantRegistry().registry
      readonly registry: ITenantRegistry = (({ create: _create, ...rest }) => rest)(this.held)
      async seed(row: NewAuthTenant): Promise<AuthTenant> {
        return await (this.held.create as NonNullable<ITenantRegistry['create']>)(row)
      }
    }
    const report = await runTenantRegistryPortConformance(new SeedingAdapter())
    expect(report.results.filter((r) => r.status === 'failed')).toEqual([])
    expect(
      report.results.filter((r) => r.name.startsWith('read.') && r.status === 'passed').length
    ).toBeGreaterThan(0)
  })
})
