/**
 * @fileoverview The read side of the authentication event log for an operator console: the events of one tenant, newest
 * first, through the host's event repository.
 *
 * It registers no controller and no guard. Every read takes the caller as an actor from the host's own verified token, is
 * audited through `onAdminAction` before the store is asked, and returns no address: the view carries the network of the
 * address and a handle.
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
  AuthEventType,
  IAuthEventRepository,
  ListAuthEventsParams,
  ResolvedOptions
} from '@bymax-one/nest-auth'

import { assertActor } from './admin-actor'
import type { AdminActorInput } from './admin-actor'
import { AdminAuditRunner } from './admin-audit-runner'
import { openCursor, sealCursor } from './auth-events-admin-cursor'
import type { EventScope } from './auth-events-admin-cursor'
import { readEventQuery } from './auth-events-admin-input'
import type { EventQuery } from './auth-events-admin-input'
import { projectPage } from './auth-events-admin-rows'
import type { ProjectedPage } from './auth-events-admin-rows'
import type {
  AuthEventsConfig,
  AuthEventsPage,
  ListAuthEventsInput
} from './auth-events-admin.types'
import { boundedRace } from './bounded-race'

/** The audit action of a read of the log. */
const READ_ACTION = 'auth.events.read'

/** How far back the reachability probe looks, in milliseconds. */
const PROBE_WINDOW_MS = 1000

type EventsOptions = Pick<ResolvedOptions, 'events' | 'hmacKey'>

/**
 * Reads the authentication event log for an operator console.
 *
 * A dashboard actor reads only their own tenant and a platform actor reads any; the system caller is refused. Each page is
 * its own read and its own `onAdminAction` pair (`auth.events.read`), so a host with no `onAdminAction` hook gets
 * `503 auth.audit_unavailable` and the store is not asked. The e-mail address is returned in full, so the host's controller
 * must not log what these methods return.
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
      retentionDays: events.retentionDays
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
    const { events, hmacKey } = this.options
    const query = readEventQuery(params, events)
    const tenantId = query.tenantId as string
    const auditActor = assertActor(actor, { tenantId, requireTenant: true })
    const store = this.requireStore()
    const scope: EventScope = { kind: 'tenant', tenantId }
    const window = [query.fromMs, query.toMs] as const
    const resume =
      query.cursor === undefined
        ? undefined
        : openCursor(hmacKey, scope, query.filter, window, query.cursor)
    const record = await this.audit.open({
      action: READ_ACTION,
      actor: auditActor,
      target: { type: 'auth_events', tenantId },
      details: {
        scope: 'tenant',
        tenantCount: 1,
        from: query.filter.from,
        to: query.filter.to,
        pageSize: query.limit,
        hasCursor: query.cursor !== undefined
      }
    })
    try {
      const page = this.project(
        await this.read(store, this.paramsOf(query, tenantId, resume)),
        query,
        scope
      )
      if (page.dropped > 0)
        this.logger.warn(`AUTH_EVENTS_STORE_OUT_OF_SCOPE dropped=${page.dropped}`)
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
  private project(answer: unknown, query: EventQuery, scope: EventScope): ProjectedPage {
    try {
      return projectPage(answer, query, scope, this.options.hmacKey)
    } catch (cause) {
      if (cause instanceof AuthException) throw cause
      throw new AuthException(AUTH_ERROR_CODES.SERVICE_UNAVAILABLE, undefined, { cause })
    }
  }

  /** The parameters of the store's `list`. */
  private paramsOf(
    query: EventQuery,
    tenantId: string,
    cursor: string | undefined
  ): ListAuthEventsParams {
    return {
      ...query.filter,
      tenantId,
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

  /** One `list` of the store under `timeoutMs`: the signal tells the store to stop and the race bounds a store that ignores it. */
  private async read(store: IAuthEventRepository, params: ListAuthEventsParams): Promise<unknown> {
    const { timeoutMs } = this.options.events
    const signal = AbortSignal.timeout(timeoutMs)
    let bounded
    try {
      bounded = await boundedRace(() => store.list(params, { signal }), timeoutMs)
    } catch (cause) {
      throw new AuthException(AUTH_ERROR_CODES.SERVICE_UNAVAILABLE, undefined, { cause })
    }
    if ('timedOut' in bounded) throw new AuthException(AUTH_ERROR_CODES.SERVICE_UNAVAILABLE)
    return bounded.settled
  }
}
