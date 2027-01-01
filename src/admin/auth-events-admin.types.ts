/**
 * @fileoverview What an operator console reads from the authentication event log: the parameters of a read, the row it
 * shows and the configuration it reports.
 *
 * @layer Admin
 */

import type { AuthEventPlane, AuthEventType, AuthEventVia } from '@bymax-one/nest-auth'

/**
 * One event as the console shows it. The address is never returned: `ipMasked` names the network and `ipHandle`
 * tells two rows of one address apart.
 */
export interface AuthEventView {
  /** The event's id. */
  id: string
  /** When it happened, an ISO-8601 instant. */
  at: string
  /** What happened. */
  type: AuthEventType
  /** The plane the event belongs to. */
  plane: AuthEventPlane
  /** The account, or `null` when the event names none. */
  userId: string | null
  /** The address as login normalizes it, in full; `null` when the host stores none (`storeEmail: 'none'`) or the event has none. */
  email: string | null
  /** A reason of the type's closed vocabulary, or `null`. */
  reason: string | null
  /**
   * The network of the address: `203.0.113.x` for IPv4, a prefix for IPv6, `unknown` when the event has no usable
   * address.
   */
  ipMasked: string
  /**
   * A stable, non-reversible handle for "same address" grouping: the HMAC of the address the store holds, under the key
   * derived from `identifierKey`. With `storeIp: 'masked'` the store holds the network, so the handle groups by network;
   * rows with no address (`unknown`) all share one handle, so read `ipMasked` first.
   */
  ipHandle: string
  /** The user agent, cleaned when recorded. */
  userAgent: string
  /** The session family the event belongs to, or `null`. */
  sessionFamily: string | null
  /** How the account authenticated, when the event says. */
  via: AuthEventVia | null
}

/**
 * One event of a read across tenants: the view of {@link AuthEventView} and the tenant the event belongs to. A platform
 * plane event belongs to no tenant and carries the empty string.
 */
export interface AuthEventViewAcrossTenants extends AuthEventView {
  /** The tenant the event belongs to; the empty string for the platform plane. */
  tenantId: string
}

/** One page of events, newest first. */
export interface AuthEventsPage<View extends AuthEventView = AuthEventView> {
  /** The events of the page. A store row outside what was asked is left out, so a page can hold fewer than `limit` rows. */
  items: View[]
  /** The cursor of the next page, or `null` after the last one. */
  nextCursor: string | null
}

/**
 * The parameters of a read of one tenant's events.
 *
 * A caller paging through results keeps the same `from` and `to` on every page: a cursor is bound to the query, so a
 * moving `to` restarts at the first page.
 */
export interface ListAuthEventsInput {
  /** The tenant to read. A dashboard actor may read only their own. */
  tenantId: string
  /** The first instant, inclusive: an ISO-8601 string with a `Z` offset. */
  from: string
  /** The last instant, exclusive. `to - from` is at most `maxWindowMs`, and `from` is before `to`. */
  to: string
  /** Only these types: at most one of each, from the vocabulary. */
  types?: readonly AuthEventType[]
  /** Only these reasons; each must belong to at least one requested type, or to any type when `types` is absent. */
  reasons?: readonly string[]
  /** Only this account: 1 to 128 characters. */
  userId?: string
  /** Only this address, compared after the library's normalization; never a pattern. With `storeEmail: 'none'` it matches nothing. */
  email?: string
  /**
   * Only this address, compared with the stored form: an address under `storeIp: 'full'`, the network under `'masked'`
   * (an address is reduced to its network before the store is asked). After a switch from `'full'` to `'masked'` the masked
   * filter does not match rows stored in full. `unknown` is refused. A caller who may filter by `ip` can confirm a guessed
   * address: under `storeIp: 'full'` the last octet behind `ipMasked` is found by trying 256 values, and `storeIp: 'masked'`
   * prevents it.
   */
  ip?: string
  /** Only this session family. */
  sessionFamily?: string
  /** Only this plane. */
  plane?: AuthEventPlane
  /** The `nextCursor` of the previous page. A cursor of another query restarts at the first page. */
  cursor?: string
  /** How many rows at most: 1 to `maxLimit`; absent means `defaultLimit`. A larger value is refused. */
  limit?: number
}

/**
 * The parameters of a read across tenants: those of {@link ListAuthEventsInput} with a list of tenants in place of one.
 * Only a platform actor may make it.
 */
export interface ListAuthEventsAcrossTenantsInput extends Omit<ListAuthEventsInput, 'tenantId'> {
  /**
   * Only these tenants: one to 50 distinct ids of 1 to 128 characters. Absent, or `undefined`, means every tenant and the
   * platform plane, so a host that derives the list from its own data must refuse when that list is missing.
   * A read that names tenants never returns an event of another one.
   */
  tenantIds?: readonly string[]
}

/**
 * The parameters of a count of one tenant's events. The window is bound as in {@link ListAuthEventsInput}.
 */
