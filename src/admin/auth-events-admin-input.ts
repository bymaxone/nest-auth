/**
 * @fileoverview Validation of what a read of the authentication event log takes, before any port is called.
 *
 * @layer Admin
 */

import { isIP } from 'node:net'

import { AUTH_EVENT_TYPES, AUTH_EVENT_VOCABULARY } from '@bymax-one/nest-auth'
import type { AuthEventPlane, AuthEventType, AuthEventsFilter } from '@bymax-one/nest-auth'

import { invalid, text } from './account-admin-input'
import { entries } from './audit-export-input'
import { MAX_SEALED_CURSOR } from './auth-events-admin-cursor'
import { isMaskedAddress } from './auth-events-admin-masked'
import { maskAddress } from './mask-address'

/** The most tenants one read across tenants names. */
const MAX_TENANT_IDS = 50

/** The keys both kinds of read accept. Any other own key is refused, so a misspelled filter never widens a read. */
const SHARED_KEYS: readonly string[] = [
  'from',
  'to',
  'types',
  'reasons',
  'userId',
  'email',
  'ip',
  'sessionFamily',
  'plane',
  'cursor',
  'limit'
]

/** The keys of a read of one tenant. */
export const TENANT_KEYS: ReadonlySet<string> = new Set([...SHARED_KEYS, 'tenantId'])

/** The keys of a read across tenants: a list of tenants, never one. */
const ACROSS_KEYS: ReadonlySet<string> = new Set([...SHARED_KEYS, 'tenantIds'])

/** An instant with a `Z` offset and at most millisecond precision, in groups: year to second, then the fraction. */
const INSTANT = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,3}))?Z$/

/** A tenant id: one to 128 characters, none a control character or an unpaired surrogate, as the authentication routes accept. */
const TENANT_TEXT = /^[^\p{Cc}\p{Cs}]{1,128}$/u

/** An email filter: no control character, one to 254 characters, as in RFC 5321. */
const EMAIL_TEXT = /^[^\p{Cc}\p{Cs}]{1,254}$/u

/** What the read side of the `events` group bounds. */
export interface EventReadBounds {
  maxWindowMs: number
  maxLimit: number
  defaultLimit: number
  storeIp: 'full' | 'masked'
}

/** A read that passed validation: what is asked of the store, and what the caller's paging is bound to. */
export interface EventQuery {
  /** The filters as the store receives them. */
  filter: AuthEventsFilter
  /** The page size. */
  limit: number
  /** The caller's cursor, still sealed. */
  cursor?: string
  /** The window, as instants. */
  fromMs: number
  toMs: number
  /** The tenant the caller named, for the service to check against the actor; `undefined` when it is not a string. */
  tenantId: string | undefined
  /** The tenants a read across tenants named; `undefined` when it named none. */
  tenantIds: string[] | undefined
}

/**
 * An ISO-8601 instant as milliseconds, or a refusal. A date or a time the calendar does not have, such as 30 February or
 * 24:00, is refused: the instant must read back as the fields it was written with.
 */
export function readInstant(value: unknown): number {
  const match = typeof value === 'string' ? INSTANT.exec(value) : null
  if (match === null) throw invalid()
  const [year, month, day, hour, minute, second] = match.slice(1, 7).map(Number) as [
    number,
    number,
    number,
    number,
    number,
    number
  ]
  const ms = Date.UTC(
    year,
    month - 1,
    day,
    hour,
    minute,
    second,
    Number((match[7] ?? '').padEnd(3, '0'))
  )
  if (new Date(ms).toISOString().slice(0, 19) !== match[0].slice(0, 19)) throw invalid()
  return ms
}

/** The address as login normalizes it: trimmed and lowercased. Held in step with the server's by a spec. */
export function normalizeEmailFilter(value: string): string {
  return value.trim().toLowerCase()
}

/** A list with no repeat, each item accepted by `accept`, of at most `max` items. */
function distinct<T extends string>(value: unknown, max: number, accept: (item: string) => T): T[] {
  if (!Array.isArray(value) || value.length === 0 || value.length > max) throw invalid()
  // `Array.from` reads a hole as `undefined`, which the check below refuses; `map` would skip it.
  const out = Array.from(value as unknown[], (item) => {
    if (typeof item !== 'string') throw invalid()
    return accept(item)
  })
  if (new Set(out).size !== out.length) throw invalid()
  return out
}

/** The tenants a read across tenants names: one to 50 distinct ids, or absent for every tenant. */
export function readTenantIds(value: unknown): string[] | undefined {
  if (value === undefined) return undefined
  return distinct(value, MAX_TENANT_IDS, (item) => {
    if (!TENANT_TEXT.test(item)) throw invalid()
    return item
  })
}

/** The types of a read, from the vocabulary. */
export function readTypes(value: unknown): AuthEventType[] {
  return distinct(value, AUTH_EVENT_TYPES.length, (item) => {
    if (!AUTH_EVENT_TYPES.includes(item as AuthEventType)) throw invalid()
    return item as AuthEventType
  })
}

