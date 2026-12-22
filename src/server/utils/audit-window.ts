/**
 * @fileoverview The window of an audit read, resolved the one way every reader resolves it.
 *
 * A pure function: it builds no exception, so the code that bundles it carries no second copy of the
 * exception class. Each caller throws its own refusal from the field and message it returns.
 *
 * @layer Server
 */

import {
  WORKSPACE_AUDIT_DEFAULT_WINDOW_MS,
  WORKSPACE_AUDIT_MAX_WINDOW_MS
} from '../constants/workspace-audit'

/** A resolved window, both ends as canonical ISO-8601 instants. */
export interface AuditWindow {
  /** Inclusive start. */
  from: string
  /** Exclusive end. */
  to: string
}

/** Why a window was refused, by the field the caller named. */
export interface AuditWindowRefusal {
  /** The field the refusal is about. */
  field: 'from' | 'to'
  /** What is wrong with it. */
  message: string
}

/**
 * An ISO-8601 instant whose calendar and clock exist: a day the month has (February 29 only in a leap year), an hour up to 23,
 * a minute and a second up to 59 (no leap second) and an offset inside a day. `Date.parse` rolls over `2026-02-30`, `2026-04-31`
 * and a `24:00` hour instead of refusing them, so the window the caller asked for would silently become another one.
 * Not anchored on purpose: `Date.parse` already refuses any string with text around an instant (measured on about 4 million candidates plus prefix
 * and suffix junk), so an anchor would be a branch no input can tell apart.
 * The year is `\d\d\d\d` and not `\d{4}` for the same reason: `Date.parse` refuses a year of fewer than four digits, so a `\d` mutant of the
 * quantifier could never be told apart by any input.
 */
const EXISTING_INSTANT =
  /(?:\d\d\d\d-(?:0[13578]|1[02])-(?:0[1-9]|[12]\d|3[01])|\d\d\d\d-(?:0[469]|11)-(?:0[1-9]|[12]\d|30)|\d\d\d\d-02-(?:0[1-9]|1\d|2[0-8])|(?:\d\d(?:0[48]|[2468][048]|[13579][26])|(?:0[048]|[2468][048]|[13579][26])00)-02-29)T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,9})?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)/

/** The epoch milliseconds of an instant the caller sent, or a refusal. */
function instantOf(value: string, field: 'from' | 'to'): number | AuditWindowRefusal {
  const at = EXISTING_INSTANT.test(value) ? Date.parse(value) : Number.NaN
  return Number.isNaN(at) ? { field, message: `${field} must be an ISO-8601 instant` } : at
}

/**
 * Resolves the window of a read: the caller's instants checked for existing, `from` before `to`, at
 * most the maximum window, and the defaults filled in (`to` is `now`, `from` is the default window
 * before `to`).
 *
 * @param query - The instants the caller named, if any.
 * @param now - The epoch milliseconds standing for the present.
 * @returns The window as canonical ISO-8601 instants, or the field and message of the refusal.
 */
export function resolveAuditWindow(
  query: { from?: string | undefined; to?: string | undefined },
  now: number
): AuditWindow | AuditWindowRefusal {
  const to = query.to === undefined ? now : instantOf(query.to, 'to')
  if (typeof to !== 'number') return to
  const from =
    query.from === undefined
      ? to - WORKSPACE_AUDIT_DEFAULT_WINDOW_MS
      : instantOf(query.from, 'from')
  if (typeof from !== 'number') return from
  if (Number.isNaN(new Date(from).getTime())) {
    return { field: 'from', message: 'from must be an ISO-8601 instant' }
  }
  if (from >= to) return { field: 'from', message: 'from must be before to' }
  if (to - from > WORKSPACE_AUDIT_MAX_WINDOW_MS) {
    return { field: 'from', message: 'the window must not be wider than 90 days' }
  }
  return { from: new Date(from).toISOString(), to: new Date(to).toISOString() }
}
