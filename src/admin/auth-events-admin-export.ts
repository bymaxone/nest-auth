/**
 * @fileoverview The audited export of the authentication event log: the validation of what an export takes, and the walk
 * over the store's pages between its audit events.
 *
 * Nothing is read from the store and nothing is recorded until the first row is pulled. `requested` is recorded before that
 * first read, so a host with no audit hook exports nothing. The walk keeps its own paging: the cursor never leaves it, the
 * page size is the largest the host allows, and every row is checked against the scope and the filters before it is yielded.
 *
 * @layer Admin
 */

import { AUTH_ERROR_CODES, AuthException } from '@bymax-one/nest-auth'
import type { AdminAuditActor, IAuthEventRepository } from '@bymax-one/nest-auth'

import { invalid } from './account-admin-input'
import type { AdminAuditRunner } from './admin-audit-runner'
import { entries } from './audit-export-input'
import type { EventScope } from './auth-events-admin-cursor'
import { readEventQuery, TENANT_KEYS } from './auth-events-admin-input'
import type { EventQuery, EventReadBounds } from './auth-events-admin-input'
import { projectPage } from './auth-events-admin-rows'
import { readStore } from './auth-events-admin-store-read'
import type { AuthEventView, AuthEventsExportResult } from './auth-events-admin.types'

/** The audit action of an export. */
export const EXPORT_ACTION = 'auth.events.exported'

/**
 * The names an export takes: those of `TENANT_KEYS`, which include `limit` and `cursor`, and `signal`. It owns its paging, so a
 * `limit` or a `cursor` is in the set only to be refused right after.
 */
const EXPORT_KEYS: ReadonlySet<string> = new Set([...TENANT_KEYS, 'signal'])

/** What an export needs of the service that calls it. */
export interface ExportDeps {
  store: IAuthEventRepository
  audit: AdminAuditRunner
  timeoutMs: number
  hmacKey: string
  /** The most rows an export yields. */
  maxRows: number
  /** The rows asked of the store in one page. */
  pageSize: number
  /** Told once for each page that left rows out; the count goes to the audit record alone. */
  onDropped: () => void
}

/** An export that passed validation. */
export interface ExportQuery {
  query: EventQuery
  signal: AbortSignal | undefined
}

/**
 * Validates what an export takes, before any port is called.
 *
 * @param raw - What the caller passed.
 * @param bounds - The read side of the `events` options.
 * @returns The query and the caller's signal.
 * @throws {@link AuthException} `auth.validation` as {@link readEventQuery}, and for a `limit` or a `cursor`, which an export
 *   does not take, and a `signal` that is not an `AbortSignal`.
 */
export function readExportQuery(raw: unknown, bounds: EventReadBounds): ExportQuery {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw invalid()
  const read = entries(raw, EXPORT_KEYS)
  if (read.has('limit') || read.has('cursor')) throw invalid()
  const signal = read.get('signal')
  if (signal !== undefined && !(signal instanceof AbortSignal)) throw invalid()
  const rest = Object.fromEntries([...read].filter(([key]) => key !== 'signal'))
  return { query: readEventQuery(rest, bounds), signal }
}

/** The names of the filters a query carries, never their values. */
function filterNames(query: EventQuery): string[] {
  return Object.keys(query.filter)
    .filter((key) => key !== 'from' && key !== 'to')
    .sort()
}

/** The store's own refusal: a page that cannot be trusted. */
function untrusted(): AuthException {
  return new AuthException(AUTH_ERROR_CODES.SERVICE_UNAVAILABLE)
}

/** Runs a projection; a throw that is not a refusal, such as a getter of the store's row that throws, is a 503. */
function projected<Result>(project: () => Result): Result {
  try {
    return project()
  } catch (cause) {
    if (cause instanceof AuthException) throw cause
    throw new AuthException(AUTH_ERROR_CODES.SERVICE_UNAVAILABLE, undefined, { cause })
  }
}

