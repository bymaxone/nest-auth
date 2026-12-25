/**
 * @fileoverview Wrong registries of the tenant registry kit whose mistake shows only in the state a
 * sequence of writes leaves behind: a status a reader never sees, a lookup that is never refreshed, a
 * uniqueness that skips a kind of holder, a lookup that guesses, a version guard that a kind of patch
 * skips, an id that matches loosely, a list that replaces by merging, a refused write that leaves a row and
 * a list whose filter ends with its first page.
 *
 * @layer Testing
 */

import type {
  AuthTenant,
  ITenantRegistry,
  ListTenantsParams,
  NewAuthTenant,
  TenantPage,
  TenantPatch
} from '../../server/interfaces/tenant-registry.interface'
import { tenantConflict } from '../../shared/utils/tenant-conflict'
import type { TenantRegistryPortAdapter } from '../tenant-registry-conformance.types'
import { sound, type FullRegistry } from './tenant-wrong-store-tools'

/** A wrong registry as an adapter, so a registry without `create` can be given a `seed`. */
export interface HeldStateStore {
  readonly name: string
  readonly make: () => TenantRegistryPortAdapter
  /** At least one of these cases must fail, with a message that matches `message`. */
  readonly cases: readonly string[]
  readonly message: RegExp
}

/** The adapter of a registry that has `create`. */
const over = (registry: FullRegistry): TenantRegistryPortAdapter => ({ registry })

/** B1: a registry that another system writes, whose lookups report every tenant as active. */
function readOnlyAllActive(): TenantRegistryPortAdapter {
  const b = sound()
  const active = <T extends AuthTenant | null>(row: T): T =>
    row === null ? row : { ...row, status: 'active' }
  const registry: ITenantRegistry = {
    findById: async (id) => active(await b.findById(id)),
    findByHostLabel: async (label) => active(await b.findByHostLabel(label)),
    findByDomain: async (domain) => active(await b.findByDomain(domain))
  }
  return { registry, seed: async (row) => await b.create(row) }
}

/** B2: label and domain lookups that remember the first row they found and are never refreshed. */
function neverRefreshedLookups(): FullRegistry {
  const b = sound()
  const byLabel = new Map<string, AuthTenant>()
  const byDomain = new Map<string, AuthTenant>()
  const cached = async (
    cache: Map<string, AuthTenant>,
    key: string,
    find: () => Promise<AuthTenant | null>
  ): Promise<AuthTenant | null> => {
    const kept = cache.get(key.toLowerCase())
    if (kept !== undefined) return structuredClone(kept)
    const row = await find()
    if (row !== null) cache.set(key.toLowerCase(), structuredClone(row))
    return row
  }
  return {
    ...b,
    findByHostLabel: async (label) =>
      await cached(byLabel, label, async () => await b.findByHostLabel(label)),
    findByDomain: async (domain) =>
      await cached(byDomain, domain, async () => await b.findByDomain(domain))
  }
}

/** The fields of a stored row, as a mini registry keeps them. */
type Held = Map<string, AuthTenant>

/** A row the store hands out: its own lists and dates. */
const own = (row: AuthTenant): AuthTenant => ({
  ...row,
  domains: [...row.domains],
  metadata: { ...row.metadata },
  createdAt: new Date(row.createdAt.getTime()),
  suspendedAt: row.suspendedAt === null ? null : new Date(row.suspendedAt.getTime()),
  deletionScheduledFor:
    row.deletionScheduledFor === null ? null : new Date(row.deletionScheduledFor.getTime())
})

