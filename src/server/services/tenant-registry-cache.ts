/**
 * @fileoverview The shared cache in front of the tenant registry, for the fields the gate reads.
 *
 * A lookup reads the entry with one GET and, on a miss, reads the store and fills the entry with
 * `SET NX EX`. A name entry (a label or a domain) holds only the owning id and is checked against
 * the id entry on every hit; when the cached owner row no longer holds the name, the store is read
 * by that name instead. The owner's row itself is believed until its entry ages out. A write made
 * through the library overwrites the tenant's entries at once (the id entry first, then the label
 * and each domain), so a lookup that follows it reads the written row. The id entry is written with
 * its version checked, so two writers that cross end on the newer row whichever finishes last,
 * except that a create replaces the entry whatever it holds, so a create that finishes last puts its
 * version back. A change made to the store by anything else, a rename or a release included, and a
 * tenant re-created outside the library under an id whose higher version is still cached, are seen
 * after at most `cacheTtlSeconds`, plus the time of a store read already in flight, up to
 * {@link TENANT_STORE_DEADLINE_MS}: that read may fill an entry from the row it started with.
 * Nothing is ever deleted; an entry ages out after `cacheTtlSeconds`, and `0` turns the cache off.
 *
 * @layer Services
 */

import { TENANT_STATUSES, type TenantStatus } from '../../shared/constants/tenant-statuses'
import { sha256 } from '../crypto/secure-token'
import { AUTH_ERROR_CODES } from '../errors/auth-error-codes'
import { AuthException } from '../errors/auth-exception'
import type { AuthTenant, ITenantRegistry } from '../interfaces/tenant-registry.interface'
import type { AuthRedisService } from '../redis/auth-redis.service'
import { writeUnlessNewer } from '../redis/tenant-entry.script'
import { checked, pinned, withDeadline } from '../utils/settle'

/** How long one store read may take before the registry counts as unavailable, in milliseconds. */
export const TENANT_STORE_DEADLINE_MS = 3_000

/** The fields of a tenant the gate reads; nothing else is cached. */
export interface GateTenant {
  readonly id: string
  readonly status: TenantStatus
  readonly version: number
  readonly hostLabel: string | null
  readonly domains: readonly string[]
  readonly deletionScheduledFor: Date | null
}

type Kind = 'id' | 'label' | 'domain'

/** What an entry holds: a row, the owner of a name, or the fact that nothing was found. */
type Entry =
  | { readonly t: 'row'; readonly row: GateTenant }
  | { readonly t: 'owner'; readonly id: string }
  | { readonly t: 'absent' }

interface RowWire {
  readonly id: string
  readonly status: TenantStatus
  readonly version: number
  readonly hostLabel: string | null
  readonly domains: readonly string[]
  readonly deletionScheduledFor: string | null
}

/**
 * Narrows a registry row to the cached fields.
 *
 * @param tenant - The row the store returned.
 * @returns The fields the gate reads.
 */
export function toGateTenant(tenant: AuthTenant): GateTenant {
  return {
    id: tenant.id,
    status: tenant.status,
    version: tenant.version,
    hostLabel: tenant.hostLabel,
    domains: [...tenant.domains],
    deletionScheduledFor: tenant.deletionScheduledFor
  }
}

function encode(entry: Entry): string {
  if (entry.t !== 'row') return JSON.stringify(entry)
  const { deletionScheduledFor, ...rest } = entry.row
  const wire: RowWire = {
    ...rest,
    deletionScheduledFor: deletionScheduledFor === null ? null : deletionScheduledFor.toISOString()
  }
  return JSON.stringify({ t: 'row', row: wire })
}

function isRowWire(value: unknown): value is RowWire {
  if (value === null || value === undefined) return false
  const row = value as Record<string, unknown>
  return (
    typeof row['id'] === 'string' &&
    typeof row['status'] === 'string' &&
    (TENANT_STATUSES as readonly string[]).includes(row['status']) &&
    Number.isInteger(row['version']) &&
    (row['hostLabel'] === null || typeof row['hostLabel'] === 'string') &&
    Array.isArray(row['domains']) &&
    row['domains'].every((domain) => typeof domain === 'string') &&
    (row['deletionScheduledFor'] === null || typeof row['deletionScheduledFor'] === 'string')
  )
}

