/**
 * @fileoverview The read rules of the tenant registry port: the three lookups and the shape of a row.
 *
 * @layer Testing
 */

import type { AuthTenant } from '../server/interfaces/tenant-registry.interface'
import { TENANT_STATUSES } from '../shared/constants/tenant-statuses'
import {
  allOf,
  expectThat,
  must,
  type TenantKit,
  type TenantKitCase
} from './tenant-registry-case-kit'
import { expectWhole, scribbleOn, snapshot } from './tenant-registry-state-helpers'

/** The cases that read a registry: lookups by id, label and domain, and what a lookup of nothing answers. */
export const readCases: readonly TenantKitCase[] = [
  {
    name: 'read.find-by-id.hit',
    run: async (kit: TenantKit): Promise<void> => {
      const row = await kit.store({ metadata: { plan: 'pro' } })
      const found = await kit.registry.findById(row.id)
      expectThat(found !== null, 'findById must return a stored tenant')
      expectThat(
        allOf(found.id === row.id, found.displayName === row.displayName),
        'findById must return the stored fields'
      )
      expectThat(found.metadata.plan === 'pro', 'findById must return the metadata')
    }
  },
  {
    name: 'read.find-by-id.miss',
    run: async (kit: TenantKit): Promise<void> => {
      expectThat(
        (await kit.registry.findById(kit.fresh().id)) === null,
        'findById must return null for an id nothing holds'
      )
    }
  },
  {
    name: 'read.find-by-id.exact',
    run: async (kit: TenantKit): Promise<void> => {
      const row = await kit.store({ id: `Mixed-${kit.fresh().id}` })
      const lowered = row.id.toLowerCase()
      expectThat(lowered !== row.id, 'the arrangement must differ from the stored id in case')
      expectThat(
        (await kit.registry.findById(lowered)) === null,
        'findById must compare the id exactly, not case-insensitively'
      )
    }
  },
  {
    name: 'read.find-by-host-label',
    run: async (kit: TenantKit): Promise<void> => {
      const row = await kit.store()
      const found = await kit.registry.findByHostLabel(String(row.hostLabel))
      expectThat(
        must(found).id === row.id,
        'findByHostLabel must return the tenant that owns the label'
      )
      expectThat(
        (await kit.registry.findByHostLabel(String(kit.fresh().hostLabel))) === null,
        'findByHostLabel must return null for a label nothing holds'
      )
    }
  },
  {
    name: 'read.find-by-domain',
    run: async (kit: TenantKit): Promise<void> => {
      const extra = `second.${String(kit.fresh().domains[0])}`
      const row = await kit.store({ domains: [...kit.fresh().domains, extra] })
      for (const domain of row.domains) {
        const found = await kit.registry.findByDomain(domain)
        expectThat(
          must(found).id === row.id,
          'findByDomain must find the tenant by each of its domains'
        )
      }
      expectThat(
        (await kit.registry.findByDomain(String(kit.fresh().domains[0]))) === null,
        'findByDomain must return null for a host nothing holds'
      )
    }
  },
  {
    name: 'read.find-by-domain.not-a-label',
    run: async (kit: TenantKit): Promise<void> => {
      const row = await kit.store()
      expectThat(
        (await kit.registry.findByDomain(String(row.hostLabel))) === null,
        'findByDomain must not answer for a host label'
      )
    }
  },
  {
    name: 'read.row-shape',
    run: async (kit: TenantKit): Promise<void> => {
      const row = await kit.store()
      const found = await kit.registry.findById(row.id)
      expectThat(found !== null, 'findById must return the stored tenant')
      expectThat(found.createdAt instanceof Date, 'createdAt must be a Date')
      expectThat(
        allOf(found.suspendedAt === null, found.deletionScheduledFor === null),
        'a new tenant has no suspension or deletion instant'
      )
      expectThat(Array.isArray(found.domains), 'domains must be an array')
      expectThat(TENANT_STATUSES.includes(found.status), 'status must be one of TENANT_STATUSES')
      expectThat(
        allOf(Number.isInteger(found.version), found.version >= 1),
        'version must be an integer from 1'
      )
    }
  },
  {
    name: 'read.every-status',
    run: async (kit: TenantKit): Promise<void> => {
      const instant = new Date(Date.UTC(2031, 2, 3))
      const arranged = [
        ['active', {}],
        ['suspended', { suspendedAt: instant }],
        [
          'pending_deletion',
          { suspendedAt: instant, deletionScheduledFor: new Date(Date.UTC(2032, 4, 5)) }
        ]
      ] as const
      for (const [status, extra] of arranged) {
        const stored = await kit.store({ status, ...extra })
        const wanted = { ...stored, status, ...extra }
        const lookups = [
          ['findById', await kit.registry.findById(stored.id)],
          ['findByHostLabel', await kit.registry.findByHostLabel(String(stored.hostLabel))],
          ['findByDomain', await kit.registry.findByDomain(String(stored.domains[0]))]
        ] as const
        for (const [lookup, found] of lookups)
          expectWhole(found, wanted, `${lookup} of a ${status} tenant`)
      }
    }
  },
  {
    name: 'read.row-is-a-copy',
    run: async (kit: TenantKit): Promise<void> => {
      const row = await kit.store({ metadata: { a: '1' } })
      const first = await kit.registry.findById(row.id)
      expectThat(first !== null, 'findById must return the stored tenant')
      ;(first.metadata as Record<string, string>).a = kit.fresh().id
      const second = await kit.registry.findById(row.id)
      expectThat(
        must(second).metadata.a === '1',
        'changing a returned row must not change the stored one'
      )
    }
  },
  {
    name: 'read.lookups-are-copies',
    run: async (kit: TenantKit): Promise<void> => {
      const stored = await kit.store({
        status: 'pending_deletion',
        suspendedAt: new Date(Date.UTC(2031, 2, 3)),
        deletionScheduledFor: new Date(Date.UTC(2032, 4, 5))
      })
      const kept = snapshot(stored)
      const lookups = [
        async (): Promise<AuthTenant | null> => await kit.registry.findById(stored.id),
        async (): Promise<AuthTenant | null> =>
          await kit.registry.findByHostLabel(String(stored.hostLabel)),
        async (): Promise<AuthTenant | null> =>
          await kit.registry.findByDomain(String(stored.domains[0]))
      ]
      // Twice: a registry that answers a copy on the first read of a key and the object it holds on the next
      // is only caught by the second pass.
      for (let pass = 0; pass < 2; pass += 1)
        for (const lookup of lookups) scribbleOn(must(await lookup()))
      for (const lookup of lookups)
        expectWhole(
          await lookup(),
          kept,
          'a lookup after a caller changed the rows lookups returned'
        )
    }
  }
]