/** The page of a list over every held row, newest first, with a keyset cursor. */
function listOfHeld(held: AuthTenant[], params: ListTenantsParams): TenantPage {
  const position = positionOf(params.cursor)
  const prefix = params.search?.toLowerCase()
  const all = held
    .filter((row) => params.status === undefined || row.status === params.status)
    .filter(
      (row) =>
        prefix === undefined ||
        row.displayName.toLowerCase().startsWith(prefix) ||
        row.hostLabel?.toLowerCase().startsWith(prefix) === true
    )
    .sort((x, y) => y.createdAt.getTime() - x.createdAt.getTime() || (x.id < y.id ? 1 : -1))
    .filter(
      (row) =>
        position === null ||
        row.createdAt.getTime() < position.at ||
        (row.createdAt.getTime() === position.at && row.id < position.id)
    )
  const items = all.slice(0, params.limit).map(own)
  const last = items.at(-1)
  return {
    items,
    nextCursor:
      all.length > items.length && last !== undefined
        ? Buffer.from(JSON.stringify([last.createdAt.getTime(), last.id])).toString('base64url')
        : null
  }
}

/** A conflict check that skips every tenant in pending_deletion. */
function freeAmong(
  rows: Held
): (id: string | null, label: string | null, domains: readonly string[]) => void {
  const holder = (
    kind: 'hostLabel' | 'domain',
    value: string,
    except: string | null
  ): AuthTenant | undefined =>
    [...rows.values()].find(
      (row) =>
        row.id !== except &&
        row.status !== 'pending_deletion' &&
        (kind === 'hostLabel'
          ? row.hostLabel?.toLowerCase() === value.toLowerCase()
          : row.domains.some((d) => d.toLowerCase() === value.toLowerCase()))
    )
  const free = (id: string | null, label: string | null, domains: readonly string[]): void => {
    if (label !== null && holder('hostLabel', label, id) !== undefined)
      throw tenantConflict('hostLabel')
    if (domains.some((domain) => holder('domain', domain, id) !== undefined))
      throw tenantConflict('domain')
  }
  return free
}

/** B3: a registry that lets a tenant take a label or a domain that a pending_deletion tenant holds. */
function ignoringPendingHolders(): FullRegistry {
  const b = sound()
  const rows: Held = new Map()
  const free = freeAmong(rows)
  const find = (match: (row: AuthTenant) => boolean): AuthTenant | null => {
    const row = [...rows.values()].find(match)
    return row === undefined ? null : own(row)
  }
  return {
    ...b,
    create: async (input: NewAuthTenant) => {
      if (rows.has(input.id)) throw tenantConflict('id')
      free(null, input.hostLabel, input.domains)
      const row = own({ ...input, version: 1 })
      rows.set(row.id, row)
      return own(row)
    },
    update: async (id, version, patch: TenantPatch) => {
      const current = rows.get(id)
      if (current === undefined) return 'not_found'
      if (current.version !== version) return 'stale'
      const next = own({ ...current, ...definedOf(patch), version: version + 1 })
      free(id, next.hostLabel, next.domains)
      rows.set(id, next)
      return own(next)
    },
    findById: async (id) => find((row) => row.id === id),
    findByHostLabel: async (label) =>
      find((row) => row.hostLabel?.toLowerCase() === label.toLowerCase()),
    findByDomain: async (domain) =>
      find((row) => row.domains.some((d) => d.toLowerCase() === domain.toLowerCase())),
    list: async (params) => listOfHeld([...rows.values()], params),
    countByStatus: async () => {
      const counts = { ...(await b.countByStatus()) }
      for (const key of Object.keys(counts) as (keyof typeof counts)[]) counts[key] = 0
      for (const row of rows.values()) counts[row.status] += 1
      return counts
    }
  }
}

/** The position a keyset cursor names, or null for none or a malformed one. */
function positionOf(cursor: string | undefined): { at: number; id: string } | null {
  if (cursor === undefined) return null
  try {
    const [at, id] = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')) as unknown[]
    return typeof at === 'number' && typeof id === 'string' ? { at, id } : null
  } catch {
    return null
  }
}

/** The keys of a patch that it names. */
const definedOf = (patch: TenantPatch): TenantPatch =>
  Object.fromEntries(Object.entries(patch).filter(([, value]) => value !== undefined))

