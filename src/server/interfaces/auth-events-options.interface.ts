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
   * - `'required'`: the append is awaited, and a failure answers
   *   `503 auth.service_unavailable`. For hosts whose log is a record they must have. A login
   *   is refused, because its event is stored before the session opens (a session refused after
   *   that leaves a `login` event with no session, in both modes). Register, logout,
   *   refresh-token reuse, the account's own deletion and an administrator's removal store
   *   their event last, so the `503` answers an action that is already done: the account and
   *   session of a registration exist, the sessions of a logout and of a reuse are revoked, and
   *   a removed account is gone (the audit of an administrator's removal closes `succeeded`,
   *   and a retry answers `404 auth.user_not_found`). Enabling, disabling and an administrator's
   *   reset of the second factor store theirs last as well: the factor has already changed and
   *   its sessions are ended before the `503`. A password change, a password reset, an e-mail
   *   change, an e-mail verification and `AuthService.unlockAccount` do the same: the new password
   *   or address is written, or the lockout counter cleared, before the `503`, and the token or
   *   code of a reset, a change or a verification is already spent, so a retry with it is refused. A wrong code at the MFA challenge answers
   *   `503 auth.service_unavailable` in place of `auth.mfa_invalid_code`, with the failure already
   *   counted. A store outage is an outage of every action that records an event.
   *   `timeoutMs` stops the wait, not the write: after a timeout the store may still accept the
   *   event of an action that was answered `503`.
   *
   * Every sign-in route the library owns is recorded: password, MFA, OAuth (as `oauth_login`, except one that ends in an MFA
   * challenge, which stores `login` through `mfa` once the code is spent), id_token and invitation. A password registration stores `register` and no `login`, though it opens a session, and
   * `AuthService.issueTokensForUserId`, which the consumer calls, stores no event.
   * An MFA sign-in is stored after the code was spent and before the session opens, so in
   * `'required'` mode a refusal leaves no session and has spent the temp token and the code
   * used, a recovery code only when one was used. The registration of an OAuth, id_token or invitation account is stored as soon as the
   * account exists, before the sign-in gates, so an account those refuse is still registered, and
   * the `503` of either leaves the account created and no session: the user signs in again. An
   * OAuth sign-in that completes a workspace invitation stores its `oauth_login` after the
   * invitation is spent and the membership written, so that `503` leaves both done. A workspace
   * invitation signup stores `register` before the membership and `login` after it: the `503` of
   * `register` leaves the account and the unspent invitation, that of `login` the membership
   * written and the invitation spent, and signing up again answers `auth.email_already_exists`,
   * so the invitee signs in and, while the invitation is unspent, accepts it from that session. A
   * `sessions_revoked` row is stored for each revocation `onSessionsRevoked` is told of; a refused
   * row answers `503` after the sessions were ended, and a login whose eviction row is refused
   * answers `503` once its own login row is stored and the older sessions are ended, with the new
   * session removed. A dashboard session stored without a tenant records `tenantId: ''`.
   *
   * Default: `'best-effort'`.
   */
  mode?: 'best-effort' | 'required'

  /**
   * The event types to record. A type left out is never appended, which is how a host at high
   * volume leaves out successful `login` events. Never empty. Default: every type.
   *
   * The library records `login`, `oauth_login`, `login_failed`, `lockout`, `logout`, `register`,
   * `refresh_token_reuse`, `account_deleted`, `account_deletion_scheduled`,
   * `account_deletion_cancelled`, `mfa_enabled`, `mfa_disabled`, `mfa_reset`,
   * `mfa_challenge_failed`, `password_changed`, `password_reset`, `email_verified`,
   * `email_changed`, `unlock` and `sessions_revoked`.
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
   * The authentication event log: sign-ins, failed sign-ins, lockouts, logouts, registrations,
   * refresh-token reuse, account deletions, the second factor (its enabling, disabling and reset,
   * and a wrong code at the challenge), and the password, address and unlock flows (a password
   * change or reset, an e-mail change or verification, and the host's `unlockAccount`), appended through a repository the host implements.
   *
   * Opt-in. Enabling it also requires `BYMAX_AUTH_EVENT_REPOSITORY` in `extraProviders`, so a
   * half-configured feature fails at startup instead of recording nothing.
   */
  events?: AuthEventsOptions
}
