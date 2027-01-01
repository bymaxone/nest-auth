/**
 * @fileoverview The authentication event port: where the library appends what happened and where the
 * administrative reads find it again.
 *
 * The port is optional. Providing it under `BYMAX_AUTH_EVENT_REPOSITORY` and setting
 * `events.enabled: true` makes the library append one record for each authentication event; without
 * both, nothing is recorded and the administrative reads answer `auth.feature_not_configured`.
 *
 * @layer Interface
 */

import type { AuthEventType, AuthEventVia } from '../constants/auth-events'

export type { AuthEventType, AuthEventVia }

/** The plane an event happened on. */
export type AuthEventPlane = 'dashboard' | 'platform'

/** One authentication event, as the library appends it and a repository returns it. */
export interface AuthEventRecord {
  /** A UUID v4 the library generates. */
  id: string
  /** The instant of the event, an ISO-8601 string from the library's clock. */
  at: string
  type: AuthEventType
  plane: AuthEventPlane
  /** The tenant of the account. The empty string on the platform plane. */
  tenantId: string
  /** The account, or `null` when the address matched no account, and always for an `unlock`, which names the account by its address. */
  userId: string | null
  /** The address as login normalizes it, or `null` when the type has none or `storeEmail` is `'none'`. */
  email: string | null
  /** A reason from the closed vocabulary of the type, or `null` when the type has none. */
  reason: string | null
  /**
   * The client address as `rateLimit.clientIpSource` resolves it, or masked when `storeIp` is `'masked'`.
   * `'unknown'` for an event whose request context is not passed to it: a logout, a removal by an
   * administrator, an administrator's reset of the second factor, an `unlock` and a
   * `changePassword` called directly with no client.
   */
  ip: string
  /**
   * The user agent, truncated to 512 characters and stripped of control characters. Empty for an event
   * whose request context is not passed to it: a logout, a removal by an administrator, an administrator's reset of the second factor, an `unlock` and a `changePassword` called directly with no client.
   */
  userAgent: string
  /** The session family (`sid`) the event belongs to, or `null`. */
  sessionFamily: string | null
  /** How the account was authenticated, or `null` when the type has no such notion. */
  via: AuthEventVia | null
}

/** What every read of the log filters by. */
export interface AuthEventsFilter {
  /** Inclusive lower bound of `at`, an ISO-8601 instant. */
  from: string
  /** Exclusive upper bound of `at`, an ISO-8601 instant. */
  to: string
  /** When present, only events of these types. Never empty. */
  types?: readonly AuthEventType[]
  /** When present, only events whose `reason` is one of these. Never empty. */
  reasons?: readonly string[]
  /** When present, only events of this account. */
  userId?: string
  /** When present, only events of this normalized address; an exact, case-sensitive match, never a pattern. */
  email?: string
  /** When present, only events of this address, compared exactly and case-sensitively with the stored form. */
  ip?: string
  /** When present, only events of this session family. */
  sessionFamily?: string
  /** When present, only events of this plane. */
  plane?: AuthEventPlane
}

/**
 * Where a read is scoped. A read names one tenant, or names several, or names none and spans every
 * tenant and the platform plane; the library decides which before it reaches the repository, and a
 * repository applies exactly what it is given.
 */
export interface AuthEventsScope {
  /**
   * When present, only events of this tenant. The platform plane has the empty tenant, so `''` is a
   * tenant like any other, never an absent one.
   */
  tenantId?: string
  /** When present, only events of these tenants. Never empty. */
  tenantIds?: readonly string[]
}

/** Input to {@link IAuthEventRepository.list}. */
export interface ListAuthEventsParams extends AuthEventsFilter, AuthEventsScope {
  /**
   * The cursor a previous page returned, or absent for the first page. It is opaque, never empty, at
   * most 1,024 characters, and keeps a page's place when events are appended or purged between pages.
   */
  cursor?: string
  /** How many rows to return at most: between 1 and the configured ceiling. */
  limit: number
}

/** Input to {@link IAuthEventRepository.countByReason} and {@link IAuthEventRepository.countByIp}. */
export interface CountAuthEventsParams
  extends Pick<AuthEventsFilter, 'from' | 'to' | 'types'>, AuthEventsScope {
  /**
   * For `countByIp`, how many addresses to return at most. A caller may ask for up to 51: the 50 it shows plus one to
   * tell the list is complete.
   */
  topN?: number
}

/** One row of {@link IAuthEventRepository.countByReason}. */
export interface AuthEventReasonCount {
  type: AuthEventType
  /** `null` for the events of a type that carries no reason. */
  reason: string | null
  count: number
}

/** One row of {@link IAuthEventRepository.countByIp}. */
export interface AuthEventIpCount {
  /** The stored address. */
  ip: string
  count: number
  /**
   * How many distinct accounts the events of this address name. An account is its plane, tenant and
   * user id together: one id in two tenants, or on the dashboard and the platform plane, is two.
   */
  distinctUsers: number
}

/** What a read passes to the repository beside its parameters. */
export interface AuthEventReadOptions {
  /** Aborted when the read times out or the caller cancels it. */
  signal?: AbortSignal
}

/**
 * The host's store of authentication events.
 *
 * A repository stores what it is given and filters by exactly what it is told; it never widens a
 * scope, and an event of one tenant is never returned for another.
 */
export interface IAuthEventRepository {
  /**
   * Stores one event. The record is copied: a caller that changes it afterwards changes nothing
   * stored.
   */
  append(event: AuthEventRecord): Promise<void>

  /**
   * Reads one page, newest first. Rows that share an instant keep one order, so paging skips none
   * and repeats none. The library passes `from` and `to` as `Date#toISOString` strings.
   *
   * @returns The rows and the cursor of the next page, `null` on the last. The cursor reaches the caller of the admin read
   *   signed but readable, so it must carry nothing that caller may not see: no address, no email.
   */
  list(
    params: ListAuthEventsParams,
    options?: AuthEventReadOptions
  ): Promise<{ items: AuthEventRecord[]; nextCursor: string | null }>

  /** Counts events by type and reason. */
  countByReason(
    params: CountAuthEventsParams,
    options?: AuthEventReadOptions
  ): Promise<AuthEventReasonCount[]>

  /** Counts events by stored address, the `topN` busiest first. */
  countByIp(
    params: CountAuthEventsParams,
    options?: AuthEventReadOptions
  ): Promise<AuthEventIpCount[]>

  /**
   * Deletes events older than `before` and returns how many. Called by the host's retention job.
   * The library calls it only from an audited administrative action. A `tenantId` of `''` deletes
   * the platform plane's events only; no `tenantId` deletes across every tenant.
   *
   * It deletes as many matching events as `limit` allows: it never stops short of `limit` while an older event remains in
   * the scope. The library reads an answer below `limit` as "nothing older is left", so a store that caps a batch under
   * `limit` of its own makes a purge report itself complete too early.
   */
  purge(params: { tenantId?: string; before: Date; limit: number }): Promise<number>
}