/** B4: a domain lookup that, finding nothing, answers the tenant whose label is the first label of the host. */
function domainFallsBackToLabel(dottedOnly = true): FullRegistry {
  const b = sound()
  return {
    ...b,
    findByDomain: async (domain) =>
      (await b.findByDomain(domain)) ??
      (!dottedOnly || domain.includes('.')
        ? await b.findByHostLabel(domain.split('.')[0] ?? domain)
        : null)
  }
}

/** B5: an update that skips its version guard when the patch holds only status fields. */
function unguardedStatusPatch(): FullRegistry {
  const b = sound()
  const statusKeys = new Set(['status', 'suspendedAt', 'deletionScheduledFor'])
  return {
    ...b,
    update: async (id, version, patch) => {
      const keys = Object.keys(definedOf(patch))
      const current = await b.findById(id)
      const only = keys.length > 0 && keys.every((key) => statusKeys.has(key))
      return await b.update(id, only && current !== null ? current.version : version, patch)
    }
  }
}

/** B6: an update whose id matches a stored id that differs only by letter case or surrounding white space. */
function looseUpdateId(): FullRegistry {
  const b = sound()
  const stored = async (id: string): Promise<string> => {
    const wanted = id.trim().toLowerCase()
    const page = await b.list({ limit: 100 })
    return page.items.find((row) => row.id.trim().toLowerCase() === wanted)?.id ?? id
  }
  return {
    ...b,
    update: async (id, version, patch) =>
      (await b.findById(id)) === null
        ? await b.update(await stored(id), version, patch)
        : await b.update(id, version, patch)
  }
}

/** B7: an update whose domains are added to the held ones, and that drops a change of metadata values only. */
function mergingUpdate(): FullRegistry {
  const b = sound()
  return {
    ...b,
    update: async (id, version, patch) => {
      const current = await b.findById(id)
      if (current === null) return 'not_found'
      const sameKeys = (next: Record<string, string>): boolean =>
        Object.keys(next).sort().join('\u0000') ===
        Object.keys(current.metadata).sort().join('\u0000')
      const { domains, metadata, ...rest } = patch
      return await b.update(id, version, {
        ...rest,
        ...(domains === undefined
          ? {}
          : {
              domains: domains.some((d) => current.domains.includes(d))
                ? [...new Set([...current.domains, ...domains])]
                : domains
            }),
        ...(metadata === undefined || sameKeys(metadata) ? {} : { metadata })
      })
    }
  }
}

/** B8: a create that, when it loses a race, leaves its own bare row stored. */
function loserStaysStored(): FullRegistry {
  const b = sound()
  let inflight = 0
  let overlapped = false
  return {
    ...b,
    create: async (input) => {
      if (inflight > 0) overlapped = true
      inflight += 1
      try {
        await Promise.resolve()
        return await b.create(input)
      } catch (error) {
        if (overlapped)
          await b.create({ ...input, hostLabel: null, domains: [] }).catch(() => undefined)
        throw error
      } finally {
        inflight -= 1
        if (inflight === 0) overlapped = false
      }
    }
  }
}

/** B9: a list by status, without a search, whose second page no longer filters by that status. */
function statusEndsWithFirstPage(): FullRegistry {
  const b = sound()
  return {
    ...b,
    list: async (params) => {
      const next =
        params.cursor !== undefined && params.search === undefined
          ? { ...params, status: undefined }
          : params
      const { status: _dropped, ...unfiltered } = next
      return await b.list(next.status === undefined ? unfiltered : next)
    }
  }
}

