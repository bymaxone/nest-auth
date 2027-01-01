/**
 * @fileoverview The authentication event log for an operator console, through the host's event repository: the events of one
 * tenant or, for a platform actor, of several, newest first, the counts of them by reason and by address, an export of the
 * events as an async iterable, and the purge of the events older than an instant.
 *
 * It registers no controller and no guard. Every call takes the caller as an actor from the host's own verified token, is
 * audited through `onAdminAction` before the store is asked (an export from its first pull), and returns no address: the
 * view carries the network of the address and a handle.
 *
 * @layer Admin
 */

import { Inject, Injectable, Logger, Optional } from '@nestjs/common'

import {
  AUTH_ERROR_CODES,
  AUTH_EVENT_VOCABULARY,
  AuthException,
  BYMAX_AUTH_EVENT_REPOSITORY,
  BYMAX_AUTH_OPTIONS
} from '@bymax-one/nest-auth'
import type {
  AdminAuditActor,
  AuthEventType,
  IAuthEventRepository,
  ListAuthEventsParams,
  ResolvedOptions
} from '@bymax-one/nest-auth'

import { assertActor } from './admin-actor'
import type { AdminActorInput, AdminScope } from './admin-actor'
import { AdminAuditRunner } from './admin-audit-runner'
import type { AdminAuditedAction } from './admin-audit-runner'
import { readCountQuery } from './auth-events-admin-count-input'
import type { CountKind, CountQuery } from './auth-events-admin-count-input'
import { countAddresses, countReasons } from './auth-events-admin-counts'
import type { CountDeps, CountWhere } from './auth-events-admin-counts'
import { openCursor, sealCursor } from './auth-events-admin-cursor'
import type { EventScope } from './auth-events-admin-cursor'
import { readExportQuery, walkEvents } from './auth-events-admin-export'
import { readEventQuery } from './auth-events-admin-input'
import type { EventQuery } from './auth-events-admin-input'
import { purgeEvents, readPurgeQuery } from './auth-events-admin-purge'
import type { PurgeDeps } from './auth-events-admin-purge'
import { projectAcrossPage, projectPage } from './auth-events-admin-rows'
import type { ProjectedPage } from './auth-events-admin-rows'
import { readStore } from './auth-events-admin-store-read'
import type {
  AuthEventIpCounts,
  AuthEventReasonCounts,
  AuthEventsConfig,
  AuthEventsPage,
  AuthEventView,
  AuthEventViewAcrossTenants,
  CountAuthEventsAcrossTenantsInput,
  CountAuthEventsByIpAcrossTenantsInput,
  CountAuthEventsByIpInput,
  CountAuthEventsInput,
  AuthEventsExportResult,
  ExportAuthEventsInput,
  ListAuthEventsAcrossTenantsInput,
  ListAuthEventsInput,
  PurgeAuthEventsAcrossTenantsInput,
  PurgeAuthEventsInput,
  PurgeAuthEventsResult
} from './auth-events-admin.types'

/** The audit action of a read of the log. */
const READ_ACTION = 'auth.events.read'

/** What the audit record of a read holds: the scope, the window and the page, never a tenant id or a filter value. */
function auditDetails(
  query: EventQuery,
  audited: { scope: string; tenantCount: number }
): Readonly<Record<string, string | number | boolean | null>> {
  return {
    scope: audited.scope,
    tenantCount: audited.tenantCount,
    from: query.filter.from,
    to: query.filter.to,
    pageSize: query.limit,
    hasCursor: query.cursor !== undefined
  }
}

/** The scope of a count of one tenant. */
function tenantWhere(tenantId: string): CountWhere {
  return {
    scope: { tenantId },
    target: { type: 'auth_events', tenantId },
    kind: 'tenant',
    tenantCount: 1
  }
}

/**
 * What a count of one tenant requires of its caller: a dashboard actor of that tenant or a platform actor, or, for the
 * platform plane (the empty tenant id, which no tenant owns), a platform actor alone.
 */
