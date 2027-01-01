/**
 * @fileoverview The audited purge of the authentication event log: validation of what a purge takes, and the purge itself
 * between its audit events.
 *
 * The `requested` event is recorded before the store is asked, so a host with no audit hook deletes nothing. The store's
 * `purge` takes no signal, so a purge that fails, does not answer within `timeoutMs` or answers something that is not a
 * count may still have deleted rows: the audit record then says the outcome is unknown, and the purge is never retried.
 *
 * @layer Admin
 */

import { AUTH_ERROR_CODES, AuthException } from '@bymax-one/nest-auth'
import type { AdminAuditActor, IAuthEventRepository } from '@bymax-one/nest-auth'

import { invalid } from './account-admin-input'
import type { AdminAuditRunner } from './admin-audit-runner'
import { entries } from './audit-export-input'
import { readInstant } from './auth-events-admin-input'
import { readStore } from './auth-events-admin-store-read'
import type { PurgeAuthEventsResult } from './auth-events-admin.types'

/** The most events one purge deletes. */
export const MAX_PURGE_LIMIT = 10_000

/** The audit action of a purge. */
const PURGE_ACTION = 'auth.events.purged'

/** A tenant id as a purge names it; the empty one is the platform plane. */
const TENANT = /^[^\p{Cc}\p{Cs}]{0,128}$/u

/** A purge that passed validation. */
export interface PurgeQuery {
  /** The tenant to purge, `''` for the platform plane; `undefined` for a purge across tenants. */
  tenantId: string | undefined
  /** The boundary as the store receives it: events older than this go. */
  before: Date
  /** The most events to delete. */
  limit: number
}

/** What a purge needs of the service that calls it. */
export interface PurgeDeps {
  store: IAuthEventRepository
  audit: AdminAuditRunner
  timeoutMs: number
}

/**
 * Validates what a purge takes, before any port is called.
 *
 * @param raw - What the caller passed.
 * @param across - Whether the purge spans every tenant: it then takes no `tenantId`.
 * @param now - The current instant in milliseconds.
 * @returns The purge.
 * @throws {@link AuthException} `auth.validation` for a key that is not a parameter, a `before` that is not an ISO-8601
 *   instant or lies after `now`, a `limit` that is not an integer from 1 to 10,000, or a `tenantId` that is not text of
 *   at most 128 characters without control characters.
 */
export function readPurgeQuery(raw: unknown, across: boolean, now: number): PurgeQuery {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw invalid()
  const read = entries(raw, across ? ACROSS_PURGE_KEYS : TENANT_PURGE_KEYS)
  const beforeMs = readInstant(read.get('before'))
  const limit = read.get('limit')
  if (beforeMs > now) throw invalid()
  if (
    typeof limit !== 'number' ||
    !Number.isInteger(limit) ||
    limit < 1 ||
    limit > MAX_PURGE_LIMIT
  ) {
    throw invalid()
  }
  const tenantId = read.get('tenantId')
  if (!across && (typeof tenantId !== 'string' || !TENANT.test(tenantId))) throw invalid()
  return {
    tenantId: across ? undefined : (tenantId as string),
    before: new Date(beforeMs),
    limit
  }
}

/** The names a purge of one tenant takes. */
const TENANT_PURGE_KEYS: ReadonlySet<string> = new Set(['tenantId', 'before', 'limit'])

/** The names a purge across tenants takes. */
const ACROSS_PURGE_KEYS: ReadonlySet<string> = new Set(['before', 'limit'])

/** What a purge deleted, from the store's answer. */
function deletedOf(answer: unknown, limit: number): number {
  if (typeof answer !== 'number' || !Number.isSafeInteger(answer) || answer < 0 || answer > limit) {
    throw new AuthException(AUTH_ERROR_CODES.SERVICE_UNAVAILABLE)
  }
  return answer
}

/**
 * Deletes the events a purge names, between its audit events.
 *
 * The audit record holds the scope, the boundary and the limit, never a tenant id other than the target's.
 *
 * @param deps - The store, the audit runner and the timeout.
 * @param query - The validated purge.
 * @param actor - The caller as the audit trail names them.
 * @returns How many events went, and whether none older remain.
 * @throws {@link AuthException} `auth.audit_unavailable` or `auth.audit_failed` when the audit hook is missing or fails,
 *   before anything is deleted; `auth.service_unavailable` when the store throws, does not answer within `timeoutMs` or
 *   answers something other than a count from zero to `limit`, with the outcome recorded as unknown.
 */
export async function purgeEvents(
  deps: PurgeDeps,
  query: PurgeQuery,
  actor: AdminAuditActor
): Promise<PurgeAuthEventsResult> {
  const { tenantId, before, limit } = query
  const record = await deps.audit.open({
    action: PURGE_ACTION,
    actor,
    target: { type: 'auth_events', ...(tenantId === undefined ? {} : { tenantId }) },
    details: {
      scope: tenantId === undefined ? 'all' : 'tenant',
      before: before.toISOString(),
      limit
    }
  })
  let deleted: number
  try {
    deleted = deletedOf(
      await readStore(deps.timeoutMs, () =>
        deps.store.purge({ ...(tenantId === undefined ? {} : { tenantId }), before, limit })
      ),
      limit
    )
  } catch (error) {
    await record.close('failed', { outcomeUnknown: true })
    throw error
  }
  await record.close('succeeded', { deleted })
  return { deleted, isComplete: deleted < limit }
}
