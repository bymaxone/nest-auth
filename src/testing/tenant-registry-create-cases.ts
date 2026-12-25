/**
 * @fileoverview The `create` rules of the tenant registry port: the stored row, the unique values, the
 * rejection of a conflict and the races between creators.
 *
 * @layer Testing
 */

import {
  allOf,
  expectThat,
  must,
  type TenantKit,
  type TenantKitCase
} from './tenant-registry-case-kit'
import { upperCaseStored } from './tenant-registry-state-helpers'
import {
  expectLoserLeftNothing,
  expectOneWinner,
  expectSameRow,
  freshDomain,
  mapOf,
  settle,
  shouted,
  tag
} from './tenant-registry-write-helpers'

/** The cases that create a tenant: the stored row, the unique values, the rejection of a conflict and the races between creators. */
export const createCases: readonly TenantKitCase[] = [
  {
    name: 'write.create.stores',
    run: async (kit: TenantKit): Promise<void> => {
      const input = kit.fresh({ metadata: mapOf(tag(kit), tag(kit)) })
      const row = await kit.creator()(input)
      expectThat(row.version === 1, 'create must store version 1')
      expectSameRow(row, input, 'the row create returns')
      expectSameRow(await kit.registry.findById(input.id), input, 'the row create stores')
      const byDomain = await kit.registry.findByDomain(String(input.domains[0]))
      expectThat(must(byDomain).id === input.id, 'a stored tenant must be found by its domain')
      const byLabel = await kit.registry.findByHostLabel(String(input.hostLabel))
      expectThat(must(byLabel).id === input.id, 'a stored tenant must be found by its label')
    }
  },
  {
    name: 'write.create.stores-status',
    run: async (kit: TenantKit): Promise<void> => {
      const since = new Date(Date.UTC(2031, 2, 3))
      const due = new Date(Date.UTC(2032, 4, 5))
      const inputs = [
        kit.fresh({ status: 'suspended', suspendedAt: since }),
        kit.fresh({ status: 'pending_deletion', suspendedAt: since, deletionScheduledFor: due })
      ]
      for (const input of inputs) {
        const row = await kit.creator()(input)
        expectSameRow(row, input, `the row create returns for a ${input.status} tenant`)
        const found = await kit.registry.findById(input.id)
        expectSameRow(found, input, `the row create stores for a ${input.status} tenant`)
      }
    }
  },
  {
    name: 'write.create.conflict.id',
    run: async (kit: TenantKit): Promise<void> => {
      const first = await kit.creator()(kit.fresh())
      const field = await kit.conflictOf(kit.creator()(kit.fresh({ id: first.id })))
      expectThat(field === 'id', 'a taken id must conflict on `id`')
    }
  },
  {
    name: 'write.create.conflict.host-label',
    run: async (kit: TenantKit): Promise<void> => {
      const first = await kit.creator()(kit.fresh())
      const field = await kit.conflictOf(kit.creator()(kit.fresh({ hostLabel: first.hostLabel })))
      expectThat(field === 'hostLabel', 'a taken label must conflict on `hostLabel`')
    }
  },
  {
    name: 'write.create.conflict.domain',
    run: async (kit: TenantKit): Promise<void> => {
      const first = await kit.creator()(
        kit.fresh({ domains: [freshDomain(kit), freshDomain(kit)] })
      )
      const taken = String(first.domains[1])
      const field = await kit.conflictOf(
        kit.creator()(kit.fresh({ domains: [freshDomain(kit), taken] }))
      )
      expectThat(field === 'domain', 'a taken domain, in any position, must conflict on `domain`')
    }
  },
  {
    name: 'write.create.conflict.domain-case',
    run: async (kit: TenantKit): Promise<void> => {
      const offered = kit.fresh()
      const create = kit.creator()
      const stored = await upperCaseStored(kit, (d) => create({ ...offered, domains: [d] }), [], {
        ids: [offered.id],
        labels: [offered.hostLabel]
      })
      if (!stored) return
      const first = await kit.creator()(kit.fresh())
      const loud = String(first.domains[0]).toUpperCase()
      expectThat(
        loud !== first.domains[0],
        'the arrangement must differ from the stored domain in case'
      )
      const field = await kit.conflictOf(kit.creator()(kit.fresh({ domains: [loud] })))
      expectThat(field === 'domain', 'domains must be unique case-insensitively')
    }
  },
  {
    name: 'write.create.conflict-leaves-nothing',
    run: async (kit: TenantKit): Promise<void> => {
      const first = await kit.creator()(kit.fresh())
      const free = freshDomain(kit)
      const loser = kit.fresh({ domains: [free, String(first.domains[0])] })
      await kit.conflictOf(kit.creator()(loser))
      expectThat(
        allOf(
          (await kit.registry.findById(loser.id)) === null,
          (await kit.registry.findByHostLabel(String(loser.hostLabel))) === null,
          (await kit.registry.findByDomain(free)) === null
        ),
        'a rejected create must leave no row, no label and no domain behind'
      )
      const taker = await settle(kit.creator()(kit.fresh({ domains: [free] })))
      expectThat(
        taker !== 'rejected',
        'a domain that a rejected create listed before its conflict must stay free for another tenant'
      )
    }
  },
  {
    name: 'write.create.null-label-is-not-unique',
    run: async (kit: TenantKit): Promise<void> => {
      const first = await kit.creator()(kit.fresh({ hostLabel: null }))
      const second = await kit.creator()(kit.fresh({ hostLabel: null }))
      expectThat(
        allOf(first.hostLabel === null, second.hostLabel === null),
        'tenants with no label must not collide with each other'
      )
    }
  },
  {
    name: 'write.create.concurrent',
    run: async (kit: TenantKit): Promise<void> => {
      const create = kit.creator()
      const input = kit.fresh()
      const rival = kit.fresh({ id: input.id })
      await expectOneWinner([create(input), create(rival)], 'id')
      await expectLoserLeftNothing(kit, [input, rival])
    }
  },
  {
    name: 'write.create.concurrent.host-label',
    run: async (kit: TenantKit): Promise<void> => {
      const create = kit.creator()
      const label = String(kit.fresh().hostLabel)
      const offered = [kit.fresh({ hostLabel: label }), kit.fresh({ hostLabel: label })] as const
      await expectOneWinner(offered.map(create), 'hostLabel')
      await expectLoserLeftNothing(kit, offered)
    }
  },
  {
    name: 'write.create.concurrent.domain',
    run: async (kit: TenantKit): Promise<void> => {
      const create = kit.creator()
      const domain = freshDomain(kit)
      const offered = [
        kit.fresh({ domains: [domain] }),
        kit.fresh({ domains: [domain, freshDomain(kit)] })
      ] as const
      await expectOneWinner(offered.map(create), 'domain')
      await expectLoserLeftNothing(kit, offered)
    }
  },
  {
    name: 'write.create.concurrent.domain-case',
    run: async (kit: TenantKit): Promise<void> => {
      const create = kit.creator()
      const offered = kit.fresh()
      const stored = await upperCaseStored(kit, (d) => create({ ...offered, domains: [d] }), [], {
        ids: [offered.id],
        labels: [offered.hostLabel]
      })
      const domain = freshDomain(kit)
      const pair = [
        kit.fresh({ domains: [domain] }),
        kit.fresh({ domains: [shouted(domain)] })
      ] as const
      await expectOneWinner(pair.map(create), 'domain', stored)
      await expectLoserLeftNothing(kit, pair)
    }
  }
]
