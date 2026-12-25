/**
 * @fileoverview The state rules of the tenant registry port: after each kind of write, applied or refused,
 * every path that reads a tenant returns the stored row whole, and every value the write must not have taken
 * is free. One row per write; each ends in the same read of the whole state.
 *
 * @layer Testing
 */

import type { AuthTenant, TenantPatch } from '../server/interfaces/tenant-registry.interface'
import { expectThat, type TenantKit, type TenantKitCase } from './tenant-registry-case-kit'
import {
  expectState,
  expectWhole,
  type ExpectedState,
  fullPatch,
  scribbleOn,
  snapshot,
  storeHeld
} from './tenant-registry-state-helpers'
import { freshDomain, mapOf, tag } from './tenant-registry-write-helpers'

/** A row of the table: its name, and what it leaves behind for `expectState`. */
interface StateRow {
  name: string
  run: (kit: TenantKit) => Promise<ExpectedState>
}

/** The refusal of an update with every key set to a free value: nothing of it may be stored. */
async function refuseUpdate(
  kit: TenantKit,
  id: (held: AuthTenant, other: AuthTenant) => string,
  version: (held: AuthTenant) => number,
  patch: (full: Required<TenantPatch>, other: AuthTenant) => TenantPatch,
  expected: 'not_found' | 'stale' | 'hostLabel' | 'domain'
): Promise<ExpectedState> {
  const [held, other] = [await storeHeld(kit), await storeHeld(kit)]
  const wanted = patch(fullPatch(kit), other)
  const call = kit.updater()(id(held, other), version(held), wanted)
  if (expected === 'not_found' || expected === 'stale')
    expectThat((await call) === expected, `update must answer ${expected}`)
  else
    expectThat(
      (await kit.conflictOf(call)) === expected,
      `taking a held ${expected} must conflict on \`${expected}\``
    )
  const labels = wanted.hostLabel === undefined ? [] : [wanted.hostLabel]
  return {
    rows: [held, other],
    free: {
      labels: labels.filter((label) => label !== other.hostLabel),
      domains: (wanted.domains ?? []).filter((domain) => !other.domains.includes(domain))
    }
  }
}

const refusedUpdates: StateRow[] = [
  {
    name: 'state.update.refused.not-found',
    run: async (kit: TenantKit): Promise<ExpectedState> => {
      const ghost = kit.fresh().id
      const { rows, free } = await refuseUpdate(
        kit,
        () => ghost,
        () => 1,
        (full) => full,
        'not_found'
      )
      return { rows, free: { ...free, ids: [ghost] } }
    }
  },
  {
    name: 'state.update.refused.stale',
    run: async (kit) =>
      await refuseUpdate(
        kit,
        (held) => held.id,
        (held) => held.version + 1,
        (full) => full,
        'stale'
      )
  },
  // A store that tries the version only for some patches would pass the case above, whose patch sets every
  // field: these three stale updates move the row to `suspended`, set the exact pair status and
  // `suspendedAt`, and set the exact pair `pending_deletion` and `deletionScheduledFor`.
  {
    name: 'state.update.refused.stale-suspend',
    run: async (kit) =>
      await refuseUpdate(
        kit,
        (held) => held.id,
        (held) => held.version + 1,
        (full) => ({ ...full, status: 'suspended' }),
        'stale'
      )
  },
  {
    name: 'state.update.refused.stale-suspend-pair',
    run: async (kit) =>
      await refuseUpdate(
        kit,
        (held) => held.id,
        (held) => held.version + 1,
        (full) => ({ status: 'suspended', suspendedAt: full.suspendedAt }),
        'stale'
      )
  },
  {
    name: 'state.update.refused.stale-schedule-pair',
    run: async (kit) =>
      await refuseUpdate(
        kit,
        (held) => held.id,
        (held) => held.version + 1,
        (full) => ({
          status: 'pending_deletion',
          deletionScheduledFor: full.deletionScheduledFor
        }),
        'stale'
      )
  },
  {
    name: 'state.update.refused.host-label',
    run: async (kit) =>
      await refuseUpdate(
        kit,
        (held) => held.id,
        (held) => held.version,
        (full, other) => ({ ...full, hostLabel: other.hostLabel }),
        'hostLabel'
      )
  },
  {
    name: 'state.update.refused.domain',
    run: async (kit) =>
      await refuseUpdate(
        kit,
        (held) => held.id,
        (held) => held.version,
        (full, other) => ({
          ...full,
          domains: [String(full.domains[0]), String(other.domains[0])]
        }),
        'domain'
      )
  }
]