/** Reads an entry back; anything that is not exactly what `encode` wrote is a miss. */
function decode(raw: string | null): Entry | null {
  if (raw === null) return null
  let value: unknown
  try {
    value = JSON.parse(raw)
  } catch {
    return null
  }
  if (value === null) return null
  const entry = value as { t?: unknown; id?: unknown; row?: unknown }
  if (entry.t === 'absent') return { t: 'absent' }
  if (entry.t === 'owner' && typeof entry.id === 'string') return { t: 'owner', id: entry.id }
  if (entry.t === 'row' && isRowWire(entry.row)) {
    const { deletionScheduledFor, ...rest } = entry.row
    const due = deletionScheduledFor === null ? null : new Date(deletionScheduledFor)
    if (due !== null && Number.isNaN(due.getTime())) return null
    return { t: 'row', row: { ...rest, deletionScheduledFor: due } }
  }
  return null
}

/** Lets an `AuthException` through and turns anything else (a cache failure) into the 503. */
function asUnavailable(error: unknown): never {
  if (error instanceof AuthException) throw error
  throw new AuthException(AUTH_ERROR_CODES.TENANT_REGISTRY_UNAVAILABLE)
}

/**
 * Cached lookups of a tenant by id, host label and custom domain.
 *
 * A registry failure of any kind, including a store call that outlasts
 * {@link TENANT_STORE_DEADLINE_MS}, and a cache failure that is not already an `AuthException`
 * surface as `auth.tenant_registry_unavailable`. An `AuthException` from the cache, such as
 * `auth.service_unavailable` from a Redis outage, keeps its own code here; `assertUsable` maps it
 * to the registry code.
 */
export class TenantRegistryCache {
  constructor(
    private readonly registry: ITenantRegistry,
    private readonly redis: AuthRedisService,
    private readonly ttlSeconds: number
  ) {}

  /**
   * Finds a tenant by id.
   *
   * @param id - The tenant id, exactly as the host's resolver decided it.
   * @returns The cached fields, or `null` when no tenant has that id.
   * @throws {AuthException} `auth.tenant_registry_unavailable` when the store cannot answer.
   */
  async findById(id: string): Promise<GateTenant | null> {
    try {
      // A host resolver can hand back `undefined` behind a type assertion, and a registry may drop an
      // undefined filter and answer some row; the id is refused before any cache or registry read.
      if (typeof id !== 'string')
        throw new AuthException(AUTH_ERROR_CODES.TENANT_REGISTRY_UNAVAILABLE)
      return checked(await pinned(this.lookup('id', id, (key) => this.registry.findById(key), id)))
    } catch (error) {
      return asUnavailable(error)
    }
  }

  /**
   * Finds the tenant that owns a host label.
   *
   * @param label - A normalised host label.
   * @returns The cached fields, or `null` when no tenant owns the label.
   * @throws {AuthException} `auth.tenant_registry_unavailable` when the store cannot answer.
   */
  async findByHostLabel(label: string): Promise<GateTenant | null> {
    try {
      return checked(
        await pinned(
          this.lookupOwner(
            'label',
            label,
            (key) => this.registry.findByHostLabel(key),
            (row) => row.hostLabel === label
          )
        )
      )
    } catch (error) {
      return asUnavailable(error)
    }
  }

  /**
   * Finds the tenant that owns a custom domain.
   *
   * @param domain - A normalised host name.
   * @returns The cached fields, or `null` when no tenant owns the domain.
   * @throws {AuthException} `auth.tenant_registry_unavailable` when the store cannot answer.
   */
  async findByDomain(domain: string): Promise<GateTenant | null> {
    try {
      return checked(
        await pinned(
          this.lookupOwner(
            'domain',
            domain,
            (key) => this.registry.findByDomain(key),
            (row) => row.domains.includes(domain)
          )
        )
      )
    } catch (error) {
      return asUnavailable(error)
    }
  }

  /**
   * Overwrites the entries of a tenant the library has just written: its id entry first, then its
   * host label and each of its domains. A cached "absent" for any of them is replaced, so a tenant
   * that was created is found on the next lookup. Writes nothing when `cacheTtlSeconds` is `0`.
   *
   * A created tenant overwrites its id entry whatever it holds: a host may remove a tenant and create
   * it again with the same id at version 1. Any other write leaves a row with a higher version in
   * place, so two writers that cross end on the newer row; that skip is a success. A create is the
   * exception: if a later write of the same tenant (a suspend at version 2, say) reaches the cache
   * before the create's own cache step finishes, the create then puts version 1, `active`, back, and
   * that stays for up to `cacheTtlSeconds`. Name entries are always written: they are checked against
   * the id entry on every read.
   *
   * @param tenant - The row the registry returned for the write.
   * @param created - `true` for the write that created the tenant.
   * @throws {AuthException} `auth.tenant_registry_unavailable` when the cache cannot be written; the
   *   entries written before the failure stay and the registry write stands. A repeated create answers a
   *   collision on `id`; any other write is completed by a repeat that reaches the registry again.
   */
  async remember(tenant: AuthTenant, created = false): Promise<void> {
    if (this.ttlSeconds === 0) return
    try {
      const row = toGateTenant(tenant)
      const key = this.cacheKey('id', row.id)
      const value = encode({ t: 'row', row })
      if (created) await pinned(this.overwrite('id', row.id, { t: 'row', row }))
      else await pinned(writeUnlessNewer(this.redis, key, value, row.version, this.ttlSeconds))
      const names: [Kind, string][] = [
        ...(row.hostLabel === null ? [] : [['label', row.hostLabel] as [Kind, string]]),
        ...row.domains.map((domain): [Kind, string] => ['domain', domain])
      ]
      for (const [kind, value] of names) {
        await pinned(this.overwrite(kind, value, { t: 'owner', id: row.id }))
      }
    } catch (error) {
      asUnavailable(error)
    }
  }