function tenantScope(tenantId: string): AdminScope {
  return tenantId === '' ? { platformOnly: true } : { tenantId, requireTenant: true }
}

/** The scope of a count across tenants: the tenants named, or every tenant and the platform plane. */
function acrossWhere(query: CountQuery): CountWhere {
  const { tenantIds } = query
  return {
    scope: tenantIds === undefined ? {} : { tenantIds },
    target: { type: 'auth_events' },
    kind: tenantIds === undefined ? 'all' : 'tenants',
    tenantCount: tenantIds?.length ?? 0
  }
}

/** How far back the reachability probe looks, in milliseconds. */
const PROBE_WINDOW_MS = 1000

type EventsOptions = Pick<ResolvedOptions, 'events' | 'hmacKey'>

/** Reads the store's answer into the views of one kind of read. */
type Projector<View extends AuthEventView> = (
  answer: unknown,
  query: EventQuery,
  scope: EventScope,
  key: string
) => ProjectedPage<View>

/**
 * Reads, counts, exports and purges the authentication event log for an operator console.
 *
 * A dashboard actor reads only their own tenant and a platform actor reads any; the system caller is refused. Each page of
 * a list and each count is its own read and its own `onAdminAction` pair (`auth.events.read`), so a host with no
 * `onAdminAction` hook gets `503 auth.audit_unavailable` and the store is not asked. The e-mail address is returned in
 * full, so the host's controller must not log what these methods return. An export is audited by the same hook, from its
 * first pull, and a purge is audited before the store is asked (`auth.events.exported`, `auth.events.purged`).
 */
@Injectable()
export class AuthEventsAdminService {
  private readonly logger = new Logger('BymaxAuthAdmin')

  constructor(
    @Inject(BYMAX_AUTH_OPTIONS) private readonly options: EventsOptions,
    @Optional()
    @Inject(BYMAX_AUTH_EVENT_REPOSITORY)
    private readonly store: IAuthEventRepository | undefined,
    @Inject(AdminAuditRunner) private readonly audit: AdminAuditRunner
  ) {}

  /**
   * Reports whether the log can be read and every bound a read enforces. Holds no secret, and answers no event: when a
   * store is bound it is asked once for a single row, within `timeoutMs`, and what it returns is discarded unread.
   *
   * @returns The configuration report.
   */
  async describeConfig(): Promise<AuthEventsConfig> {
    const { events } = this.options
    const isStoreConfigured = this.isConfigured()
    return {
      isStoreConfigured,
      isStoreReachable: isStoreConfigured && (await this.probe()),
      types: [...events.types],
      reasons: Object.fromEntries(
        Object.entries(AUTH_EVENT_VOCABULARY).map(([type, reasons]) => [type, [...reasons]])
      ) as Record<AuthEventType, string[]>,
      maxWindowMs: events.maxWindowMs,
      maxLimit: events.maxLimit,
      defaultLimit: events.defaultLimit,
      timeoutMs: events.timeoutMs,
      retentionDays: events.retentionDays,
      maxExportRows: events.maxExportRows
    }
  }

  /**
   * Lists the events of one tenant, newest first.
   *
   * A row the store returns outside the tenant or the filters is left out and counted in the audit trail, so a page can hold
   * fewer rows than `limit`. A caller paging through results keeps the same `from` and `to`.
   *
   * @param params - The tenant, the window, the filters and the page.
   * @param actor - The caller: a dashboard actor of the same tenant, or a platform actor.
   * @returns One page of views.
   * @throws {@link AuthException} `auth.validation` for a malformed parameter, window or actor; `auth.forbidden` for a
   *   dashboard actor of another tenant or the system caller; `auth.feature_not_configured` when `events.enabled` is off or no
   *   repository is bound; `auth.audit_unavailable` or `auth.audit_failed` when the audit hook is missing or fails;
   *   `auth.service_unavailable` when the store fails, answers a malformed page or does not answer within `timeoutMs`.
   */
  async listEvents(params: ListAuthEventsInput, actor: AdminActorInput): Promise<AuthEventsPage> {
    const query = readEventQuery(params, this.options.events)
    const tenantId = query.tenantId as string
    const auditActor = assertActor(actor, { tenantId, requireTenant: true })
    const scope: EventScope = { kind: 'tenant', tenantId }
    return this.page(query, scope, auditActor, projectPage, {
      target: { type: 'auth_events', tenantId },
      scope: 'tenant',
      tenantCount: 1
    })
  }

