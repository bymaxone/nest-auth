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
  freeOf,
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

/** The patch of each key of `TenantPatch`; a key without a patch does not compile. */
const PATCHES: Record<keyof TenantPatch, { name: string; patch: (kit: TenantKit) => TenantPatch }> =
  {
    displayName: { name: 'display-name', patch: (kit) => ({ displayName: tag(kit) }) },
    hostLabel: {
      name: 'host-label',
      patch: (kit) => ({ hostLabel: String(kit.fresh().hostLabel) })
    },
    domains: { name: 'domains', patch: (kit) => ({ domains: [freshDomain(kit)] }) },
    metadata: { name: 'metadata', patch: (kit) => ({ metadata: mapOf(tag(kit), tag(kit)) }) },
    status: { name: 'status', patch: () => ({ status: 'pending_deletion' }) },
    suspendedAt: {
      name: 'suspended-at',
      patch: () => ({ suspendedAt: new Date(Date.UTC(2033, 1, 2)) })
    },
    deletionScheduledFor: {
      name: 'deletion-scheduled-for',
      patch: () => ({ deletionScheduledFor: new Date(Date.UTC(2034, 3, 4)) })
    }
  }

/** A row as an applied patch leaves it: the patch laid over it and the version one higher. */
const applied = (row: AuthTenant, patch: TenantPatch): AuthTenant => ({
  ...row,
  ...(patch.displayName === undefined ? {} : { displayName: patch.displayName }),
  ...(patch.hostLabel === undefined ? {} : { hostLabel: patch.hostLabel }),
  ...(patch.domains === undefined ? {} : { domains: [...patch.domains] }),
  ...(patch.metadata === undefined ? {} : { metadata: { ...patch.metadata } }),
  ...(patch.status === undefined ? {} : { status: patch.status }),
  ...(patch.suspendedAt === undefined ? {} : { suspendedAt: patch.suspendedAt }),
  ...(patch.deletionScheduledFor === undefined
    ? {}
    : { deletionScheduledFor: patch.deletionScheduledFor }),
  version: row.version + 1
})

/** One update that applies: from a held row, with the given patch. */
async function applyPatch(
  kit: TenantKit,
  patchOf: (held: AuthTenant) => TenantPatch
): Promise<ExpectedState> {
  const held = await storeHeld(kit)
  const patch = patchOf(held)
  const next = await kit.change(held, patch)
  const wanted = applied(held, patch)
  expectWhole(next, wanted, 'the row update returns')
  const given = patch.domains === undefined ? [] : held.domains
  const label = patch.hostLabel === undefined ? [] : [held.hostLabel]
  return { rows: [wanted], free: { labels: label, domains: given } }
}

const appliedRows: StateRow[] = [
  ...Object.values(PATCHES).map(({ name, patch }) => ({
    name: `state.update.applied.${name}`,
    run: async (kit: TenantKit) => await applyPatch(kit, () => patch(kit))
  })),
  {
    name: 'state.update.applied.display-name-repeated',
    run: async (kit: TenantKit) =>
      await applyPatch(kit, (held) => ({ displayName: held.displayName }))
  }
]

/** The refusal of an update with every key set to a free value: nothing of it may be stored. */
async function refuseUpdate(
  kit: TenantKit,
  id: (held: AuthTenant, other: AuthTenant) => string,
  version: (held: AuthTenant) => number,
  patch: (full: Required<TenantPatch>, other: AuthTenant) => Required<TenantPatch>,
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
  const free = freeOf(wanted, other.domains)
  return {
    rows: [held, other],
    free: { ...free, labels: free.labels.filter((label) => label !== other.hostLabel) }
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
        status: 'suspended',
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
    deletionScheduledFor: new Date(Date.UTC(2032, 4, 5)),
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
  const next = await kit.change(kept, PATCHES.displayName.patch(kit))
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
    const rows = [await ownCopyOf(kit, 'suspended'), await ownCopyOf(kit, 'active')]
    scribbleOn(await kit.creator()(kit.fresh()))
    return { rows, free: {} }
  }
}

/** The state cases: each row runs one write and ends in the same read of the whole state. */
export const stateCases: readonly TenantKitCase[] = [
  ...createRows,
  ...appliedRows,
  ...refusedUpdates,
  ownCopy
].map((row) => ({
  name: row.name,
  run: async (kit: TenantKit): Promise<void> => {
    await expectState(kit, await row.run(kit))
  }
}))
