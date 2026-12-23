/**
 * @fileoverview The write rules of the tenant registry port: `create` and `update`, with their unique
 * constraints, their version guard and their atomicity.
 *
 * @layer Testing
 */

import type { TenantPatch } from '../server/interfaces/tenant-registry.interface'
import {
  allOf,
  expectThat,
  must,
  timeOf,
  type TenantKit,
  type TenantKitCase
} from './tenant-registry-case-kit'

/** Starts a call now and turns its rejection into an answer, so two calls can run side by side with no unhandled rejection. */
async function settle<T>(call: Promise<T>): Promise<T | 'rejected'> {
  try {
    return await call
  } catch {
    return 'rejected'
  }
}

/** The patch that renames a tenant; every case that only needs some applied change builds it here. */
const renamed = (displayName: string): TenantPatch => ({ displayName })

/** A domain no other fresh tenant holds. */
const freshDomain = (kit: TenantKit): string => String(kit.fresh().domains[0])

export const createCases: readonly TenantKitCase[] = [
  {
    name: 'write.create.stores',
    run: async (kit: TenantKit): Promise<void> => {
      const input = kit.fresh({ metadata: { k: 'v' } })
      const row = await kit.creator()(input)
      expectThat(row.version === 1, 'create must store version 1')
      expectThat(
        allOf(row.id === input.id, row.hostLabel === input.hostLabel, row.metadata.k === 'v'),
        'create must store the fields given'
      )
      expectThat(
        row.createdAt.getTime() === input.createdAt.getTime(),
        'create must keep createdAt'
      )
      const found = await kit.registry.findByDomain(String(input.domains[0]))
      expectThat(must(found).id === input.id, 'a stored tenant must be found by its domain')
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
      const first = await kit.creator()(kit.fresh())
      const shouted = String(first.domains[0]).toUpperCase()
      expectThat(
        shouted !== first.domains[0],
        'the arrangement must differ from the stored domain in case'
      )
      const field = await kit.conflictOf(kit.creator()(kit.fresh({ domains: [shouted] })))
      expectThat(field === 'domain', 'domains must be unique case-insensitively')
    }
  },
  {
    name: 'write.create.conflict-leaves-nothing',
    run: async (kit: TenantKit): Promise<void> => {
      const first = await kit.creator()(kit.fresh())
      const loser = kit.fresh({ domains: first.domains })
      await kit.conflictOf(kit.creator()(loser))
      expectThat(
        allOf(
          (await kit.registry.findById(loser.id)) === null,
          (await kit.registry.findByHostLabel(String(loser.hostLabel))) === null
        ),
        'a rejected create must leave no row and no label behind'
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
      const first = settle(create(input))
      const second = settle(create(kit.fresh({ id: input.id })))
      const settled = [await first, await second]
      const won = settled.filter((answer) => answer !== 'rejected').length
      expectThat(
        won === 1,
        `two concurrent creates of one id must have exactly one winner, not ${won}`
      )
    }
  }
]

export const updateCases: readonly TenantKitCase[] = [
  {
    name: 'write.update.not-found',
    run: async (kit: TenantKit): Promise<void> => {
      expectThat(
        (await kit.updater()(kit.fresh().id, 1, {})) === 'not_found',
        'update must answer not_found for an unknown id'
      )
    }
  },
  {
    name: 'write.update.stale',
    run: async (kit: TenantKit): Promise<void> => {
      const first = await kit.store()
      const second = kit.fresh().displayName
      const row = await kit.change(first, renamed(second))
      expectThat(
        allOf(row.displayName === second, row.version === first.version + 1),
        'the arrangement must store a second version'
      )
      for (const version of [row.version + 1, row.version - 1]) {
        expectThat(
          (await kit.updater()(row.id, version, renamed(kit.fresh().displayName))) === 'stale',
          'update must answer stale for a version that is not the stored one, above or below it'
        )
      }
      const found = await kit.registry.findById(row.id)
      expectThat(
        allOf(must(found).version === row.version, must(found).displayName === row.displayName),
        'a stale update must write nothing'
      )
    }
  },
  {
    name: 'write.update.applies',
    run: async (kit: TenantKit): Promise<void> => {
      const row = await kit.store({ metadata: { keep: 'me' } })
      const next = await kit.change(row, { displayName: 'Renamed' })
      expectThat(
        next.version === row.version + 1,
        'an applied update must bump the version by exactly 1'
      )
      expectThat(next.displayName === 'Renamed', 'update must store the field')
      expectThat(
        allOf(next.hostLabel === row.hostLabel, next.metadata.keep === 'me'),
        'update must leave the fields it was not given'
      )
      const found = await kit.registry.findById(row.id)
      expectThat(
        allOf(must(found).version === next.version, must(found).displayName === 'Renamed'),
        'the stored row must be the one update returned'
      )
    }
  },
  {
    name: 'write.update.replaces-lists',
    run: async (kit: TenantKit): Promise<void> => {
      const row = await kit.store({ metadata: { a: '1', b: '2' } })
      const fresh = freshDomain(kit)
      expectThat(
        Object.entries(row.metadata).sort().join(';') === 'a,1;b,2',
        'create must store the metadata given'
      )
      const next = await kit.change(row, { domains: [fresh], metadata: { c: '3' } })
      expectThat(
        allOf(next.domains.length === 1, next.domains[0] === fresh),
        'domains in a patch must replace the old list'
      )
      expectThat(
        Object.entries(next.metadata).join(';') === 'c,3',
        'metadata in a patch must replace the old metadata'
      )
      expectThat(
        (await kit.registry.findByDomain(String(row.domains[0]))) === null,
        'a domain given up must stop resolving'
      )
    }
  },
  {
    name: 'write.update.keeps-own-values',
    run: async (kit: TenantKit): Promise<void> => {
      const row = await kit.store()
      const added = freshDomain(kit)
      const next = await kit.change(row, {
        hostLabel: row.hostLabel,
        domains: [...row.domains, added]
      })
      expectThat(
        allOf(next.hostLabel === row.hostLabel, next.domains.length === row.domains.length + 1),
        'an update that keeps the values the tenant already owns must apply, not conflict'
      )
      expectThat(
        must(await kit.registry.findByDomain(added)).id === row.id,
        'the added domain must resolve to the tenant'
      )
    }
  },
  {
    name: 'write.update.frees-label',
    run: async (kit: TenantKit): Promise<void> => {
      const row = await kit.store()
      await kit.change(row, { hostLabel: kit.fresh().hostLabel })
      expectThat(
        (await kit.registry.findByHostLabel(String(row.hostLabel))) === null,
        'the old label must stop resolving'
      )
      const taker = await kit.creator()(kit.fresh({ hostLabel: row.hostLabel }))
      expectThat(
        taker.hostLabel === row.hostLabel,
        'a label given up must be free for another tenant'
      )
    }
  },
  {
    name: 'write.update.clears-label',
    run: async (kit: TenantKit): Promise<void> => {
      const row = await kit.store()
      const next = await kit.change(row, { hostLabel: null })
      expectThat(next.hostLabel === null, 'a null label in a patch must clear it')
    }
  },
  {
    name: 'write.update.status-fields',
    run: async (kit: TenantKit): Promise<void> => {
      const row = await kit.store()
      const at = new Date(Date.UTC(2031, 1, 2))
      const suspended = await kit.change(row, { status: 'suspended', suspendedAt: at })
      expectThat(
        allOf(suspended.status === 'suspended', timeOf(suspended.suspendedAt) === at.getTime()),
        'update must store status and suspendedAt'
      )
      const due = new Date(Date.UTC(2031, 5, 6))
      const pending = await kit.change(suspended, {
        status: 'pending_deletion',
        deletionScheduledFor: due
      })
      expectThat(
        allOf(
          timeOf(pending.deletionScheduledFor) === due.getTime(),
          timeOf(pending.suspendedAt) === at.getTime()
        ),
        'update must store deletionScheduledFor and keep suspendedAt'
      )
      const back = await kit.change(pending, {
        status: 'active',
        suspendedAt: null,
        deletionScheduledFor: null
      })
      expectThat(
        allOf(
          back.status === 'active',
          back.suspendedAt === null,
          back.deletionScheduledFor === null
        ),
        'a null instant in a patch must clear it'
      )
    }
  },
  {
    name: 'write.update.conflict',
    run: async (kit: TenantKit): Promise<void> => {
      const [a, b] = [await kit.store(), await kit.store()]
      expectThat(
        (await kit.conflictOf(kit.updater()(b.id, b.version, { hostLabel: a.hostLabel }))) ===
          'hostLabel',
        'taking a held label must conflict on `hostLabel`'
      )
      expectThat(
        (await kit.conflictOf(
          kit.updater()(b.id, b.version, { domains: [...b.domains, ...a.domains] })
        )) === 'domain',
        'taking a held domain must conflict on `domain`'
      )
      const found = await kit.registry.findById(b.id)
      expectThat(
        allOf(must(found).version === b.version, must(found).hostLabel === b.hostLabel),
        'a conflicting update must write nothing and keep the version'
      )
    }
  },
  {
    name: 'write.update.concurrent',
    run: async (kit: TenantKit): Promise<void> => {
      const row = await kit.store()
      const update = kit.updater()
      const names = [kit.fresh().displayName, kit.fresh().displayName]
      const one = settle(update(row.id, row.version, renamed(String(names[0]))))
      const two = settle(update(row.id, row.version, renamed(String(names[1]))))
      const answers = [await one, await two]
      const applied = answers.filter((answer) => typeof answer !== 'string')
      expectThat(
        allOf(applied[0]?.version === row.version + 1, answers.includes('stale')),
        'two updates with one version must have one winner and one stale'
      )
      const found = must(await kit.registry.findById(row.id))
      expectThat(
        allOf(found.version === row.version + 1, found.displayName === applied[0]?.displayName),
        'exactly one of two concurrent updates must be written'
      )
    }
  }
]