  /**
   * Lists the events of several tenants, or of every tenant and the platform plane, newest first. Only a platform actor
   * may call: a dashboard actor and the system caller are refused before the store is asked.
   *
   * Each view names its tenant. A row of the platform plane carries the empty tenant, so a read that names `tenantIds`
   * never returns one and a read that names none does. A row the store returns outside the tenants named, or the filters,
   * is left out and counted in the audit trail. A caller paging through results keeps the same `from`, `to` and
   * `tenantIds`.
   *
   * @param params - The tenants, the window, the filters and the page.
   * @param actor - The caller: a platform actor.
   * @returns One page of views.
   * @throws {@link AuthException} As {@link AuthEventsAdminService.listEvents}, and `auth.validation` for a list of tenants
   *   that is empty, longer than 50, repeats a tenant or holds a malformed id.
   */
  async listEventsAcrossTenants(
    params: ListAuthEventsAcrossTenantsInput,
    actor: AdminActorInput
  ): Promise<AuthEventsPage<AuthEventViewAcrossTenants>> {
    const query = readEventQuery(params, this.options.events, true)
    const auditActor = assertActor(actor, { platformOnly: true })
    const { tenantIds } = query
    const scope: EventScope =
      tenantIds === undefined ? { kind: 'all' } : { kind: 'tenants', tenantIds }
    return this.page(query, scope, auditActor, projectAcrossPage, {
      target: { type: 'auth_events' },
      scope: tenantIds === undefined ? 'all' : 'tenants',
      tenantCount: tenantIds?.length ?? 0
    })
  }

  /**
   * Counts the events of one tenant by type and reason.
   *
   * @param params - The tenant (`''` for the platform plane), the window and, optionally, the types.
   * @param actor - The caller: a dashboard actor of the same tenant, or a platform actor; the platform plane (`''`) takes a
   *   platform actor alone.
   * @returns One row for each type and reason that has events.
   * @throws {@link AuthException} As {@link AuthEventsAdminService.listEvents}, except that `tenantId: ''` is the platform
   *   plane and answers `403 auth.forbidden` to a dashboard actor and to the system caller.
   */
  async countByReason(
    params: CountAuthEventsInput,
    actor: AdminActorInput
  ): Promise<AuthEventReasonCounts> {
    const query = this.countQuery(params, { across: false, byIp: false })
    const tenantId = query.tenantId as string
    const auditActor = assertActor(actor, tenantScope(tenantId))
    return countReasons(this.countDeps(), query, auditActor, tenantWhere(tenantId))
  }

  /**
   * Counts the events of several tenants, or of every tenant and the platform plane, by type and reason. Only a platform
   * actor may call.
   *
   * @param params - The tenants, the window and, optionally, the types.
   * @param actor - The caller: a platform actor.
   * @returns One row for each type and reason that has events.
   * @throws {@link AuthException} As {@link AuthEventsAdminService.listEventsAcrossTenants}.
   */
  async countByReasonAcrossTenants(
    params: CountAuthEventsAcrossTenantsInput,
    actor: AdminActorInput
  ): Promise<AuthEventReasonCounts> {
    const query = this.countQuery(params, { across: true, byIp: false })
    const auditActor = assertActor(actor, { platformOnly: true })
    return countReasons(this.countDeps(), query, auditActor, acrossWhere(query))
  }

