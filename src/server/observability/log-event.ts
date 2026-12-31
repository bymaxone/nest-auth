/**
 * @fileoverview The one way the library writes a log event: an object message through the Nest `Logger`.
 *
 * @layer Utility
 */

import type { LoggerService } from '@nestjs/common'

import type { AuthEventType } from '../constants/auth-events'
import type { AuthErrorCode } from '../errors/auth-error-codes'
import type { IAuthHooks } from '../interfaces/auth-hooks.interface'
import type { WorkspaceAuditEvent } from '../interfaces/workspace-audit.interface'
import type { AuthEmailKind } from '../providers/default-auth-email.provider'
import { describeChannelStatus } from '../utils/describe-error'
import { AUTH_LOG_EVENTS } from './log-events'
import type { AuthLogEvent } from './log-events'

/** A field value: a closed string, a number or a flag; never an object a host or a store built. */
export type LogFieldValue = string | number | boolean

/**
 * The user an event names, repeated under `subjectUserId`. A logger that owns the key `userId` for the user
 * acting on the request (`@bymax-one/nest-logger` does, and drops any `userId` in a payload) would otherwise
 * leave an audit line without its user. Only an event whose catalog entry declares `userId` gets the copy, and
 * those are success and audit events, so a refusal or a failure still names no one.
 */
function subjectOf(
  event: AuthLogEvent,
  fields: Readonly<Record<string, LogFieldValue>> | undefined
): { subjectUserId?: LogFieldValue } {
  const userId = fields?.userId
  if (userId === undefined || !AUTH_LOG_EVENTS[event].fields.some((field) => field === 'userId'))
    return {}
  return { subjectUserId: userId }
}

/**
 * Writes the event as an object with `event`, `message` and the fields, at the level the catalog gives it, and
 * `subjectUserId` beside `userId` when the event names a user. The code and the message come last, so a field of
 * that name cannot replace them.
 *
 * The message is the catalog's library text, so no caller can put a value in it. A host's logger that throws
 * synchronously has no say in the flow that logged: the throw is swallowed. A `Logger` of Nest does not return
 * what the host's `LoggerService` returns, so a host logger that is asynchronous and rejects is the host's own
 * unhandled rejection; this function neither sees it nor claims to absorb it.
 *
 * @param logger - The logger of the class that writes the event.
 * @param event - A code of the catalog.
 * @param fields - The fields the catalog names for the event, each a closed value.
 */
export function logEvent(
  logger: Pick<LoggerService, 'log' | 'warn' | 'error'>,
  event: AuthLogEvent,
  fields?: Readonly<Record<string, LogFieldValue>>
): void {
  const { level, message } = AUTH_LOG_EVENTS[event]
  try {
    logger[level]({ ...fields, ...subjectOf(event, fields), event, message })
  } catch {
    // The host's logger has no say in what the flow that logged does next.
  }
}

/** What can fail beside a flow: a hook of the host, or a step the library runs without awaiting. */
export type HookStep =
  keyof IAuthHooks | 'updateLastLogin' | 'accessDenied' | 'maxSessionsResolver' | 'onApiKeyRequest'

/** The named steps whose failure is reported as a store or repository event. */
export type StoreOperation =
  | 'redis'
  | `redis:${string}`
  | 'account_status_cache_write'
  | 'api_key_last_used_flush'
  | 'api_key_lookup'
  | 'api_key_tenant'
  | 'cache_invalidation'
  | 'dead_member_prune'
  | 'grace_pointer_prune'
  | 'logout_marker_clear'
  | 'logout_owner_keep'
  | 'mfa_lock_release'
  | 'mfa_reencryption'
  | 'new_session_user_lookup'
  | 'register_resend_cooldown'
  | 'rehash_on_verify'
  | 'resend_cooldown_release'
  | 'reset_account_lookup'
  | 'reset_cooldown_release'
  | 'reset_cooldown_store'
  | 'reset_issue'
  | 'scheduled_deletion_withdrawal'
  | 'session_cleanup'
  | 'session_detail_read'
  | 'session_record_read'
  | 'session_detail_rotation'
  | 'tenant_binding_lookup'
  | 'tenant_host_lookup'
  | 'tenant_registry_lookup'
  | 'tenant_registry_observe'
  | 'tenant_deletion_due'
  | 'workspace_cache_read'
  | 'workspace_cache_write'

/** Writes that a hook or a fire-and-forget step failed, by its name and how it failed. */
export function logHook(
  logger: Pick<LoggerService, 'log' | 'warn' | 'error'>,
  hook: HookStep,
  how: 'threw' | 'rejected'
): void {
  logEvent(logger, 'AUTH_HOOK_FAILED', { hook, how })
}

/**
 * Writes that the host's audit port could not store an invitation event: the event type and a code of the
 * library's own catalog, `unknown` for anything else, so nothing the host or the store wrote is published.
 *
 * @param type - The type of the event that was not stored.
 * @param code - A code from `AUTH_ERROR_CODES`, or `unknown`.
 */
export function logAuditAppend(
  logger: Pick<LoggerService, 'log' | 'warn' | 'error'>,
  type: WorkspaceAuditEvent['type'],
  code: AuthErrorCode | 'unknown'
): void {
  logEvent(logger, 'AUTH_WORKSPACE_AUDIT_APPEND_FAILED', { type, code })
}

/**
 * Writes that an authentication event could not be appended. Only the type is named: the event
 * carries an address and an account, and the failure's own text belongs to the host's store.
 *
 * @param logger - The logger of the calling service.
 * @param type - The event type, a member of the closed vocabulary.
 */
export function logEventAppend(
  logger: Pick<LoggerService, 'log' | 'warn' | 'error'>,
  type: AuthEventType
): void {
  logEvent(logger, 'AUTH_EVENT_APPEND_FAILED', { type })
}

/**
 * Writes that a named store or repository step failed, with the library's description of the failure and never the
 * text of the error.
 *
 * @param event - `AUTH_STORE_FAILED` when the flow reports it, `AUTH_STORE_DEGRADED` when the flow goes on without it.
 */
export function logStore(
  logger: Pick<LoggerService, 'log' | 'warn' | 'error'>,
  event: 'AUTH_STORE_FAILED' | 'AUTH_STORE_DEGRADED',
  operation: StoreOperation,
  err: unknown
): void {
  logEvent(logger, event, { operation, detail: describeChannelStatus(err) })
}

/** The notifications whose failed delivery is reported: the flow's own, or a kind of the bundled email provider. */
export type DeliveryKind =
  | AuthEmailKind
  | 'email_verification_otp'
  | 'password_changed_notice'
  | 'password_reset_token'
  | 'password_reset_otp'
  | 'mfa_enabled_notice'
  | 'mfa_disabled_notice'
  | 'mfa_reset_notice'
  | 'email_change_notice'
  | 'email_change_cancelled_notice'

/** Writes that a notification could not be delivered: which kind, and the description of the failure. */
export function logDelivery(
  logger: Pick<LoggerService, 'log' | 'warn' | 'error'>,
  kind: DeliveryKind,
  err: unknown
): void {
  logEvent(logger, 'AUTH_DELIVERY_FAILED', { kind, detail: describeChannelStatus(err) })
}

/** Writes that an exception reached a filter of the library, on which surface, with the description of it. */
export function logUnhandled(
  logger: Pick<LoggerService, 'log' | 'warn' | 'error'>,
  surface: 'http' | 'ws' | 'graphql' | 'rpc',
  err: unknown
): void {
  logEvent(logger, 'AUTH_UNHANDLED_EXCEPTION', { surface, detail: describeChannelStatus(err) })
}
