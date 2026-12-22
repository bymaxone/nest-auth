/**
 * @fileoverview The server-side export of the workspace audit trail, audited as one action.
 *
 * Each method returns an async iterable of the trail's own rows, newest first, read page by page
 * through the public `WorkspaceAuditService` with the window fixed once and passed on every page, so
 * rows written during the walk never appear and none repeats or is skipped. Nothing is read, and
 * nothing is recorded, until the first row is pulled; `requested` is recorded before that first
 * read and a hook that refuses stops the export. The host serializes the rows.
 *
 * @layer Admin
 */

import { Inject, Injectable, Optional } from '@nestjs/common'

import {
  AUTH_ERROR_CODES,
  AuthException,
  BYMAX_AUTH_OPTIONS,
  BYMAX_AUTH_WORKSPACE_AUDIT_REPOSITORY,
  WorkspaceAccessService,
  WorkspaceAuditService
} from '@bymax-one/nest-auth'
import type {
  AdminAuditActor,
  IWorkspaceAuditRepository,
  PlatformWorkspaceAuditView,
  ResolvedOptions,
  TenantWorkspaceAuditView,
  WorkspaceAuditView
} from '@bymax-one/nest-auth'

import { resolveAuditWindow } from '../server/utils/audit-window'
import { IntrinsicPromise } from '../server/utils/captured-builtins'
import { assertActor } from './admin-actor'
import type { AdminActorInput } from './admin-actor'
import { AdminAuditRunner } from './admin-audit-runner'
import { filterNames, readExport } from './audit-export-input'
import type { ReadExport } from './audit-export-input'
import { boundedRace } from './bounded-race'

/** The action every export is audited as. */
export const WORKSPACE_AUDIT_EXPORT_ACTION = 'auth.workspace_audit.exported'

/** How long one page of the walk may take, in milliseconds. */
export const AUDIT_EXPORT_PAGE_TIMEOUT_MS = 30_000

/** Most rows the trail answers in one page. */
const PAGE_SIZE = 100

/** What an export's iterator returns once it is done. */
export interface AuditExportResult {
  /** How many rows were yielded. */
  rows: number
  /** Whether more rows matched than `workspaces.maxExportRows` allowed. */
  truncated: boolean
}

/** What every export call may name besides the scope. */
export interface AuditExportFilter {
  /** Inclusive start of the window, an ISO-8601 instant. Default: 30 days before `to`. */
  from?: string
  /** Exclusive end of the window, an ISO-8601 instant. Default: now. */
  to?: string
  /** Only events of these types. */
  types?: readonly string[]
  /** Only events this user made. */
  actorUserId?: string
  /** Only events about this member. */
  subjectUserId?: string
  /** Ends the export when aborted: before a page, or while one is awaited. */
  signal?: AbortSignal
}

/** The call of {@link AuthAuditExportService.exportWorkspaceAudit}. */
export interface WorkspaceAuditExportInput extends AuditExportFilter {
  tenantId: string
  workspaceId: string
  /** A dashboard administrator of the tenant, who must hold `viewAudit` in the workspace now. */
  actor: AdminActorInput
}

/** The call of {@link AuthAuditExportService.exportTenantAudit}. */
export interface TenantAuditExportInput extends AuditExportFilter {
  tenantId: string
  /** The caller, of the tenant. */
  actor: AdminActorInput
}

/** The call of {@link AuthAuditExportService.exportPlatformAudit}. */
export interface PlatformAuditExportInput extends AuditExportFilter {
  /** A platform administrator. */
  actor: AdminActorInput
}

/** One page of a read, newest first. */
interface Page<R> {
  items: R[]
  nextCursor: string | null
}

/** Everything one walk needs, fixed before the first row is pulled. */
interface ExportPlan<R> {
  actor: AdminAuditActor
  target: { type: string; id?: string; tenantId?: string }
  details: Record<string, string | number | boolean | null>
  signal: AbortSignal | undefined
  authorize?: () => Promise<void>
  page: (cursor: string | undefined, limit: number) => Promise<Page<R>>
}

/** The pending wait, ended by `signal` when it aborts first. */
function abortable<T>(work: Promise<T>, signal: AbortSignal | undefined): Promise<T> {
  if (signal === undefined) return work
  return new IntrinsicPromise<T>((resolve, reject) => {
    const onAbort = (): void => {
      reject(signal.reason)
    }
    const run = async (): Promise<void> => {
      try {
        resolve(await work)
      } catch (error: unknown) {
        reject(error)
      } finally {
        signal.removeEventListener('abort', onAbort)
      }
    }
    signal.addEventListener('abort', onAbort, { once: true })
    void run()
  })
}

/** One page, within the page bound and the signal. */
async function within<T>(read: () => Promise<T>, signal: AbortSignal | undefined): Promise<T> {
  signal?.throwIfAborted()
  const bounded = await boundedRace(() => abortable(read(), signal), AUDIT_EXPORT_PAGE_TIMEOUT_MS)
  if ('timedOut' in bounded) throw new AuthException(AUTH_ERROR_CODES.SERVICE_UNAVAILABLE)
  return bounded.settled
}

