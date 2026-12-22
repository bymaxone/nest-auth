/**
 * @fileoverview Resolution and startup validation of the `events` option group.
 *
 * @layer Config
 */

import { AUTH_EVENT_TYPES, AUTH_EVENTS_DEFAULT_MAX_WINDOW_MS } from '../constants/auth-events'
import type { AuthEventsOptions } from '../interfaces/auth-events-options.interface'
import type { BymaxAuthModuleOptions } from '../interfaces/auth-module-options.interface'

/** The events group with every field present. */
export type ResolvedEventsOptions = Required<AuthEventsOptions>

/** What the group holds when the host sets nothing. */
const DEFAULT_EVENTS: ResolvedEventsOptions = {
  enabled: false,
  mode: 'best-effort',
  types: AUTH_EVENT_TYPES,
  storeEmail: 'full',
  storeIp: 'full',
  maxWindowMs: AUTH_EVENTS_DEFAULT_MAX_WINDOW_MS,
  maxLimit: 200,
  defaultLimit: 50,
  maxExportRows: 10_000,
  timeoutMs: 5_000,
  retentionDays: 90
}

/**
 * Validates the events group, then builds the resolved one: the host's values over the defaults,
 * field by field. A value the host set to `undefined` falls back to the default instead of erasing it.
 *
 * @param user - The `events` group as supplied, if any.
 * @returns The group with every field present.
 * @throws {Error} Naming the offending field, when the log is on and a value is invalid.
 */
export function resolveEvents(user: BymaxAuthModuleOptions['events']): ResolvedEventsOptions {
  validateEvents(user)
  return {
    enabled: user?.enabled ?? DEFAULT_EVENTS.enabled,
    mode: user?.mode ?? DEFAULT_EVENTS.mode,
    types: user?.types ?? DEFAULT_EVENTS.types,
    storeEmail: user?.storeEmail ?? DEFAULT_EVENTS.storeEmail,
    storeIp: user?.storeIp ?? DEFAULT_EVENTS.storeIp,
    maxWindowMs: user?.maxWindowMs ?? DEFAULT_EVENTS.maxWindowMs,
    maxLimit: user?.maxLimit ?? DEFAULT_EVENTS.maxLimit,
    defaultLimit: user?.defaultLimit ?? DEFAULT_EVENTS.defaultLimit,
    maxExportRows: user?.maxExportRows ?? DEFAULT_EVENTS.maxExportRows,
    timeoutMs: user?.timeoutMs ?? DEFAULT_EVENTS.timeoutMs,
    retentionDays: user?.retentionDays ?? DEFAULT_EVENTS.retentionDays
  }
}

/** Requires `value`, when set, to be one of `allowed`. */
function requireOneOf(path: string, value: unknown, allowed: readonly string[]): void {
  if (value !== undefined && (typeof value !== 'string' || !allowed.includes(value))) {
    throw new Error(
      `[BymaxAuthModule] ${path} must be ${allowed.map((a) => `'${a}'`).join(' or ')}.`
    )
  }
}

/** Requires `value`, when set, to be an integer from `min` to `max`. */
function requireInteger(path: string, value: unknown, min: number, max: number): void {
  if (
    value !== undefined &&
    (!Number.isSafeInteger(value) || (value as number) < min || (value as number) > max)
  ) {
    throw new Error(`[BymaxAuthModule] ${path} must be an integer from ${min} to ${max}.`)
  }
}

/**
 * Requires `types` to be a non-empty list of distinct event types of the closed vocabulary.
 *
 * @param types - The configured `events.types`.
 * @throws {Error} Naming the offending entry.
 */
function validateTypes(types: unknown): void {
  if (types === undefined) return
  if (!Array.isArray(types) || types.length === 0) {
    throw new Error(
      '[BymaxAuthModule] events.types must be a non-empty array of event types: an empty list ' +
        'would record nothing while the log looks enabled.'
    )
  }
  const seen = new Set<unknown>()
  for (const [index, type] of types.entries()) {
    if (typeof type !== 'string' || !(AUTH_EVENT_TYPES as readonly string[]).includes(type)) {
      throw new Error(
        `[BymaxAuthModule] events.types[${index}] is not an authentication event type.`
      )
    }
    if (seen.has(type)) {
      throw new Error(`[BymaxAuthModule] events.types[${index}] repeats an earlier type.`)
    }
    seen.add(type)
  }
}

/**
 * Validates the events group. Nothing is checked while the log is off or absent, so a host that
 * never opts in is asked for nothing; once it is on, every value that would otherwise fail late
 * or record nothing is refused here.
 *
 * @param group - The `events` group as supplied.
 * @throws {Error} Naming the offending field.
 */
function validateEvents(group: BymaxAuthModuleOptions['events']): void {
  if (group === undefined || group.enabled !== true) return
  requireOneOf('events.mode', group.mode, ['best-effort', 'required'])
  requireOneOf('events.storeEmail', group.storeEmail, ['full', 'none'])
  requireOneOf('events.storeIp', group.storeIp, ['full', 'masked'])
  validateTypes(group.types)
  requireInteger('events.maxWindowMs', group.maxWindowMs, 1, 366 * 86_400_000)
  requireInteger('events.maxLimit', group.maxLimit, 1, 1000)
  requireInteger('events.defaultLimit', group.defaultLimit, 1, 1000)
  requireInteger('events.maxExportRows', group.maxExportRows, 1, 1_000_000)
  requireInteger('events.timeoutMs', group.timeoutMs, 1, 120_000)
  requireInteger('events.retentionDays', group.retentionDays, 1, 3650)
  if (
    (group.defaultLimit ?? DEFAULT_EVENTS.defaultLimit) >
    (group.maxLimit ?? DEFAULT_EVENTS.maxLimit)
  ) {
    throw new Error('[BymaxAuthModule] events.defaultLimit must not exceed events.maxLimit.')
  }
}
