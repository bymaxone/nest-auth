/**
 * @fileoverview The closed vocabulary of the authentication event log: which event types exist,
 * which reasons each one may carry, and how a window of reads is bounded by default.
 *
 * One table holds the vocabulary. The recorder, the read side and the wire contract all read it, so
 * a type or a reason added here reaches every one of them and none can drift from the others.
 *
 * @layer Constant
 */

import type { SessionRevocationReason } from '../interfaces/auth-hooks.interface'

/**
 * The reasons a failed login carries, exactly the set `onLoginFailed` reports, so a host reading the
 * log and a host reading the hook see one vocabulary.
 */
const LOGIN_FAILED_REASONS = [
  'invalid_credentials',
  'account_blocked',
  'email_not_verified',
  'locked_out'
] as const

/**
 * Every {@link SessionRevocationReason}. A reason listed here and absent from the union fails to
 * compile; the other direction, a reason of the union missing here, is asserted in the spec.
 */
const SESSIONS_REVOKED_REASONS = [
  'logout',
  'session_revoked',
  'other_sessions_revoked',
  'all_sessions_revoked',
  'account_unavailable',
  'password_changed',
  'password_reset',
  'mfa_enabled',
  'mfa_disabled',
  'session_evicted',
  'refresh_reuse',
  'account_deleted'
] as const satisfies readonly SessionRevocationReason[]

/**
 * Each event type and the reasons it may carry. A type with no reasons records `reason: null`.
 *
 * `login_failed` carries what `onLoginFailed` reports and `sessions_revoked` what
 * `onSessionsRevoked` reports. Every other type is its own reason.
 */
export const AUTH_EVENT_VOCABULARY = {
  login: [],
  login_failed: LOGIN_FAILED_REASONS,
  logout: [],
  register: [],
  lockout: [],
  refresh_token_reuse: [],
  mfa_challenge_failed: [],
  mfa_enabled: [],
  mfa_disabled: [],
  mfa_reset: [],
  password_changed: [],
  password_reset: [],
  email_verified: [],
  email_changed: [],
  sessions_revoked: SESSIONS_REVOKED_REASONS,
  oauth_login: [],
  account_deleted: [],
  account_deletion_scheduled: [],
  account_deletion_cancelled: [],
  unlock: []
} as const satisfies Readonly<Record<string, readonly string[]>>

/** What a record's `type` is: one of the keys of {@link AUTH_EVENT_VOCABULARY}. */
export type AuthEventType = keyof typeof AUTH_EVENT_VOCABULARY

/** The reasons an event of type `T` may carry. */
export type AuthEventReason<T extends AuthEventType = AuthEventType> =
  (typeof AUTH_EVENT_VOCABULARY)[T][number]

/** Every event type, in the order of {@link AUTH_EVENT_VOCABULARY}. */
export const AUTH_EVENT_TYPES = Object.keys(AUTH_EVENT_VOCABULARY) as readonly AuthEventType[]

/** How an event's account was authenticated, when the event has a way to say. */
export const AUTH_EVENT_VIAS = [
  'password',
  'oauth',
  'mfa',
  'invitation',
  'id_token',
  'admin'
] as const

/** One of {@link AUTH_EVENT_VIAS}. */
export type AuthEventVia = (typeof AUTH_EVENT_VIAS)[number]

/** The longest user agent a record keeps, in characters. */
export const AUTH_EVENT_USER_AGENT_MAX = 512

/** One day, in milliseconds. */
const DAY_MS = 86_400_000

/** The widest window a read may cover by default: 31 days. */
export const AUTH_EVENTS_DEFAULT_MAX_WINDOW_MS = 31 * DAY_MS