/** The wrong registries of the fourth audit. */
export const wrongHeldState: readonly HeldStateStore[] = [
  {
    name: 'a read-only registry that reports every tenant as active',
    make: readOnlyAllActive,
    cases: ['state.sequence', 'read.every-status'],
    message: /expected .*received|differs in/
  },
  {
    name: 'a lookup of a label or a domain that is never refreshed after a write',
    make: () => over(neverRefreshedLookups()),
    cases: ['state.sequence'],
    message: /expected .*received/
  },
  {
    name: 'a registry whose uniqueness ignores a pending_deletion holder',
    make: () => over(ignoringPendingHolders()),
    cases: ['state.sequence'],
    message: /expected .*received/
  },
  {
    name: 'a domain lookup that falls back to the first label of the host',
    make: () => over(domainFallsBackToLabel()),
    cases: ['state.sequence', 'read.near-miss.domain'],
    message: /expected .*received|must answer null/
  },
  {
    name: 'a domain lookup that falls back to the first label of any text',
    make: () => over(domainFallsBackToLabel(false)),
    cases: ['read.find-by-domain.not-a-label', 'state.sequence'],
    message: /expected .*received|label/
  },
  {
    name: 'an update that skips the version guard when the patch holds only status fields',
    make: () => over(unguardedStatusPatch()),
    cases: ['state.sequence'],
    message: /expected .*received/
  },
  {
    name: 'an id that matches by letter case and white space',
    make: () => over(looseUpdateId()),
    cases: ['state.sequence'],
    message: /expected .*received/
  },
  {
    name: 'an update that adds the domains of a patch to the held ones and drops a change of metadata values',
    make: () => over(mergingUpdate()),
    cases: ['state.sequence'],
    message: /expected .*received/
  },
  {
    name: 'a create that leaves the bare row of the loser of a race stored',
    make: () => over(loserStaysStored()),
    cases: ['write.create.concurrent.host-label', 'write.create.concurrent.domain'],
    message: /must leave its id, label and domains free/
  },
  {
    name: 'a list by status without a search that ends its filter with the first page',
    make: () => over(statusEndsWithFirstPage()),
    cases: ['list.no-search.status-pages'],
    message: /keep the status on every page/
  }
]

/** Whether a row keeps the port's rule: `deletionScheduledFor` is set exactly when the status is pending_deletion. */
const validRow = (row: Pick<AuthTenant, 'status' | 'deletionScheduledFor'>): boolean =>
  (row.status === 'pending_deletion') === (row.deletionScheduledFor !== null)

/** A sound registry whose store enforces the deletion rule with a CHECK: a row that breaks it is refused. */
export function deletionChecked(): FullRegistry {
  const b = sound()
  return {
    ...b,
    create: async (input) => {
      if (!validRow(input)) throw new Error('check violation: deletion_scheduled_for')
      return await b.create(input)
    },
    update: async (id, version, patch) => {
      const current = await b.findById(id)
      if (current === null || current.version !== version) return await b.update(id, version, patch)
      if (!validRow({ ...current, ...definedOf(patch) }))
        throw new Error('check violation: deletion_scheduled_for')
      return await b.update(id, version, patch)
    }
  }
}

/** A sound registry another system writes: lookups and a `seed`, with no `create`, `update` or list. */
export function readOnlySound(): TenantRegistryPortAdapter {
  const b = sound()
  return {
    registry: {
      findById: b.findById,
      findByHostLabel: b.findByHostLabel,
      findByDomain: b.findByDomain
    },
    seed: async (row) => await b.create(row)
  }
}

/** A sound registry with a `seed` and an `update`, and no `create`. */
export function seedAndUpdateSound(): TenantRegistryPortAdapter {
  const b = sound()
  return {
    registry: {
      findById: b.findById,
      findByHostLabel: b.findByHostLabel,
      findByDomain: b.findByDomain,
      update: b.update,
      list: b.list,
      countByStatus: b.countByStatus
    },
    seed: async (row) => await b.create(row)
  }
}

/** A sound registry with `create` and no `update`. */
export function createOnlySound(): TenantRegistryPortAdapter {
  const { update: _update, ...rest } = sound()
  return { registry: rest }
}