/** One page of the walk: asked of the store, projected, and refused when the store cannot be trusted. */
async function readPage(
  deps: ExportDeps,
  ctx: {
    query: ExportQuery['query']
    scope: Extract<EventScope, { kind: 'tenant' }>
    signal?: AbortSignal | undefined
  },
  ask: { limit: number; cursor: string | undefined; sent: Set<string>; tally: { dropped: number } }
): Promise<ReturnType<typeof projectPage>> {
  const { query, scope, signal } = ctx
  const { limit, cursor, sent } = ask
  const answer = await readStore(
    deps.timeoutMs,
    (storeSignal) =>
      deps.store.list(
        {
          ...query.filter,
          tenantId: scope.tenantId,
          limit,
          ...(cursor === undefined ? {} : { cursor })
        },
        { signal: storeSignal }
      ),
    signal
  )
  const page = projected(() => projectPage(answer, { ...query, limit }, scope, deps.hmacKey))
  if (page.items.length + page.dropped > limit) throw untrusted()
  if (page.dropped > 0) deps.onDropped()
  ask.tally.dropped += page.dropped
  if (ask.tally.dropped > deps.maxRows) throw untrusted()
  if (page.next !== null) {
    if (sent.has(page.next)) throw untrusted()
    if (page.items.length === 0 && page.dropped === 0) throw untrusted()
    sent.add(page.next)
  }
  return page
}

/** Records the export as requested, with the scope, the window, the names of the filters and the cap, never a value. */
function openExport(
  deps: ExportDeps,
  query: ExportQuery['query'],
  actor: AdminAuditActor,
  target: { type: string; tenantId: string }
): ReturnType<ExportDeps['audit']['open']> {
  return deps.audit.open({
    action: EXPORT_ACTION,
    actor,
    target,
    details: {
      scope: 'tenant',
      from: query.filter.from,
      to: query.filter.to,
      filters: filterNames(query).join(','),
      maxRows: deps.maxRows
    }
  })
}

/**
 * Walks the pages of one export, between its audit events.
 *
 * It yields the views newest first, at most `maxRows`; `truncated` is set only when one more row existed. A consumer that
 * stops the iteration closes the audit `succeeded` with `completed: false`. An abort of `signal` throws its reason at the next
 * pull and closes the audit `failed` there, so a cut file is never taken for a whole one; a `return()` after the abort closes
 * `succeeded` with `completed: false`, and an abort with no further pull leaves `requested` alone. A signal already aborted at
 * the first pull throws its reason with nothing read and nothing recorded.
 *
 * @param deps - The store, the audit runner and the bounds.
 * @param exportQuery - The validated export.
 * @param scope - Which events the export covers.
 * @param actor - The caller as the audit trail names them.
 * @param target - What the audit trail names as the target.
 * @returns The rows and whether more matched than `maxRows` allowed.
 * @throws {@link AuthException} `auth.audit_unavailable` or `auth.audit_failed` before any read; `auth.service_unavailable` when
 *   the store throws, times out on a page, answers a malformed page, answers more rows than it was asked for, repeats a cursor,
 *   answers an empty page with a cursor or leaves out more rows than `maxRows`. The `signal`'s reason when it aborts.
 */
export async function* walkEvents(
  deps: ExportDeps,
  exportQuery: ExportQuery,
  scope: Extract<EventScope, { kind: 'tenant' }>,
  actor: AdminAuditActor,
  target: { type: string; tenantId: string }
): AsyncGenerator<AuthEventView, AuthEventsExportResult, undefined> {
  const { query, signal } = exportQuery
  const { maxRows } = deps
  signal?.throwIfAborted()
  const record = await openExport(deps, query, actor, target)
  let rows = 0
  const tally = { dropped: 0 }
  let truncated = false
  let ended = false
  try {
    const sent = new Set<string>()
    let cursor: string | undefined
    while (!truncated) {
      const limit = Math.min(deps.pageSize, maxRows - rows + 1)
      const page = await readPage(deps, { query, scope, signal }, { limit, cursor, sent, tally })
      for (const view of page.items) {
        signal?.throwIfAborted()
        if (rows >= maxRows) {
          truncated = true
          break
        }
        rows += 1
        yield view
      }
      if (page.next === null) break
      cursor = page.next
    }
    ended = true
  } catch (error) {
    ended = true
    await record.close('failed', { rows, dropped: tally.dropped, truncated, completed: false })
    throw error
  } finally {
    if (!ended)
      await record.close('succeeded', { rows, dropped: tally.dropped, truncated, completed: false })
  }
  await record.close('succeeded', { rows, dropped: tally.dropped, truncated, completed: true })
  return { rows, truncated }
}