  /**
   * Counts the events of one tenant by address, the busiest first. The address is never returned: each row carries its
   * network and a handle. `isComplete` is `false` when the store held more addresses than `topN`.
   *
   * @param params - The tenant (`''` for the platform plane), the window, the types (default `login_failed` and `lockout`)
   *   and `topN` (1 to 50, default 10).
   * @param actor - The caller: a dashboard actor of the same tenant, or a platform actor; the platform plane (`''`) takes a
   *   platform actor alone.
   * @returns The busiest addresses.
   * @throws {@link AuthException} As {@link AuthEventsAdminService.listEvents}, except that `tenantId: ''` is the platform
   *   plane and answers `403 auth.forbidden` to a dashboard actor and to the system caller.
   */
  async countByIp(
    params: CountAuthEventsByIpInput,
    actor: AdminActorInput
  ): Promise<AuthEventIpCounts> {
    const query = this.countQuery(params, { across: false, byIp: true })
    const tenantId = query.tenantId as string
    const auditActor = assertActor(actor, tenantScope(tenantId))
    return countAddresses(this.countDeps(), query, auditActor, tenantWhere(tenantId))
  }

  /**
   * Counts the events of several tenants, or of every tenant and the platform plane, by address. Only a platform actor
   * may call.
   *
   * @param params - The tenants, the window, the types and `topN`.
   * @param actor - The caller: a platform actor.
   * @returns The busiest addresses.
   * @throws {@link AuthException} As {@link AuthEventsAdminService.listEventsAcrossTenants}.
   */
  async countByIpAcrossTenants(
    params: CountAuthEventsByIpAcrossTenantsInput,
    actor: AdminActorInput
  ): Promise<AuthEventIpCounts> {
    const query = this.countQuery(params, { across: true, byIp: true })
    const auditActor = assertActor(actor, { platformOnly: true })
    return countAddresses(this.countDeps(), query, auditActor, acrossWhere(query))
  }

  /**
   * Deletes the events of one tenant, or of the platform plane (`tenantId: ''`), older than `before`, at most `limit` of them.
   * Only a platform actor may call. The purge is audited as `auth.events.purged`: nothing is deleted unless `requested` is
   * recorded, and a purge whose outcome the service cannot tell is recorded as `failed` with `outcomeUnknown` and never retried.
   *
   * @param params - The tenant, the boundary and the limit.
   * @param actor - The caller: a platform actor.
   * @returns How many events went, and whether none older remain.
   * @throws {@link AuthException} `auth.validation` for a malformed parameter or actor; `auth.forbidden` for a dashboard actor
   *   and the system caller; `auth.feature_not_configured` when `events.enabled` is off or no repository is bound;
   *   `auth.audit_unavailable` or `auth.audit_failed` when the audit hook is missing or fails; `auth.service_unavailable` when
   *   the store throws, answers something other than a count from zero to `limit` or does not answer within `timeoutMs`.
   */
  async purgeEvents(
    params: PurgeAuthEventsInput,
    actor: AdminActorInput
  ): Promise<PurgeAuthEventsResult> {
    const query = readPurgeQuery(params, false, Date.now())
    const auditActor = assertActor(actor, { platformOnly: true })
    return purgeEvents(this.purgeDeps(), query, auditActor)
  }

  /**
   * Deletes the events of every tenant and the platform plane older than `before`, at most `limit` of them. Only a platform
   * actor may call.
   *
   * @param params - The boundary and the limit.
   * @param actor - The caller: a platform actor.
   * @returns How many events went, and whether none older remain.
   * @throws {@link AuthException} As {@link AuthEventsAdminService.purgeEvents}.
   */
  async purgeEventsAcrossTenants(
    params: PurgeAuthEventsAcrossTenantsInput,
    actor: AdminActorInput
  ): Promise<PurgeAuthEventsResult> {
    const query = readPurgeQuery(params, true, Date.now())
    const auditActor = assertActor(actor, { platformOnly: true })
    return purgeEvents(this.purgeDeps(), query, auditActor)
  }

