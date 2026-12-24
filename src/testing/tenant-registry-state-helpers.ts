/**
 * @fileoverview What the state cases of the tenant registry kit assert with: one read of every path a
 * tenant can be read through, the values a refused or applied write must leave free, and the arrangements
 * that need a row to be held, copied or newer than every other row.
 *
 * @layer Testing
 */

import type {
  AuthTenant,
  NewAuthTenant,
  TenantPatch
} from '../server/interfaces/tenant-registry.interface'
import { expectThat, type TenantKit } from './tenant-registry-case-kit'
import {
  differingFields,
  freshDomain,
  mapOf,
  settle,
  shouted,
  tag
} from './tenant-registry-write-helpers'

/** The values a case expects nobody to hold, and a create may then take. */
export interface FreeValues {
  /** Ids no row holds. */
  ids?: readonly string[]
  /** Labels no row holds. */
  labels?: readonly (string | null)[]
  /** Domains no row holds, in any case. */
  domains?: readonly string[]
}

/** What a case expects of the registry when it ends: the rows it holds, and the values it leaves free. */
export interface ExpectedState {
  /** Every tenant of the case, as it must be stored. */
  rows: readonly AuthTenant[]
  /** The values that must resolve to nothing, and that one create must then be able to take together. */
  free?: FreeValues
}

/** The fields, version included, in which a row differs from the one it must equal. */
export function fieldsOff(found: AuthTenant, wanted: AuthTenant): string[] {
  const off = differingFields(found, wanted)
  return found.version === wanted.version ? off : [...off, 'version']
}

/** Fails, naming the fields, unless a row equals the wanted one in every field and in its version. */
export function expectWhole(found: AuthTenant | null, wanted: AuthTenant, what: string): void {
  expectThat(found !== null, `${what} must return the stored tenant, and it returned null`)
  const off = fieldsOff(found, wanted)
  expectThat(
    off.length === 0,
    `${what} must return every field and the version as stored, but differs in ${off.join()}`
  )
}

/** Every item `list` returns for the tenant's display name, or none when the registry has no `list`. */
async function listedItems(kit: TenantKit, row: AuthTenant): Promise<AuthTenant[] | null> {
  if (kit.registry.list === undefined) return null
  return (await kit.collect(row.displayName)).filter((item) => item.id === row.id)
}

/** Asserts that every path that reads one tenant returns it as stored. */
async function expectReads(kit: TenantKit, row: AuthTenant): Promise<void> {
  const { registry } = kit
  expectWhole(await registry.findById(row.id), row, 'findById')
  if (row.hostLabel !== null)
    expectWhole(await registry.findByHostLabel(row.hostLabel), row, 'findByHostLabel')
  for (const domain of row.domains)
    expectWhole(await registry.findByDomain(domain), row, 'findByDomain')
  const items = await listedItems(kit, row)
  if (items === null) return
  expectThat(items.length === 1, 'list must return a stored tenant exactly once')
  expectWhole(items[0] ?? null, row, 'the item list returns')
}

/** Asserts that every value nobody holds resolves to nothing. */
async function expectFree(kit: TenantKit, free: FreeValues): Promise<void> {
  const { registry } = kit
  for (const id of free.ids ?? [])
    expectThat((await registry.findById(id)) === null, 'a free id must resolve to nothing')
  for (const label of free.labels ?? [])
    expectThat(
      label === null || (await registry.findByHostLabel(label)) === null,
      'a free label must resolve to nothing'
    )
  for (const domain of free.domains ?? [])
    for (const spelling of [domain, domain.toLowerCase()])
      expectThat(
        (await registry.findByDomain(spelling)) === null,
        'a free domain must resolve to nothing, in any case'
      )
}

/** Takes the free values together in one create, which must succeed: the claim that nothing still holds them. */
async function claimFree(kit: TenantKit, free: FreeValues): Promise<void> {
  const ids = free.ids ?? []
  const labels = free.labels ?? []
  const domains = free.domains ?? []
  if (ids.length + labels.length + domains.length === 0) return
  const over: Partial<NewAuthTenant> = {
    ...(ids[0] === undefined ? {} : { id: ids[0] }),
    ...(labels[0] === undefined ? {} : { hostLabel: labels[0] }),
    domains: [...new Set(domains.map((domain) => domain.toLowerCase()))]
  }
  const taker = await settle(kit.creator()(kit.fresh(over)))
  expectThat(
    taker !== 'rejected',
    'the id, the label and the domains a case leaves free must be free for one create to take together'
  )
}

/**
 * Asserts the whole state a case leaves: each expected row equals what `findById`, `findByHostLabel`,
 * `findByDomain` (each domain) and the item of `list` return, in every field and in the version; each free
 * value resolves to nothing; and one create that takes the free values succeeds. The claim is the last
 * step of a case, because it writes.
 *
 * @param kit - The kit of the case.
 * @param state - The rows the registry must hold and the values it must leave free.
 */