export interface CountAuthEventsInput {
  /**
   * The tenant to count. A dashboard actor may count only their own. `''` is the platform plane, which no tenant owns, and
   * only a platform actor may count it.
   */
  tenantId: string
  /** The first instant, inclusive: an ISO-8601 string with a `Z` offset. */
  from: string
  /** The last instant, exclusive. `to - from` is at most `maxWindowMs`, and `from` is before `to`. */
  to: string
  /** Only these types: at most one of each, from the vocabulary. */
  types?: readonly AuthEventType[]
}

/** The parameters of a count across tenants: those of {@link CountAuthEventsInput} with a list of tenants. */
export interface CountAuthEventsAcrossTenantsInput extends Omit<CountAuthEventsInput, 'tenantId'> {
  /** Only these tenants: one to 50 distinct ids. Absent means every tenant and the platform plane. */
  tenantIds?: readonly string[]
}

/**
 * The parameters of a count of addresses. `types` defaults to `login_failed` and `lockout`, among the types the host
 * records.
 */
export interface CountAuthEventsByIpInput extends CountAuthEventsInput {
  /** How many addresses to show: 1 to 50; absent means 10. */
  topN?: number
}

/** The parameters of a count of addresses across tenants. */
export interface CountAuthEventsByIpAcrossTenantsInput extends CountAuthEventsAcrossTenantsInput {
  /** How many addresses to show: 1 to 50; absent means 10. */
  topN?: number
}

/** One row of a count by reason. */
export interface AuthEventReasonCountView {
  /** The type of the events counted. */
  type: AuthEventType
  /** Their reason, or `null` for a type that carries none. */
  reason: string | null
  /** How many events. */
  count: number
}

/** A count by reason. */
export interface AuthEventReasonCounts {
  /** One row for each type and reason that has events, in the order the store answered. */
  items: AuthEventReasonCountView[]
}

/**
 * One row of a count by address. The address is never returned: `ipMasked` names the network and `ipHandle` tells two
 * addresses that mask alike apart.
 */
export interface AuthEventIpCountView {
  /** The network of the address, as in {@link AuthEventView.ipMasked}. */
  ipMasked: string
  /** A stable, non-reversible handle of the address the store holds, as in {@link AuthEventView.ipHandle}. */
  ipHandle: string
  /** How many events the address has. */
  count: number
  /**
   * How many distinct accounts those events name. An account is its plane, tenant and user id together, never a bare
   * user id: the same id in two tenants, or on two planes, is two accounts.
   */
  distinctAccounts: number
}

/** A count by address. */
export interface AuthEventIpCounts {
  /** The busiest addresses first, at most `topN`. */
  items: AuthEventIpCountView[]
  /** `false` when the store held more addresses than `topN`, so the list is a cut of the whole. */
  isComplete: boolean
}

/** What {@link AuthEventsAdminService.describeConfig} reports. */
export interface AuthEventsConfig {
  /** An event repository is bound and `events.enabled` is on. */
  isStoreConfigured: boolean
  /** One bounded read of the store answered. `false` with no store, or when the read failed or timed out. */
  isStoreReachable: boolean
  /** The types the host records. */
  types: AuthEventType[]
  /** The reasons of each type of the vocabulary. */
  reasons: Record<AuthEventType, string[]>
  /** The widest window of one read, in milliseconds. */
  maxWindowMs: number
  /** The most rows of one page. */
  maxLimit: number
  /** The page size when `limit` is absent. */
  defaultLimit: number
  /** How long the store may take to answer a read, in milliseconds. */
  timeoutMs: number
  /** How long the host keeps events, in days. Declared by the host and not enforced by the library. */
  retentionDays: number
  /** The most rows one export returns. */
  maxExportRows: number
}

/** The parameters of a purge of one tenant's events. */
export interface PurgeAuthEventsInput {
  /** The tenant to purge; `''` is the platform plane, which no tenant owns. */
  tenantId: string
  /** An ISO-8601 instant, not in the future: the events older than it are deleted. */
  before: string
  /** The most events to delete: 1 to 10,000. Call again for the rest. */
  limit: number
}

/** The parameters of a purge across every tenant and the platform plane. */
export interface PurgeAuthEventsAcrossTenantsInput {
  /** An ISO-8601 instant, not in the future: the events older than it are deleted. */
  before: string
  /** The most events to delete: 1 to 10,000. Call again for the rest. */
  limit: number
}

/** What a purge did. */
export interface PurgeAuthEventsResult {
  /** How many events were deleted. */
  deleted: number
  /**
   * `true` when fewer than `limit` went, so no event older than `before` remains in the scope. This follows from the port's
   * rule that `purge` deletes as many as `limit` allows; a store that stops short of it breaks the reading.
   */
  isComplete: boolean
}

/**
 * The parameters of an export of one tenant's events: those of {@link ListAuthEventsInput} without a page, since an export
 * owns its paging, and a signal that ends it.
 */
export interface ExportAuthEventsInput extends Omit<ListAuthEventsInput, 'cursor' | 'limit'> {
  /** Ends the export when aborted: the iterator then throws the signal's reason, and the audit trail records it as failed. */
  signal?: AbortSignal
}

/** What an export returns once it has yielded its last row. */
export interface AuthEventsExportResult {
  /** How many rows were yielded. */
  rows: number
  /** Whether more events matched than `events.maxExportRows` allowed. */
  truncated: boolean
}