  /**
   * Exports the events of one tenant, or of the platform plane (`tenantId: ''`), newest first, as an
   * async iterable.
   *
   * Validation, the caller check and the configuration check run when the method is called; nothing
   * is read and nothing is recorded until the first row is pulled. Then `requested` is recorded, and
   * a host with no audit hook exports nothing. The export pages the store itself, at most
   * `events.maxExportRows` rows, and `truncated` is set only when one more row existed. A row the
   * store returns outside the tenant or the filters is left out and counted in the audit trail.
   *
   * A consumer that stops the iteration closes the audit `succeeded` with `completed: false`; one
   * that abandons the iterator without ending it leaves `requested` alone. Aborting `signal` makes the
   * next pull throw the signal's reason and close the audit `failed`: the iterator never returns a
   * summary for an export it cut short, so a cut file is never taken for a whole one. A `return()`
   * after the abort closes `succeeded` with `completed: false`, and an abort with no further pull
   * leaves `requested` alone. A signal already aborted at the first pull throws its reason with
   * nothing read and nothing recorded. An abort that lands after the
   * last row of the last page has nothing left to stop: the export finishes `succeeded` with
   * `completed: true`. The iterator returns `{ rows, truncated }`, which `for await` discards: read
   * it with `next()`.
   *
   * @param params - The tenant (`''` for the platform plane), the window, the filters and the
   *   signal. A `limit` or a `cursor` is refused.
   * @param actor - The caller: a dashboard actor of the same tenant, or a platform actor; the
   *   platform plane (`''`) takes a platform actor alone.
   * @returns The views, newest first.
   * @throws {@link AuthException} At the call: `auth.validation`, `auth.forbidden`,
   *   `auth.feature_not_configured`. On the first pull: `auth.audit_unavailable` and
   *   `auth.audit_failed`. While walking: `auth.service_unavailable` when the store throws, answers
   *   a malformed page, answers more rows than it was asked for, repeats a cursor, answers an empty
   *   page with a cursor, leaves out more rows than the cap or does not answer a page within
   *   `timeoutMs`; the `signal`'s reason when it aborts.
   */
  exportEvents(
    params: ExportAuthEventsInput,
    actor: AdminActorInput
  ): AsyncGenerator<AuthEventView, AuthEventsExportResult, undefined> {
    const { events } = this.options
    const exported = readExportQuery(params, events)
    const tenantId = exported.query.tenantId as string
    const auditActor = assertActor(actor, tenantScope(tenantId))
    const store = this.requireStore()
    return walkEvents(
      {
        store,
        audit: this.audit,
        timeoutMs: events.timeoutMs,
        hmacKey: this.options.hmacKey,
        maxRows: events.maxExportRows,
        pageSize: events.maxLimit,
        onDropped: () => {
          this.logger.warn('AUTH_EVENTS_STORE_OUT_OF_SCOPE')
        }
      },
      exported,
      { kind: 'tenant', tenantId },
      auditActor,
      { type: 'auth_events', tenantId }
    )
  }

  /** What a purge needs: the store, once the log is known to be on, the audit runner and the timeout. */
  private purgeDeps(): PurgeDeps {
    return {
      store: this.requireStore(),
      audit: this.audit,
      timeoutMs: this.options.events.timeoutMs
    }
  }

  /** Validates a count against the window and the types this host records. */
  private countQuery(params: unknown, kind: CountKind): CountQuery {
    const { events } = this.options
    return readCountQuery(params, { maxWindowMs: events.maxWindowMs, types: events.types }, kind)
  }

