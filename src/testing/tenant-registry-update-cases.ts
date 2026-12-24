/**
 * @fileoverview The `update` rules of the tenant registry port: the version check, the patch, the values
 * a patch gives up, the unique values and the races between updaters.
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
import { upperCaseStored } from './tenant-registry-state-helpers'
import {
  expectOneWinner,
  expectSameRow,
  freshDomain,
  listOf,
  mapOf,
  renamed,
  settle,
  shouted,
  tag
} from './tenant-registry-write-helpers'

/** The cases that update a tenant. */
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
      const row = await kit.store({
        status: 'pending_deletion',
        suspendedAt: new Date(Date.UTC(2031, 2, 3)),
        deletionScheduledFor: new Date(Date.UTC(2032, 4, 5)),
        domains: [freshDomain(kit), freshDomain(kit)],
        metadata: mapOf(tag(kit), tag(kit))
      })
      const next = await kit.change(row, { displayName: 'Renamed' })
      expectThat(
        next.version === row.version + 1,
        'an applied update must bump the version by exactly 1'
      )
      const wanted = { ...row, displayName: 'Renamed' }
      expectSameRow(
        next,
        wanted,
        'a row an update returns, from a patch that names only displayName,'
      )
      const found = expectSameRow(
        await kit.registry.findById(row.id),
        wanted,
        'a row an update stores, from a patch that names only displayName,'
      )
      expectThat(found.version === next.version, 'the stored row must be the one update returned')
    }
  },
  {
    name: 'write.update.bumps-version',
    run: async (kit: TenantKit): Promise<void> => {
      const patches: readonly TenantPatch[] = [
        { domains: listOf(freshDomain(kit)) },
        { metadata: mapOf(tag(kit), tag(kit)) },
        renamed(tag(kit)),
        { hostLabel: String(kit.fresh().hostLabel) },
        { status: 'suspended', suspendedAt: new Date(Date.UTC(2031, 1, 2)) }
      ]
      let row = await kit.store()
      for (const patch of patches) {
        const what = Object.keys(patch).join('+')
        const next = await kit.change(row, patch)
        expectThat(
          next.version === row.version + 1,
          `an update of ${what} must bump the version by exactly 1`
        )
        const found = must(await kit.registry.findById(row.id))
        expectThat(
          found.version === next.version,
          `the stored version must be the one an update of ${what} returned`
        )
        row = next
      }
    }
  },
  {
    name: 'write.update.replaces-lists',
    run: async (kit: TenantKit): Promise<void> => {
      const row = await kit.store({
        metadata: Object.assign(mapOf(tag(kit), tag(kit)), mapOf(tag(kit), tag(kit)))
      })
      const fresh = freshDomain(kit)
      const next = await kit.change(row, { domains: [fresh], metadata: { c: '3' } })
      const wanted = { ...row, domains: [fresh], metadata: { c: '3' } }
      expectSameRow(next, wanted, 'a row an update returns, from a patch that replaces the lists,')
      expectSameRow(
        await kit.registry.findById(row.id),
        wanted,
        'a row an update stores, from a patch that replaces the lists,'
      )
      expectThat(
        (await kit.registry.findByDomain(String(row.domains[0]))) === null,
        'a domain given up must stop resolving'
      )
      const taker = await settle(kit.creator()(kit.fresh({ domains: row.domains })))
      expectThat(taker !== 'rejected', 'a domain a patch replaced must be free for another tenant')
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
      expectThat(
        (await kit.registry.findByHostLabel(String(row.hostLabel))) === null,
        'a label cleared by a patch must stop resolving'
      )
      expectThat(
        must(await kit.registry.findById(row.id)).hostLabel === null,
        'a label cleared by a patch must be stored as cleared'
      )
      const taker = await settle(kit.creator()(kit.fresh({ hostLabel: row.hostLabel })))
      expectThat(taker !== 'rejected', 'a label cleared by a patch must be free for another tenant')
    }
  },
  {
    name: 'write.update.clears-domains',
    run: async (kit: TenantKit): Promise<void> => {
      const row = await kit.store()
      const next = await kit.change(row, { domains: [] })
      expectThat(next.domains.length === 0, 'an empty domain list in a patch must clear the list')
      expectThat(
        (await kit.registry.findByDomain(String(row.domains[0]))) === null,
        'a domain cleared by a patch must stop resolving'
      )
      expectThat(
        must(await kit.registry.findById(row.id)).domains.length === 0,
        'the domains cleared by a patch must be stored as cleared'
      )
      const taker = await settle(kit.creator()(kit.fresh({ domains: row.domains })))
      expectThat(
        taker !== 'rejected',
        'a domain cleared by a patch must be free for another tenant'
      )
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
      expectSameRow(
        await kit.registry.findById(row.id),
        suspended,
        'a row stored by a suspending update'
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
      expectSameRow(
        await kit.registry.findById(row.id),
        pending,
        'a row stored by a scheduling update'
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
      expectSameRow(await kit.registry.findById(row.id), back, 'a row stored by a clearing update')
    }
  },
  {
    name: 'write.update.conflict',
    run: async (kit: TenantKit): Promise<void> => {
      const [a, b, probe] = [await kit.store(), await kit.store(), await kit.store()]
      const stored = await upperCaseStored(
        kit,
        async (domain) => await kit.updater()(probe.id, probe.version, { domains: [domain] }),
        [probe]
      )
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
      const loud = a.domains.map((domain) => domain.toUpperCase())
      expectThat(
        !stored ||
          (await kit.conflictOf(
            kit.updater()(b.id, b.version, { domains: [...b.domains, ...loud] })
          )) === 'domain',
        'domains must be unique case-insensitively on update too'
      )
      const found = must(await kit.registry.findById(b.id))
      expectThat(
        allOf(
          found.version === b.version,
          found.hostLabel === b.hostLabel,
          found.domains.join() === b.domains.join()
        ),
        'a conflicting update must write nothing and keep the version'
      )
    }
  },
  {
    name: 'write.update.conflict-writes-nothing',
    run: async (kit: TenantKit): Promise<void> => {
      const [a, b] = [await kit.store(), await kit.store()]
      const label = String(kit.fresh().hostLabel)
      const free = freshDomain(kit)
      const patch = {
        displayName: tag(kit),
        hostLabel: label,
        metadata: mapOf(tag(kit), tag(kit)),
        domains: [free, ...a.domains]
      }
      expectThat(
        (await kit.conflictOf(kit.updater()(b.id, b.version, patch))) === 'domain',
        'a patch that takes a held domain among several changes must conflict on `domain`'
      )
      expectSameRow(
        await kit.registry.findById(b.id),
        b,
        'a row whose update was refused for a conflict'
      )
      expectThat(
        must(await kit.registry.findById(b.id)).version === b.version,
        'a refused update must not move the version'
      )
      const taker = await settle(kit.creator()(kit.fresh({ hostLabel: label, domains: [free] })))
      expectThat(
        taker !== 'rejected',
        'the label and the domain of a refused update must stay free for another tenant'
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
  },
  {
    name: 'write.update.concurrent.host-label',
    run: async (kit: TenantKit): Promise<void> => {
      const [a, b] = [await kit.store(), await kit.store()]
      const update = kit.updater()
      const label = String(kit.fresh().hostLabel)
      await expectOneWinner(
        [
          update(a.id, a.version, { hostLabel: label }),
          update(b.id, b.version, { hostLabel: label })
        ],
        'hostLabel'
      )
    }
  },
  {
    name: 'write.update.concurrent.domain',
    run: async (kit: TenantKit): Promise<void> => {
      const [a, b] = [await kit.store(), await kit.store()]
      const update = kit.updater()
      const domains = [freshDomain(kit)]
      await expectOneWinner(
        [update(a.id, a.version, { domains }), update(b.id, b.version, { domains })],
        'domain'
      )
    }
  },
  {
    name: 'write.update.concurrent.domain-case',
    run: async (kit: TenantKit): Promise<void> => {
      const [a, b, probe] = [await kit.store(), await kit.store(), await kit.store()]
      const update = kit.updater()
      const stored = await upperCaseStored(
        kit,
        async (d) => await update(probe.id, probe.version, { domains: [d] }),
        [probe]
      )
      const domain = freshDomain(kit)
      await expectOneWinner(
        [
          update(a.id, a.version, { domains: [domain] }),
          update(b.id, b.version, { domains: [shouted(domain)] })
        ],
        'domain',
        stored
      )
    }
  }
]
