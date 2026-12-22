/**
 * @fileoverview The `events` group of the module options: the authentication event log.
 *
 * @layer Interface
 */

import type { AuthEventType } from '../constants/auth-events'

/** Options for the authentication event log. See {@link BymaxAuthModuleOptions.events}. */
export interface AuthEventsOptions {
  /**
   * Enables the log. Requires `BYMAX_AUTH_EVENT_REPOSITORY` in `extraProviders`, and providing that
   * repository without enabling the log is refused too. Default: `false`.
   */
  enabled?: boolean

  /**
   * What a failed append does.
   *
   * - `'best-effort'`: the append is not awaited and its failure is logged as
   *   `AUTH_EVENT_APPEND_FAILED` with the event type only. An event store outage never changes an
   *   answer.
   * - `'required'`: the append is awaited, and a failure refuses the operation with
   *   `503 auth.service_unavailable`. For hosts whose log is a record they must have. A store
   *   outage then becomes an outage of every action that records an event, login included.
   *   `timeoutMs` stops the wait, not the write: after a timeout the store may still accept the
   *   event of an action that was answered `503`.
   *
   * Default: `'best-effort'`.
   */
  mode?: 'best-effort' | 'required'

  /**
   * The event types to record. A type left out is never appended, which is how a host at high
   * volume leaves out successful `login` events. Never empty. Default: every type.
   */
  types?: readonly AuthEventType[]

  /**
   * Whether the normalized address is stored. `'none'` stores `null`. Default: `'full'`.
   */
  storeEmail?: 'full' | 'none'

  /**
   * Whether the client address is stored whole. `'masked'` stores the address with its last group
   * replaced, so the repository never holds a host address. Default: `'full'`.
   */
  storeIp?: 'full' | 'masked'

  /** The widest window one read may cover, in milliseconds. Default: 31 days. */
  maxWindowMs?: number

  /** The ceiling of a page's `limit`. Default: `200`. */
  maxLimit?: number

  /** The page size when a read names none. At most `maxLimit`. Default: `50`. */
  defaultLimit?: number

  /** The most rows one export yields. Default: `10_000`. */
  maxExportRows?: number

  /**
   * How long one repository read, and the append of `mode: 'required'`, may take, in milliseconds.
   * The deadline abandons the wait and does not cancel the work in flight. Default: `5_000`.
   */
  timeoutMs?: number

  /**
   * How many days the host keeps events. The library reports it and enforces nothing: the host's
   * own job calls the repository's `purge`. Default: `90`.
   */
  retentionDays?: number
}

/** Adds the `events` option to the module options. */
export interface WithAuthEventsOption {
  /**
   * The authentication event log: every sign-in, failure, lockout, logout, factor and password
   * change, appended through a repository the host implements.
   *
   * Opt-in. Enabling it also requires `BYMAX_AUTH_EVENT_REPOSITORY` in `extraProviders`, so a
   * half-configured feature fails at startup instead of recording nothing.
   */
  events?: AuthEventsOptions
}
