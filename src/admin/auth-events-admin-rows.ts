/**
 * @fileoverview What the store answered, checked against what was asked and projected to the view a console shows.
 *
 * The store is the host's code. A row it returns is read as unknown, kept only if it is well formed and inside the scope and
 * the filters of the read, and copied field by field: the stored address is never part of the view.
 *
 * @layer Admin
 */

import {
  AUTH_EVENT_TYPES,
  AUTH_EVENT_VOCABULARY,
  AUTH_EVENT_VIAS,
  AUTH_ERROR_CODES,
  AuthException,
  hmacSha256
} from '@bymax-one/nest-auth'
import type { AuthEventType, AuthEventVia } from '@bymax-one/nest-auth'

import { MAX_STORE_CURSOR } from './auth-events-admin-cursor'
import type { EventScope } from './auth-events-admin-cursor'
import { normalizeEmailFilter } from './auth-events-admin-input'
import type { EventQuery } from './auth-events-admin-input'
import { networkOf } from './auth-events-admin-masked'
import type { AuthEventView, AuthEventViewAcrossTenants } from './auth-events-admin.types'

/** The domain of the address handle, so it can never equal another HMAC the library computes under the same key. */
const IP_DOMAIN = 'auth-event-ip:'

/** What a read keeps of the store's answer. */
export interface ProjectedPage<View extends AuthEventView = AuthEventView> {
  /** The rows inside the scope and the filters, at most `limit`. */
  items: View[]
  /** The rows left out: outside the scope or the filters, malformed, or beyond `limit`. */
  dropped: number
  /** The store's cursor, or `null` after the last page. */
  next: string | null
}

type Row = Record<string, unknown>

/** The refusal for a store that answers with something that is not a page. */
function unavailable(): AuthException {
  return new AuthException(AUTH_ERROR_CODES.SERVICE_UNAVAILABLE)
}

/** A string or `null`, else `undefined`. */
function textOrNull(value: unknown): string | null | undefined {
  return value === null || typeof value === 'string' ? value : undefined
}

/** An instant as milliseconds, or `NaN`. */
function instant(value: unknown): number {
  return typeof value === 'string' ? Date.parse(value) : Number.NaN
}

/** Whether the reason is null or belongs to the closed vocabulary of the row's type. */
export function reasonInVocabulary(row: Row): boolean {
  if (row.reason === null) return true
  const allowed: readonly string[] = AUTH_EVENT_VOCABULARY[row.type as AuthEventType]
  return typeof row.reason === 'string' && allowed.includes(row.reason)
}

/** Whether a row holds every field with the type the port declares. */
function wellFormed(row: Row): boolean {
  return (
    typeof row.id === 'string' &&
    typeof row.tenantId === 'string' &&
    !Number.isNaN(instant(row.at)) &&
    AUTH_EVENT_TYPES.includes(row.type as AuthEventType) &&
    (row.plane === 'dashboard' || row.plane === 'platform') &&
    textOrNull(row.userId) !== undefined &&
    textOrNull(row.email) !== undefined &&
    reasonInVocabulary(row) &&
    typeof row.ip === 'string' &&
    typeof row.userAgent === 'string' &&
    textOrNull(row.sessionFamily) !== undefined &&
    (row.via === null || AUTH_EVENT_VIAS.includes(row.via as AuthEventVia))
  )
}

/** Whether a row is in the scope of the read. A row of a read across every tenant is in scope whatever its tenant. */
function inScope(row: Row, scope: EventScope): boolean {
  switch (scope.kind) {
    case 'tenant':
      return row.tenantId === scope.tenantId
    case 'tenants':
      return scope.tenantIds.includes(row.tenantId as string)
    case 'all':
      return true
  }
}

