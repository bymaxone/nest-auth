/**
 * @fileoverview Optional persistence port for the tenant registry.
 *
 * The registry answers whether a tenant, the value a resolver returns and accounts carry, may be used.
 * It is a port of its own, supplied by the host like the user repository, so a host that registers no
 * tenants implements nothing and nothing changes for it.
 *
 * @layer Interface
 */

import type { TenantStatus } from '../../shared/constants/tenant-statuses'

/** A registered tenant. */
export interface AuthTenant {
  /** The value the resolver returns and the accounts carry. 1 to 128 characters. Immutable. */
  readonly id: string
  /**
   * The tenant's subdomain: one DNS label, lower case, 3 to 63 characters of `a-z 0-9 -`, no leading or
   * trailing hyphen, not starting with `xn--` (`TenantAdminService` refuses such a label). Unique across
   * tenants. `null` for a tenant reached only through custom domains; tenants
   * with no label never collide with each other.
   */
  readonly hostLabel: string | null
  /**
   * Full host names the tenant owns, lower case, at most 10. Each is unique across tenants, compared
   * case-insensitively. A domain under the deployment's own base domain can name the same host as
   * another tenant's `hostLabel`; the port cannot see that, so the caller must refuse it.
   */
  readonly domains: readonly string[]
  /** The name an operator sees, 1 to 128 characters after trimming. */
  readonly displayName: string
  /** The lifecycle status. */
  readonly status: TenantStatus
  /** When the tenant was registered. */
  readonly createdAt: Date
  /**
   * When the tenant was suspended: `null` unless it is suspended, or pending deletion after being
   * suspended. Resuming clears it, and cancelling a deletion relies on that.
   */
  readonly suspendedAt: Date | null
  /** When a scheduled deletion becomes due. Set exactly when `status` is `'pending_deletion'`. */
  readonly deletionScheduledFor: Date | null
  /** At most 20 keys, key 1 to 64 characters, value at most 512. Opaque to the library. */
  readonly metadata: Readonly<Record<string, string>>
  /** Starts at 1 and grows by exactly 1 on every write. It guards concurrent edits. */
  readonly version: number
}

/** What `create` stores: a tenant before the registry has given it a version. */
export type NewAuthTenant = Omit<AuthTenant, 'version'>

/**
 * The fields `update` may change. A key that is absent is left alone; `id` is immutable and has no key.
 * A registry stores the status fields as given; the caller decides them together. Instants keep their
 * milliseconds: a value read back is the one written.
 */
export interface TenantPatch {
  /** The new display name. */
  displayName?: string
  /** The new subdomain label, or `null` to give it up. It may not start with `xn--`. */
  hostLabel?: string | null
  /** The new complete list of domains; it replaces the old one. */
  domains?: readonly string[]
  /** The new complete metadata; it replaces the old one. */
  metadata?: Readonly<Record<string, string>>
  /** The new status. */
  status?: TenantStatus
  /** The new suspension instant. */
  suspendedAt?: Date | null
  /** The new deletion instant. */
  deletionScheduledFor?: Date | null
}

/** The filters and the page `list` takes. */
export interface ListTenantsParams {
  /** Only tenants in this status. */
  status?: TenantStatus
  /** Case-insensitive prefix of `hostLabel` or `displayName`. 1 to 63 characters. */
  search?: string
  /**
   * The `nextCursor` of the previous page. Opaque. A cursor that does not decode restarts from the first
   * page. No cursor ever widens the scope: the status and search filters apply to every page.
   */
  cursor?: string
  /** 1 to 100. */
  limit: number
}

/** One page of tenants. */
export interface TenantPage {
  /**
   * Rows in `(createdAt DESC, id DESC)` order. Ids are ordered by the store's own order, which must be
   * total, so two distinct ids never tie. A page that has a next page holds exactly `limit` rows.
   */
  items: AuthTenant[]
  /**
   * The cursor of the next page, `null` on the last. The page that holds the last matching row has no
   * cursor, so an empty page appears only when nothing matches.
   */
  nextCursor: string | null
}

/** How `update` ends when it does not return the new row. */
export type TenantUpdateFailure = 'not_found' | 'stale'

/**
 * The tenant registry the host provides under `BYMAX_AUTH_TENANT_REGISTRY`.
 *
 * The three lookups are required. `create` and `update` are optional for a registry another system
 * writes; a caller must refuse an operator write when they are absent. `list` and `countByStatus` are
 * optional for the same reason. A row a call returns is the caller's own: changing it does not change the
 * stored one. The returned row is a mutable copy, never a frozen one; the conformance kit checks this through
 * the lookups, and through the writes of a registry that implements `create`. A lookup answers `null` for any text that matches no tenant, text
 * that is not a valid label, host name or id included, and does not throw for it.
 */
export interface ITenantRegistry {
  /**
   * Reads one tenant by primary key. It runs on credential flows, so it must be an indexed lookup.
   *
   * @param id - The tenant id, compared exactly.
   * @returns The row, or `null` when none has this id.
   */
  findById(id: string): Promise<AuthTenant | null>

  /**
   * Reads the tenant that owns a subdomain label.
   *
   * @param label - A lower-case DNS label.
   * @returns The row, or `null`.
   */
  findByHostLabel(label: string): Promise<AuthTenant | null>

  /**
   * Reads the tenant that owns a full host name. Only a domain a tenant lists answers; a host that is
   * only another tenant's label gives `null`.
   *
   * @param domain - A lower-case host name without port.
   * @returns The row, or `null`.
   */
  findByDomain(domain: string): Promise<AuthTenant | null>

  /**
   * Inserts a tenant with version 1.
   *
   * The unique constraints decide a collision, not a read before the write, so two concurrent creates
   * cannot both succeed, and a collision leaves nothing stored. Domains are unique case-insensitively. A registry may refuse a domain
   * that is not lower case, with any rejection, and then it stores nothing.
   *
   * @param row - The tenant to store.
   * @returns The stored row.
   * @throws A `TenantConflictError` (built with `tenantConflict`) naming `id`, `hostLabel` or `domain`.
   */
  create?(row: NewAuthTenant): Promise<AuthTenant>

  /**
   * Applies a patch when the stored version equals `expectedVersion`, in one atomic write.
   *
   * A write that applies bumps `version` by exactly 1. A label or domain the patch gives up is free for
   * another tenant from the moment the write is visible. The unique constraints decide a collision, as
   * in `create`, so two updates that take one free label or domain cannot both apply, and domains are
   * compared case-insensitively here too. A patch that repeats a value the tenant already holds is not a
   * collision.
   *
   * @param id - The tenant to change.
   * @param expectedVersion - The version the caller read.
   * @param patch - The fields to change.
   * @returns The new row, `'not_found'` for no such tenant, or `'stale'` when the version differs; in
   *   both of those nothing is written.
   * @throws A `TenantConflictError` when the patch takes a label or domain another tenant holds;
   *   nothing is written and the version does not move.
   */
  update?(
    id: string,
    expectedVersion: number,
    patch: TenantPatch
  ): Promise<AuthTenant | TenantUpdateFailure>

  /**
   * Lists tenants by keyset on `(createdAt DESC, id DESC)`.
   *
   * @param params - The filters and the page.
   * @returns One page.
   */
  list?(params: ListTenantsParams): Promise<TenantPage>

  /**
   * Counts tenants by status.
   *
   * @returns A count for each of the three statuses, `0` for one with no tenant.
   */
  countByStatus?(): Promise<Record<TenantStatus, number>>
}
