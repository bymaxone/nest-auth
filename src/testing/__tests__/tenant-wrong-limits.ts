/**
 * @fileoverview Wrong registries for the size limits and the case-folded unique values of the tenant
 * registry kit: stores that cut a value one character short of its limit, on create and on update, a
 * store that keeps every documented limit, and stores whose domains are unique only in exact case.
 *
 * @layer Testing
 */

import type { NewAuthTenant, TenantPatch } from '../../server/interfaces/tenant-registry.interface'
import { tenantConflict } from '../../shared/utils/tenant-conflict'
import { sound, type FullRegistry, type WrongStore } from './tenant-wrong-store-tools'

/** The fields of a create input or of a patch that a limit applies to. */
interface Limited {
  id?: string
  displayName?: string
  hostLabel?: string | null
  domains?: readonly string[]
  metadata?: Readonly<Record<string, string>>
}

/** A change that cuts one field of a create input or of a patch one character short of its limit. */
type Cut = <T extends Limited>(value: T) => T

/** One field cut short: its name in the failure message, and how it is cut. */
interface Cutting {
  readonly field: string
  readonly cut: Cut
  /** Whether a patch can carry the field (a patch has no `id`). */
  readonly patchable: boolean
}

const shortened = (text: string, length: number): string => text.slice(0, length)

const mapMetadata = (
  metadata: Readonly<Record<string, string>>,
  change: (entries: [string, string][]) => [string, string][]
): Record<string, string> => Object.fromEntries(change(Object.entries(metadata)))

const cuttings: readonly Cutting[] = [
  {
    field: 'id',
    patchable: false,
    cut: (value) => (value.id === undefined ? value : { ...value, id: shortened(value.id, 127) })
  },
  {
    field: 'hostLabel',
    patchable: true,
    cut: (value) =>
      typeof value.hostLabel === 'string'
        ? { ...value, hostLabel: shortened(value.hostLabel, 62) }
        : value
  },
  {
    field: 'displayName',
    patchable: true,
    cut: (value) =>
      value.displayName === undefined
        ? value
        : { ...value, displayName: shortened(value.displayName, 127) }
  },
  {
    field: 'domains',
    patchable: true,
    cut: (value) =>
      value.domains === undefined ? value : { ...value, domains: value.domains.slice(0, 9) }
  },
  {
    field: 'metadata',
    patchable: true,
    cut: (value) =>
      value.metadata === undefined
        ? value
        : {
            ...value,
            metadata: mapMetadata(value.metadata, (entries) =>
              entries.map(([key, text]) => [key, shortened(text, 511)])
            )
          }
  },
  {
    field: 'metadata',
    patchable: true,
    cut: (value) =>
      value.metadata === undefined
        ? value
        : {
            ...value,
            metadata: mapMetadata(value.metadata, (entries) =>
              entries.map(([key, text]) => [shortened(key, 63), text])
            )
          }
  },
  {
    field: 'metadata',
    patchable: true,
    cut: (value) =>
      value.metadata === undefined
        ? value
        : { ...value, metadata: mapMetadata(value.metadata, (entries) => entries.slice(0, 19)) }
  }
]

/** A store whose create holds what `cut` makes of the input, and answers what it holds. */
function cuttingCreate(cut: Cut): FullRegistry {
  const base = sound()
  return {
    ...base,
    create: async (input: NewAuthTenant) => await base.create(cut(input))
  }
}

/** A store whose update holds what `cut` makes of the patch, and answers what it holds. */
function cuttingUpdate(cut: Cut): FullRegistry {
  const base = sound()
  return {
    ...base,
    update: async (id: string, version: number, patch: TenantPatch) =>
      await base.update(id, version, cut(patch))
  }
}

const cuttingStores = (
  where: 'create' | 'update',
  make: (cut: Cut) => FullRegistry,
  caseName: string
): WrongStore[] =>
  cuttings
    .filter((cutting) => where === 'create' || cutting.patchable)
    .map((cutting, index) => ({
      name: `a store that cuts ${cutting.field} (${index}) one short of its limit on ${where}`,
      make: () => make(cutting.cut),
      cases: [caseName],
      message: new RegExp(`differs in ${cutting.field}`)
    }))

/** The wrong stores that cut a value one character short of its limit. */
export const wrongLimits: readonly WrongStore[] = [
  ...cuttingStores('create', cuttingCreate, 'limits.hold-largest-values'),
  ...cuttingStores('update', cuttingUpdate, 'limits.update-to-largest-values')
]

/** The most each value may hold, as the port documents it. */
const MOST = {
  id: 128,
  hostLabel: 63,
  displayName: 128,
  domains: 10,
  keys: 20,
  key: 64,
  value: 512
}

function refuseOver(value: Limited): void {
  const over =
    (value.id?.length ?? 0) > MOST.id ||
    (value.hostLabel?.length ?? 0) > MOST.hostLabel ||
    (value.displayName?.length ?? 0) > MOST.displayName ||
    (value.domains?.length ?? 0) > MOST.domains ||
    Object.keys(value.metadata ?? {}).length > MOST.keys ||
    Object.entries(value.metadata ?? {}).some(
      ([key, text]) => key.length > MOST.key || text.length > MOST.value
    )
  if (over) throw new Error('a value is over a limit the port documents')
}

/** A correct store that refuses what the port's limits forbid, as a database with column sizes would. */
export function limitEnforcing(): FullRegistry {
  const base = sound()
  return {
    ...base,
    create: async (input) => {
      refuseOver(input)
      return await base.create(input)
    },
    update: async (id, version, patch) => {
      refuseOver(patch)
      return await base.update(id, version, patch)
    },
    list: async (params) => {
      if ((params.search?.length ?? 0) > 63) throw new Error('a search is over its limit')
      return await base.list(params)
    }
  }
}

/** A store whose unique domains are unique only in exact case, on create or on update. */
function caseSensitiveDomains(where: 'create' | 'update'): FullRegistry {
  const base = sound()
  const held = new Set<string>()
  let next = 0
  const claim = (domains: readonly string[]): string[] => {
    if (domains.some((domain) => held.has(domain))) throw tenantConflict('domain')
    domains.forEach((domain) => held.add(domain))
    return domains.map(() => `case-${next++}.invalid`)
  }
  return {
    ...base,
    create: async (input) => {
      if (where !== 'create') return await base.create(input)
      const stored = await base.create({ ...input, domains: claim(input.domains) })
      return { ...stored, domains: [...input.domains] }
    },
    update: async (id, version, patch) =>
      await base.update(
        id,
        version,
        where === 'update' && patch.domains !== undefined
          ? { ...patch, domains: claim(patch.domains) }
          : patch
      )
  }
}

/** The wrong stores whose domains are unique only in exact case. */
export const wrongDomainCase: readonly WrongStore[] = (['create', 'update'] as const).map(
  (where) => ({
    name: `a store whose domains are unique only in exact case, on ${where}`,
    make: () => caseSensitiveDomains(where),
    cases: [`write.${where}.concurrent.domain-case`],
    message: /exactly one winner/
  })
)