/** Whether a row satisfies every filter the service sent. */
function matches(row: Row, query: EventQuery): boolean {
  const { filter } = query
  const at = instant(row.at)
  const email = typeof row.email === 'string' ? normalizeEmailFilter(row.email) : null
  return (
    at >= query.fromMs &&
    at < query.toMs &&
    (filter.types === undefined || filter.types.includes(row.type as AuthEventType)) &&
    (filter.reasons === undefined ||
      (typeof row.reason === 'string' && filter.reasons.includes(row.reason))) &&
    (filter.userId === undefined || row.userId === filter.userId) &&
    (filter.email === undefined || email === filter.email) &&
    (filter.ip === undefined || row.ip === filter.ip) &&
    (filter.sessionFamily === undefined || row.sessionFamily === filter.sessionFamily) &&
    (filter.plane === undefined || row.plane === filter.plane)
  )
}

/**
 * The two things a console may show of a stored address: its network, and a handle that tells two addresses apart.
 *
 * @param stored - The address the store holds.
 * @param key - The library's derived key.
 * @returns The network and the handle; never the address.
 */
export function addressView(stored: string, key: string): { ipMasked: string; ipHandle: string } {
  return { ipMasked: networkOf(stored), ipHandle: hmacSha256(IP_DOMAIN + stored, key) }
}

/** The view of a row that passed the checks, built field by field. */
function toView(row: Row, key: string): AuthEventView {
  return {
    id: row.id as string,
    at: row.at as string,
    type: row.type as AuthEventType,
    plane: row.plane as AuthEventView['plane'],
    userId: row.userId as string | null,
    email: row.email as string | null,
    reason: row.reason as string | null,
    ...addressView(row.ip as string, key),
    userAgent: row.userAgent as string,
    sessionFamily: row.sessionFamily as string | null,
    via: row.via as AuthEventVia | null
  }
}

/**
 * Reads the store's answer: the rows inside the scope and the filters, shaped by `view`, and the count of those left out.
 *
 * @param answer - What the store returned.
 * @param query - What was asked.
 * @param scope - Which events the read covers.
 * @param view - Builds the view of a row that passed the checks.
 * @returns The page.
 * @throws {@link AuthException} `auth.service_unavailable` when the answer is not a page, or its cursor is too long to seal.
 */
function project<View extends AuthEventView>(
  answer: unknown,
  query: EventQuery,
  scope: EventScope,
  view: (row: Row) => View
): ProjectedPage<View> {
  const { items, nextCursor } = (answer ?? {}) as { items?: unknown; nextCursor?: unknown }
  if (!Array.isArray(items)) throw unavailable()
  if (
    nextCursor !== null &&
    (typeof nextCursor !== 'string' ||
      nextCursor.length === 0 ||
      nextCursor.length > MAX_STORE_CURSOR)
  ) {
    throw unavailable()
  }
  const kept: View[] = []
  for (const item of items as unknown[]) {
    const row = (item ?? {}) as Row
    if (
      kept.length < query.limit &&
      wellFormed(row) &&
      inScope(row, scope) &&
      matches(row, query)
    ) {
      kept.push(view(row))
    }
  }
  return { items: kept, dropped: items.length - kept.length, next: nextCursor }
}

/**
 * Reads the store's answer to a read of one tenant.
 *
 * @param answer - What the store returned.
 * @param query - What was asked.
 * @param scope - Which events the read covers.
 * @param key - The library's derived key, for the address handle.
 * @returns The page.
 * @throws {@link AuthException} `auth.service_unavailable` when the answer is not a page, or its cursor is too long to seal.
 */
export function projectPage(
  answer: unknown,
  query: EventQuery,
  scope: EventScope,
  key: string
): ProjectedPage {
  return project(answer, query, scope, (row) => toView(row, key))
}

/**
 * Reads the store's answer to a read across tenants: each view also names the tenant of its row.
 *
 * @param answer - What the store returned.
 * @param query - What was asked.
 * @param scope - Which events the read covers.
 * @param key - The library's derived key, for the address handle.
 * @returns The page.
 * @throws {@link AuthException} `auth.service_unavailable` when the answer is not a page, or its cursor is too long to seal.
 */
export function projectAcrossPage(
  answer: unknown,
  query: EventQuery,
  scope: EventScope,
  key: string
): ProjectedPage<AuthEventViewAcrossTenants> {
  return project(answer, query, scope, (row) => ({
    ...toView(row, key),
    tenantId: row.tenantId as string
  }))
}