  /** What a count needs: the store, once the log is known to be on, the audit runner and the bounds. */
  private countDeps(): CountDeps {
    return {
      store: this.requireStore(),
      audit: this.audit,
      timeoutMs: this.options.events.timeoutMs,
      hmacKey: this.options.hmacKey
    }
  }

  /**
   * One audited read: the audit `requested` first, then the store under `timeoutMs`, then the rows that stay inside the
   * scope, then the audit `succeeded` or `failed`.
   */
  private async page<View extends AuthEventView>(
    query: EventQuery,
    scope: EventScope,
    auditActor: AdminAuditActor,
    project: Projector<View>,
    audited: { target: AdminAuditedAction['target']; scope: string; tenantCount: number }
  ): Promise<AuthEventsPage<View>> {
    const { hmacKey } = this.options
    const store = this.requireStore()
    const window = [query.fromMs, query.toMs] as const
    const resume =
      query.cursor === undefined
        ? undefined
        : openCursor(hmacKey, scope, query.filter, window, query.cursor)
    const record = await this.audit.open({
      action: READ_ACTION,
      actor: auditActor,
      target: audited.target,
      details: auditDetails(query, audited)
    })
    try {
      const page = this.project(
        project,
        await this.read(store, this.paramsOf(query, scope, resume)),
        query,
        scope
      )
      if (page.dropped > 0) this.logger.warn('AUTH_EVENTS_STORE_OUT_OF_SCOPE')
      await record.close('succeeded', { returned: page.items.length, dropped: page.dropped })
      return {
        items: page.items,
        nextCursor:
          page.next === null ? null : sealCursor(hmacKey, scope, query.filter, window, page.next)
      }
    } catch (error) {
      await record.close('failed')
      throw error
    }
  }

  /** The page of the store's answer; a throw while reading it, such as a getter that throws, is `service_unavailable`. */
  private project<View extends AuthEventView>(
    project: Projector<View>,
    answer: unknown,
    query: EventQuery,
    scope: EventScope
  ): ProjectedPage<View> {
    try {
      return project(answer, query, scope, this.options.hmacKey)
    } catch (cause) {
      if (cause instanceof AuthException) throw cause
      throw new AuthException(AUTH_ERROR_CODES.SERVICE_UNAVAILABLE, undefined, { cause })
    }
  }

  /** The parameters of the store's `list`: the filters, the scope as the port names it, the page. */
  private paramsOf(
    query: EventQuery,
    scope: EventScope,
    cursor: string | undefined
  ): ListAuthEventsParams {
    return {
      ...query.filter,
      ...(scope.kind === 'tenant' ? { tenantId: scope.tenantId } : {}),
      ...(scope.kind === 'tenants' ? { tenantIds: [...scope.tenantIds] } : {}),
      limit: query.limit,
      ...(cursor === undefined ? {} : { cursor })
    }
  }

  /** Whether events are on and a repository with a `list` is bound. */
  private isConfigured(): boolean {
    return this.options.events.enabled && typeof this.store?.list === 'function'
  }

  /** The store, or the refusal for a host that records no events. */
  private requireStore(): IAuthEventRepository {
    if (!this.isConfigured() || this.store === undefined) {
      throw new AuthException(AUTH_ERROR_CODES.FEATURE_NOT_CONFIGURED)
    }
    return this.store
  }

  /** Asks the store once for one row, within the timeout; what it returns is discarded unread. */
  private async probe(): Promise<boolean> {
    const to = Date.now()
    try {
      await this.read(this.requireStore(), {
        from: new Date(to - PROBE_WINDOW_MS).toISOString(),
        to: new Date(to).toISOString(),
        tenantId: '',
        limit: 1
      })
      return true
    } catch {
      return false
    }
  }

  /** One `list` of the store under `timeoutMs`. */
  private read(store: IAuthEventRepository, params: ListAuthEventsParams): Promise<unknown> {
    return readStore(this.options.events.timeoutMs, (signal) => store.list(params, { signal }))
  }
}