/**
 * The export of the audit trail of a workspace, of a tenant and of every tenant.
 *
 * It registers no route. The host decides who may call the tenant and platform methods, and
 * serializes the rows; the workspace method also checks, uncached, that the caller may read the trail.
 */
@Injectable()
export class AuthAuditExportService {
  constructor(
    private readonly audit: AdminAuditRunner,
    @Inject(BYMAX_AUTH_OPTIONS) private readonly options: Pick<ResolvedOptions, 'workspaces'>,
    @Optional() private readonly trail?: WorkspaceAuditService,
    @Optional() private readonly access?: WorkspaceAccessService,
    @Optional()
    @Inject(BYMAX_AUTH_WORKSPACE_AUDIT_REPOSITORY)
    private readonly repository?: IWorkspaceAuditRepository
  ) {}

  /**
   * Exports one workspace's trail.
   *
   * The caller must be a dashboard administrator of the tenant, and a member of the workspace who
   * holds `permissions.viewAudit` now: the same refusals the route's guard gives, read from the
   * repositories and not the cache. Invited addresses are masked exactly as in the list. A workspace
   * pending deletion can be exported.
   *
   * Pulling the first row records `requested`; a closing event follows when the walk ends. A consumer
   * that stops early closes it as `succeeded` with `completed: false`; one that abandons the iterator
   * without ending it leaves `requested` alone. The iterator returns `{ rows, truncated }`, which
   * `for await` discards: read it with `next()`. A page that kept no row while the repository reports
   * more ends the walk without `truncated`.
   *
   * @param input - The scope, the caller, the window and the filters. Unknown names are refused.
   * @returns The rows, newest first, at most `workspaces.maxExportRows`.
   * @throws {@link AuthException} `auth.validation`, `auth.forbidden` (not a dashboard actor of the
   *   tenant), `auth.feature_not_configured` (no audit repository), then on the first pull the
   *   workspace refusals, `auth.audit_unavailable`, `auth.audit_failed` and `auth.service_unavailable`
   *   when a page takes over 30 seconds.
   */
  exportWorkspaceAudit(
    input: WorkspaceAuditExportInput
  ): AsyncGenerator<WorkspaceAuditView, AuditExportResult, undefined> {
    const read = readExport(input, ['tenantId', 'workspaceId'])
    const { tenantId, workspaceId } = read.ids as { tenantId: string; workspaceId: string }
    const trail = this.trailOf()
    const actor = assertActor(read.actor, { tenantId, requireTenant: true })
    if (actor.plane !== 'dashboard') throw new AuthException(AUTH_ERROR_CODES.FORBIDDEN)
    const access = this.access
    const group = this.options.workspaces
    if (access === undefined || group === undefined) {
      throw new AuthException(AUTH_ERROR_CODES.FEATURE_NOT_CONFIGURED)
    }
    const viewer = { userId: actor.id, role: '' }
    const span = this.windowOf(read)
    return this.walk({
      actor,
      target: { type: 'workspace_audit', id: workspaceId, tenantId },
      details: this.detailsOf(read, span),
      signal: read.signal,
      authorize: async () => {
        const member = await access.assertStillAuthorized(
          { tenantId, workspaceId, actorUserId: actor.id },
          group.permissions.viewAudit,
          { allowPending: true }
        )
        viewer.userId = member.userId
        viewer.role = member.role
      },
      page: (cursor, limit) =>
        trail.list(
          { tenantId, workspaceId },
          { ...viewer },
          {
            ...span,
            ...this.filterOf(read),
            ...this.pageOf(cursor, limit)
          }
        )
    })
  }

  /**
   * Exports the trail of every workspace of one tenant.
   *
   * A dashboard administrator may export only their own tenant; a platform administrator may name any.
   * The host decides who may call. Otherwise as {@link exportWorkspaceAudit}.
   *
   * @param input - The tenant, the caller, the window and the filters. Unknown names are refused.
   * @returns The rows, each with its workspace, newest first.
   * @throws {@link AuthException} As {@link exportWorkspaceAudit}, and `auth.feature_not_configured`
   *   when the repository cannot list a tenant.
   */
  exportTenantAudit(
    input: TenantAuditExportInput
  ): AsyncGenerator<TenantWorkspaceAuditView, AuditExportResult, undefined> {
    const read = readExport(input, ['tenantId'])
    const { tenantId } = read.ids as { tenantId: string }
    const trail = this.trailOf()
    if (this.repository?.listForTenant === undefined) {
      throw new AuthException(AUTH_ERROR_CODES.FEATURE_NOT_CONFIGURED)
    }
    const actor = assertActor(read.actor, { tenantId, requireTenant: true })
    const span = this.windowOf(read)
    return this.walk({
      actor,
      target: { type: 'workspace_audit', tenantId },
      details: this.detailsOf(read, span),
      signal: read.signal,
      page: (cursor, limit) =>
        trail.listForTenant({
          tenantId,
          ...span,
          ...this.filterOf(read),
          ...this.pageOf(cursor, limit)
        })
    })
  }