/** One create that is refused for the field: the loser differs from the holder in every other field and brings free values. */
async function refuseCreate(
  kit: TenantKit,
  field: 'id' | 'hostLabel' | 'domain'
): Promise<ExpectedState> {
  const holder = await storeHeld(kit)
  const patch = fullPatch(kit)
  const loser = kit.fresh({
    displayName: patch.displayName,
    status: patch.status,
    metadata: { ...patch.metadata },
    suspendedAt: patch.suspendedAt,
    deletionScheduledFor: patch.deletionScheduledFor,
    hostLabel: field === 'hostLabel' ? holder.hostLabel : patch.hostLabel,
    domains:
      field === 'domain' ? [String(patch.domains[0]), String(holder.domains[1])] : patch.domains,
    ...(field === 'id' ? { id: holder.id } : {})
  })
  expectThat(
    (await kit.conflictOf(kit.creator()(loser))) === field,
    `a create that takes a held ${field} must conflict on \`${field}\``
  )
  return {
    rows: [holder],
    free: {
      ids: field === 'id' ? [] : [loser.id],
      labels: field === 'hostLabel' ? [] : [loser.hostLabel],
      domains: loser.domains.filter((domain) => !holder.domains.includes(domain))
    }
  }
}

const createRows: StateRow[] = [
  {
    name: 'state.create.applied',
    run: async (kit: TenantKit): Promise<ExpectedState> => {
      const input = kit.fresh({
        status: 'pending_deletion',
        suspendedAt: new Date(Date.UTC(2031, 2, 3)),
        deletionScheduledFor: new Date(Date.UTC(2032, 4, 5)),
        domains: [freshDomain(kit), freshDomain(kit)],
        metadata: mapOf(tag(kit), tag(kit))
      })
      const wanted = { ...input, version: 1 }
      expectWhole(await kit.creator()(input), wanted, 'the row create returns')
      return { rows: [wanted], free: {} }
    }
  },
  ...(['id', 'hostLabel', 'domain'] as const).map((field) => ({
    name: `state.create.refused.${field === 'hostLabel' ? 'host-label' : field}`,
    run: async (kit: TenantKit) => await refuseCreate(kit, field)
  }))
]

/** One tenant of the given status: every row a write or a read returns for it is the caller's own. */
async function ownCopyOf(kit: TenantKit, status: AuthTenant['status']): Promise<AuthTenant> {
  const input = kit.fresh({
    status,
    suspendedAt: new Date(Date.UTC(2031, 2, 3)),
    deletionScheduledFor: status === 'pending_deletion' ? new Date(Date.UTC(2032, 4, 5)) : null,
    domains: [freshDomain(kit), freshDomain(kit)],
    metadata: mapOf(tag(kit), tag(kit))
  })
  const created = await kit.creator()(input)
  const kept = snapshot(created)
  scribbleOn(created)
  expectWhole(
    await kit.registry.findById(input.id),
    kept,
    'the stored row after the row create returned was changed'
  )
  const renamed = tag(kit)
  const next = await kit.change(kept, { displayName: renamed })
  expectThat(next.displayName === renamed, 'the row an update returns must hold the patched name')
  const wanted = snapshot(next)
  const read = [
    next,
    await kit.registry.findById(input.id),
    await kit.registry.findByHostLabel(String(input.hostLabel)),
    await kit.registry.findByDomain(String(input.domains[0])),
    ...(kit.registry.list === undefined ? [] : await kit.collect(wanted.displayName))
  ]
  for (const row of read) if (row !== null) scribbleOn(row)
  return wanted
}

/** The returned rows of every write and read of one tenant are the caller's own: changing them changes nothing stored. */
const ownCopy: StateRow = {
  name: 'state.own-copy',
  run: async (kit) => {
    const rows = [await ownCopyOf(kit, 'pending_deletion'), await ownCopyOf(kit, 'active')]
    scribbleOn(await kit.creator()(kit.fresh()))
    return { rows, free: {} }
  }
}

/** The state cases: each row runs one write and ends in the same read of the whole state. */
export const stateCases: readonly TenantKitCase[] = [...createRows, ...refusedUpdates, ownCopy].map(
  (row) => ({
    name: row.name,
    run: async (kit: TenantKit): Promise<void> => {
      await expectState(kit, await row.run(kit))
    }
  })
)