  private async overwrite(kind: Kind, value: string, entry: Entry): Promise<void> {
    await pinned(this.redis.set(this.cacheKey(kind, value), encode(entry), this.ttlSeconds))
  }

  private cacheKey(kind: Kind, value: string): string {
    return `tn:${kind}:${sha256(value)}`
  }

  /** A name entry names its owner; the owner's own entry is believed only while it still holds the name. */
  private async lookupOwner(
    kind: 'label' | 'domain',
    value: string,
    read: (key: string) => Promise<AuthTenant | null>,
    holds: (row: GateTenant) => boolean
  ): Promise<GateTenant | null> {
    if (this.ttlSeconds === 0) {
      const direct = await pinned(this.fromStore(read, value))
      return checked(direct !== null && holds(direct) ? direct : null)
    }
    const cached = decode(await pinned(this.redis.get(this.cacheKey(kind, value))))
    if (cached?.t === 'absent') return null
    if (cached?.t === 'owner') {
      const owner = await pinned(this.findById(cached.id))
      if (owner !== null && holds(owner)) return checked(owner)
    }
    const found = await pinned(this.fromStore(read, value))
    if (found === null || !holds(found)) {
      await pinned(this.fill(kind, value, { t: 'absent' }))
      return null
    }
    await pinned(this.fill('id', found.id, { t: 'row', row: found }))
    await pinned(this.fill(kind, value, { t: 'owner', id: found.id }))
    return checked(found)
  }

  private async lookup(
    kind: 'id',
    value: string,
    read: (key: string) => Promise<AuthTenant | null>,
    expectId: string
  ): Promise<GateTenant | null> {
    if (this.ttlSeconds === 0) return checked(await pinned(this.fromStore(read, value, expectId)))
    const cached = decode(await pinned(this.redis.get(this.cacheKey(kind, value))))
    if (cached?.t === 'absent') return null
    if (cached?.t === 'row') return checked(cached.row)
    const found = await pinned(this.fromStore(read, value, expectId))
    await pinned(
      this.fill(kind, value, found === null ? { t: 'absent' } : { t: 'row', row: found })
    )
    return checked(found)
  }

  private async fromStore(
    read: (key: string) => Promise<AuthTenant | null>,
    value: string,
    expectId?: string
  ): Promise<GateTenant | null> {
    const settled = await pinned(withDeadline(() => read(value), TENANT_STORE_DEADLINE_MS))
    try {
      const row = settled.value
      if (row !== null && expectId !== undefined && row.id !== expectId)
        throw new AuthException(AUTH_ERROR_CODES.TENANT_REGISTRY_UNAVAILABLE)
      // A status the library does not know is a row it cannot judge: it is no answer, and it is never cached.
      if (row !== null && !(TENANT_STATUSES as readonly string[]).includes(row.status))
        throw new AuthException(AUTH_ERROR_CODES.TENANT_REGISTRY_UNAVAILABLE)
      return checked(row === null ? null : toGateTenant(row))
    } catch {
      throw new AuthException(AUTH_ERROR_CODES.TENANT_REGISTRY_UNAVAILABLE)
    }
  }

  /**
   * Reads one tenant from the registry itself, past the cache. It sets no deadline and lets the
   * registry's rejection through, so the caller bounds the read and handles its failure.
   *
   * @param id - The tenant id.
   * @returns The row the registry holds, or `null`.
   */
  readStore(id: string): Promise<AuthTenant | null> {
    return this.registry.findById(id)
  }

  private async fill(kind: Kind, value: string, entry: Entry): Promise<void> {
    await pinned(this.redis.setIfAbsent(this.cacheKey(kind, value), encode(entry), this.ttlSeconds))
  }
}