export async function expectState(kit: TenantKit, state: ExpectedState): Promise<void> {
  for (const row of state.rows) await expectReads(kit, row)
  await expectFree(kit, state.free ?? {})
  await claimFree(kit, state.free ?? {})
}

/** Writes the fields a caller could change on a row it was handed. */
interface Scribbled {
  domains: string[]
  metadata: Record<string, string>
  status: string
  displayName: string
  version: number
  createdAt: Date
  suspendedAt: Date | null
  deletionScheduledFor: Date | null
}

/** Changes every field of a row the registry handed out, as a caller that owns it may. */
export function scribbleOn(row: AuthTenant): void {
  const own = row as unknown as Scribbled
  own.domains.push('scribbled.conformance.test')
  own.metadata[`scribble-${row.id}`] = 'scribbled'
  own.status = 'scribbled'
  own.displayName = 'scribbled'
  own.version += 1000
  for (const instant of [own.createdAt, own.suspendedAt, own.deletionScheduledFor])
    instant?.setTime(instant.getTime() + 86_400_000)
}

/** A deep copy of a row, so a case can compare with what it was before a caller changed what it was handed. */
export function snapshot(row: AuthTenant): AuthTenant {
  return {
    ...row,
    domains: [...row.domains],
    metadata: { ...row.metadata },
    createdAt: new Date(row.createdAt.getTime()),
    suspendedAt: row.suspendedAt === null ? null : new Date(row.suspendedAt.getTime()),
    deletionScheduledFor:
      row.deletionScheduledFor === null ? null : new Date(row.deletionScheduledFor.getTime())
  }
}

/** A tenant with every field set: suspended, a label, two domains, metadata and both instants. */
export async function storeHeld(kit: TenantKit): Promise<AuthTenant> {
  return await kit.store({
    status: 'suspended',
    suspendedAt: new Date(Date.UTC(2031, 2, 3)),
    deletionScheduledFor: new Date(Date.UTC(2032, 4, 5)),
    domains: [freshDomain(kit), freshDomain(kit)],
    metadata: mapOf(tag(kit), tag(kit))
  })
}

/** A patch that names all seven keys with values no tenant holds, so a write that leaves a mark shows. */
export function fullPatch(kit: TenantKit): Required<TenantPatch> {
  return {
    displayName: tag(kit),
    hostLabel: String(kit.fresh().hostLabel),
    domains: [freshDomain(kit), freshDomain(kit)],
    metadata: mapOf(tag(kit), tag(kit)),
    status: 'pending_deletion',
    suspendedAt: new Date(Date.UTC(2033, 1, 2)),
    deletionScheduledFor: new Date(Date.UTC(2034, 3, 4))
  }
}

/** The free values a patch names, minus the ones it was given from a holder. */
export function freeOf(patch: TenantPatch, held: readonly string[] = []): FreeValues {
  return {
    labels: patch.hostLabel === undefined ? [] : [patch.hostLabel],
    domains: (patch.domains ?? []).filter((domain) => !held.includes(domain))
  }
}

/** The last `createdAt` a case handed out, so each arrangement that needs the newest rows gets later ones. */
let lastCreatedAt = 0

/**
 * Stores rows that are newer than every row a database can hold: their instants lie in the far future
 * and grow with every call, so a run on a database that already holds rows still sees them first.
 */
export async function storeNewest(
  kit: TenantKit,
  count: number,
  over: (n: number) => Partial<NewAuthTenant> = () => ({})
): Promise<AuthTenant[]> {
  const grown = Date.UTC(2100, 0, 1) + (Date.now() - Date.UTC(2020, 0, 1))
  const base = Math.max(lastCreatedAt + 1, grown)
  lastCreatedAt = base + count
  const rows: AuthTenant[] = []
  for (let n = 0; n < count; n += 1)
    rows.push(await kit.store({ createdAt: new Date(base + n), ...over(n) }))
  return rows
}

/**
 * Offers a free domain in upper case through `offer`. Returns `true` when the registry stored it. A
 * registry may refuse a domain that is not lower case, and then it must have stored nothing: the rows the
 * case holds are as they were and the values the offer named are free.
 */
export async function upperCaseStored(
  kit: TenantKit,
  offer: (domain: string) => Promise<unknown>,
  held: readonly AuthTenant[],
  free: FreeValues = {}
): Promise<boolean> {
  const domain = shouted(freshDomain(kit))
  if ((await settle(offer(domain))) !== 'rejected') return true
  await expectState(kit, { rows: held, free: { ...free, domains: [domain] } })
  return false
}