  /**
   * Exports the trail of every workspace of every tenant. Only a platform administrator may call.
   * Otherwise as {@link exportTenantAudit}.
   *
   * @param input - The caller, the window and the filters. Unknown names are refused.
   * @returns The rows, each with its tenant and workspace, newest first.
   * @throws {@link AuthException} As {@link exportTenantAudit}; `auth.forbidden` for any caller that
   *   is not a platform administrator.
   */
  exportPlatformAudit(
    input: PlatformAuditExportInput
  ): AsyncGenerator<PlatformWorkspaceAuditView, AuditExportResult, undefined> {
    const read = readExport(input, [])
    const trail = this.trailOf()
    if (this.repository?.listAcrossTenants === undefined) {
      throw new AuthException(AUTH_ERROR_CODES.FEATURE_NOT_CONFIGURED)
    }
    const actor = assertActor(read.actor, { platformOnly: true })
    const span = this.windowOf(read)
    return this.walk({
      actor,
      target: { type: 'workspace_audit' },
      details: this.detailsOf(read, span),
      signal: read.signal,
      page: (cursor, limit) =>
        trail.listAcrossTenants({
          ...span,
          ...this.filterOf(read),
          ...this.pageOf(cursor, limit)
        })
    })
  }

  /** The trail service, or the refusal that none is bound. */
  private trailOf(): WorkspaceAuditService {
    if (this.trail === undefined) throw new AuthException(AUTH_ERROR_CODES.FEATURE_NOT_CONFIGURED)
    return this.trail
  }

  /**
   * The window, resolved once by the list's own rules so every page reads the same one, and so the
   * event holds canonical instants and never the caller's text.
   */
  private windowOf(read: ReadExport): { from: string; to: string } {
    const window = resolveAuditWindow(read, Date.now())
    if ('field' in window) {
      throw new AuthException(AUTH_ERROR_CODES.VALIDATION, [
        { field: window.field, message: window.message }
      ])
    }
    return window
  }

  /** The filters of the call, as the trail's query takes them. */
  private filterOf(read: ReadExport): {
    types?: string[]
    actorUserId?: string
    subjectUserId?: string
  } {
    return {
      ...(read.types === undefined ? {} : { types: read.types }),
      ...(read.actorUserId === undefined ? {} : { actorUserId: read.actorUserId }),
      ...(read.subjectUserId === undefined ? {} : { subjectUserId: read.subjectUserId })
    }
  }

  /** The page of a read. */
  private pageOf(cursor: string | undefined, limit: number): { cursor?: string; limit: number } {
    return { ...(cursor === undefined ? {} : { cursor }), limit }
  }

  /** What the `requested` event keeps: the window and the names of the filters, never their values. */
  private detailsOf(
    read: ReadExport,
    span: { from: string; to: string }
  ): Record<string, string | number | boolean | null> {
    return { ...span, filters: filterNames(read), maxRows: this.maxRows() }
  }

  /** The most rows one export yields. */
  private maxRows(): number {
    return this.options.workspaces?.maxExportRows ?? 10_000
  }

  /**
   * The walk: authorize, record `requested`, then page until the trail, the cap or the consumer ends
   * it. The caller is authorized again before every page, within the same bounds as the page.
   */
  private async *walk<R>(plan: ExportPlan<R>): AsyncGenerator<R, AuditExportResult, undefined> {
    const authorize = plan.authorize
    if (authorize !== undefined) await within(authorize, plan.signal)
    const record = await this.audit.open({
      action: WORKSPACE_AUDIT_EXPORT_ACTION,
      actor: plan.actor,
      target: plan.target,
      details: plan.details
    })
    const max = this.maxRows()
    let rows = 0
    let truncated = false
    let ended = false
    try {
      let cursor: string | undefined
      while (!truncated) {
        if (authorize !== undefined) await within(authorize, plan.signal)
        const limit = Math.min(PAGE_SIZE, max - rows + 1)
        const page = await within(() => plan.page(cursor, limit), plan.signal)
        for (const row of page.items) {
          if (rows >= max) {
            truncated = true
            break
          }
          rows += 1
          yield row
        }
        if (page.nextCursor === null) break
        cursor = page.nextCursor
      }
      ended = true
    } catch (error) {
      ended = true
      await record.close('failed', { rows, truncated, completed: false })
      throw error
    } finally {
      if (!ended) await record.close('succeeded', { rows, truncated, completed: false })
    }
    await record.close('succeeded', { rows, truncated, completed: true })
    return { rows, truncated }
  }
}
