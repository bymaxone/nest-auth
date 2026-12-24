/**
 * @fileoverview The largest values the tenant registry port allows: a registry must hold each of them
 * whole, on create and on update, and a search as long as a label must still find them.
 *
 * @layer Testing
 */

import type { NewAuthTenant } from '../server/interfaces/tenant-registry.interface'
import {
  allOf,
  expectThat,
  must,
  type TenantKit,
  type TenantKitCase
} from './tenant-registry-case-kit'
import { expectSameRow, freshDomain } from './tenant-registry-write-helpers'

/** A text of exactly `length` characters that starts with `start`. */
const padded = (start: string, length: number, fill: string): string =>
  start + fill.repeat(length - start.length)

/** 20 metadata keys of 64 characters, each with a value of 512. */
const largestMetadata = (): Record<string, string> =>
  Object.fromEntries(
    Array.from({ length: 20 }, (_, n) => [
      padded(`key${String(n).padStart(2, '0')}`, 64, 'k'),
      'v'.repeat(512)
    ])
  )

/** The largest legal id, label, domain list, name and metadata, for a tenant no other case uses. */
function largest(kit: TenantKit): NewAuthTenant {
  const base = kit.fresh()
  return kit.fresh({
    id: padded(base.id, 128, 'i'),
    hostLabel: padded(String(base.hostLabel), 63, 'a'),
    domains: Array.from({ length: 10 }, () => freshDomain(kit)),
    displayName: padded(`D${base.id.slice(-12)}`, 128, 'n'),
    metadata: largestMetadata()
  })
}

/** The cases that hold the largest legal values. */
export const limitCases: readonly TenantKitCase[] = [
  {
    name: 'limits.hold-largest-values',
    run: async (kit: TenantKit): Promise<void> => {
      const input = largest(kit)
      const row = await kit.store(input)
      expectSameRow(row, input, 'the row stored with the largest legal values')
      expectSameRow(await kit.registry.findById(input.id), input, 'the stored largest row')
      expectThat(
        must(await kit.registry.findByHostLabel(String(input.hostLabel))).id === input.id,
        'a label of 63 characters must find its tenant'
      )
      for (const domain of input.domains) {
        expectThat(
          must(await kit.registry.findByDomain(domain)).id === input.id,
          'each of the 10 domains must find its tenant'
        )
      }
    }
  },
  {
    name: 'limits.update-to-largest-values',
    run: async (kit: TenantKit): Promise<void> => {
      const target = largest(kit)
      const row = await kit.store()
      const patch = {
        displayName: target.displayName,
        hostLabel: target.hostLabel,
        domains: target.domains,
        metadata: target.metadata
      }
      const next = await kit.change(row, patch)
      const wanted = { ...row, ...patch }
      expectSameRow(next, wanted, 'the row an update returns with the largest legal values')
      expectSameRow(
        await kit.registry.findById(row.id),
        wanted,
        'the row an update stores with the largest legal values'
      )
    }
  },
  {
    name: 'limits.search-longest',
    run: async (kit: TenantKit): Promise<void> => {
      const input = largest(kit)
      const row = await kit.store(input)
      const near = await kit.store({
        displayName: `${input.displayName.slice(0, 62)}z${input.displayName.slice(63)}`
      })
      const byName = await kit.collect(input.displayName.slice(0, 63))
      expectThat(
        allOf(byName.length === 1, byName[0]?.id === row.id, near.id !== row.id),
        'a search of 63 characters must match by all 63, not by a shorter prefix'
      )
      const byLabel = await kit.collect(String(input.hostLabel))
      expectThat(
        allOf(byLabel.length === 1, byLabel[0]?.id === row.id),
        'a search as long as a label of 63 characters must find it'
      )
    }
  }
]