/** The reasons of a read: each belongs to a requested type, or to any type when none is requested. */
function readReasons(value: unknown, types: readonly AuthEventType[] | undefined): string[] {
  const allowed = new Set<string>(
    Object.entries(AUTH_EVENT_VOCABULARY)
      .filter(([type]) => types === undefined || types.includes(type as AuthEventType))
      .flatMap(([, reasons]): readonly string[] => reasons)
  )
  return distinct(value, allowed.size, (item) => {
    if (!allowed.has(item)) throw invalid()
    return item
  })
}

/** An email filter: normalized, one to 254 characters, no control character. */
function readEmail(value: unknown): string {
  if (typeof value !== 'string' || !EMAIL_TEXT.test(value)) throw invalid()
  const email = normalizeEmailFilter(value)
  if (email === '') throw invalid()
  return email
}

/**
 * An address filter in the form the store holds. `unknown` is refused: it names every row with no address, and
 * one handle.
 */
function readAddress(value: unknown, storeIp: 'full' | 'masked'): string {
  const raw = text(value)
  if (isMaskedAddress(raw)) return raw
  if (raw.includes('%') || isIP(raw) === 0) throw invalid()
  return storeIp === 'masked' ? maskAddress(raw) : raw
}

/** The plane of a read. */
function readPlane(value: unknown): AuthEventPlane {
  if (value !== 'dashboard' && value !== 'platform') throw invalid()
  return value
}

/** The page size of a read: an integer from 1 to the ceiling, or the default when absent. */
function readLimit(value: unknown, bounds: EventReadBounds): number {
  if (value === undefined) return bounds.defaultLimit
  if (
    typeof value !== 'number' ||
    !Number.isInteger(value) ||
    value < 1 ||
    value > bounds.maxLimit
  ) {
    throw invalid()
  }
  return value
}

/** The window of a read, as instants. */
export function readWindow(
  read: ReadonlyMap<string, unknown>,
  bounds: Pick<EventReadBounds, 'maxWindowMs'>
): { fromMs: number; toMs: number } {
  const fromMs = readInstant(read.get('from'))
  const toMs = readInstant(read.get('to'))
  if (fromMs >= toMs || toMs - fromMs > bounds.maxWindowMs) throw invalid()
  return { fromMs, toMs }
}

/** Reads the sealed cursor of a caller: text no longer than the largest sealed form of a store cursor, or absent. */
function readSealedCursor(value: unknown): string | undefined {
  if (value === undefined) return undefined
  if (typeof value !== 'string' || value.length > MAX_SEALED_CURSOR) throw invalid()
  return value
}

/**
 * Validates the filters and the page of a read of the event log.
 *
 * @param raw - What the caller passed, including the tenant, which the service reads itself.
 * @param bounds - The read side of the `events` options.
 * @param across - Whether the read spans tenants: it then takes `tenantIds` and refuses `tenantId`.
 * @returns The query.
 * @throws {@link AuthException} `auth.validation` for an own symbol key, an own key that is not a parameter, an own
 *   accessor (whether enumerable or not), a parameter the call only inherits, a value that is malformed or over its
 *   bound, a window that is empty or wider than `maxWindowMs`, an `ip` of `unknown`, or a list of tenants that is
 *   empty, longer than 50, repeats a tenant or holds a malformed id.
 */
export function readEventQuery(raw: unknown, bounds: EventReadBounds, across = false): EventQuery {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw invalid()
  const read = entries(raw, across ? ACROSS_KEYS : TENANT_KEYS)
  const { fromMs, toMs } = readWindow(read, bounds)
  const types = read.get('types')
  const parsedTypes = types === undefined ? undefined : readTypes(types)
  const reasons = read.get('reasons')
  const userId = read.get('userId')
  const email = read.get('email')
  const ip = read.get('ip')
  const sessionFamily = read.get('sessionFamily')
  const plane = read.get('plane')
  const cursor = readSealedCursor(read.get('cursor'))
  const tenantId = read.get('tenantId')
  const tenantIds = across ? readTenantIds(read.get('tenantIds')) : undefined
  return {
    filter: {
      from: new Date(fromMs).toISOString(),
      to: new Date(toMs).toISOString(),
      ...(parsedTypes === undefined ? {} : { types: parsedTypes }),
      ...(reasons === undefined ? {} : { reasons: readReasons(reasons, parsedTypes) }),
      ...(userId === undefined ? {} : { userId: text(userId) }),
      ...(email === undefined ? {} : { email: readEmail(email) }),
      ...(ip === undefined ? {} : { ip: readAddress(ip, bounds.storeIp) }),
      ...(sessionFamily === undefined ? {} : { sessionFamily: text(sessionFamily) }),
      ...(plane === undefined ? {} : { plane: readPlane(plane) })
    },
    limit: readLimit(read.get('limit'), bounds),
    ...(cursor === undefined ? {} : { cursor }),
    fromMs,
    toMs,
    tenantId: typeof tenantId === 'string' ? tenantId : undefined,
    tenantIds
  }
}
