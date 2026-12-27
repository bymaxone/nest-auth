/**
 * @fileoverview The server-side export of the workspace audit trail, audited as one action.
 *
 * Each method returns an async iterable of the trail's own rows, newest first, read page by page
 * through the public `WorkspaceAuditService` with the window fixed once and passed on every page, so
 * a row written after the window's end never appears and none repeats or is skipped; a row appended
 * late with a time inside the window can still appear on a page not yet read. Nothing is read from the
 * trail, and nothing is recorded, until the first row is pulled; `requested` is recorded before that first
 * read and a hook that refuses stops the export. The host serializes the rows.
 *
 * @layer Admin
 */

import { Inject, Injectable, Optional } from '@nestjs/common'

import {
  AUTH_ERROR_CODES,
  AuthException,
  BYMAX_AUTH_OPTIONS,
  WorkspaceAccessService,
  WorkspaceAuditService
} from '@bymax-one/nest-auth'
import type {
  AdminAuditActor,
  PlatformWorkspaceAuditView,
  ResolvedOptions,
  TenantWorkspaceAuditView,
  WorkspaceAuditView
} from '@bymax-one/nest-auth'

import { IntrinsicPromise } from '../server/utils/captured-builtins'
import { assertActor } from './admin-actor'
import type { AdminActorInput } from './admin-actor'
import { AdminAuditRunner } from './admin-audit-runner'
import { filterNames, idOf, readExport } from './audit-export-input'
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

/** Everything one walk needs, fixed before the first row is pulled. `A` is what the check answers. */
interface ExportPlan<R, A> {
  actor: AdminAuditActor
  target: { type: string; id?: string; tenantId?: string }
  details: Record<string, string | number | boolean | null>
  /** The most rows the export yields: `workspaces.maxExportRows`. */
  maxRows: number
  signal: AbortSignal | undefined
  /** The caller's check, made before the first page and again before each one. */
  authorize: () => Promise<A>
  page: (cursor: string | undefined, limit: number, authorized: A) => Promise<Page<R>>
}

/** The pending wait, ended by `signal` when it aborts first, and the release of its listener. */
function abortable<T>(
  work: Promise<T>,
  signal: AbortSignal | undefined
): { settled: Promise<T>; release: () => void } {
  if (signal === undefined) return { settled: work, release: () => undefined }
  let onAbort: () => void
  const settled = new IntrinsicPromise<T>((resolve, reject) => {
    onAbort = (): void => {
      reject(signal.reason)
    }
    signal.addEventListener('abort', onAbort)
    // `resolve(work)` would lock the outcome to the work, and the abort could no longer end the wait.
    const follow = async (): Promise<void> => {
      try {
        resolve(await work)
      } catch (error: unknown) {
        reject(error)
      }
    }
    void follow()
  })
  return { settled, release: () => signal.removeEventListener('abort', onAbort) }
}

/** The check of a method that asks the caller nothing beyond who they are. */
const noCheck = async (): Promise<undefined> => undefined

/** One page, within the page bound and the signal. */
async function within<T>(read: () => Promise<T>, signal: AbortSignal | undefined): Promise<T> {
  signal?.throwIfAborted()
  const { settled, release } = abortable(read(), signal)
  try {
    const bounded = await boundedRace(() => settled, AUDIT_EXPORT_PAGE_TIMEOUT_MS)
    if ('timedOut' in bounded) throw new AuthException(AUTH_ERROR_CODES.SERVICE_UNAVAILABLE)
    return bounded.settled
  } finally {
    release()
  }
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
    @Optional() private readonly access?: WorkspaceAccessService
  ) {}

  /**
   * Exports one workspace's trail.
   *
   * The caller must be a dashboard administrator of the tenant, and a member of the workspace who
   * holds `permissions.viewAudit` now: the same refusals the route's guard gives, read from the
   * repositories and not the cache. The check repeats before every page, and the masking follows the
   * role it returns; a refusal midway ends the export and closes it `failed`. Invited addresses are
   * masked exactly as in the list. A workspace pending deletion can be exported by its owner only.
   * A `types` value no trail has is refused on the first page read, after `requested`, so that
   * export closes `failed` with no row. Only a cursor equal to the one just sent is detected: a
   * repository that alternates between pages repeats rows up to the cap. Aborting `signal` writes
   * no closing event by itself: it closes `failed` at the next `next()` and `succeeded` with
   * `completed: false` at `return()`. An abort that lands after the last row of the last page has no
   * row left to stop, so the walk finishes `succeeded` with `completed: true`.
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
    const tenantId = idOf(read, 'tenantId')
    const workspaceId = idOf(read, 'workspaceId')
    const { trail, max } = this.trailOf()
    const actor = assertActor(read.actor, { tenantId })
    if (actor.plane !== 'dashboard') throw new AuthException(AUTH_ERROR_CODES.FORBIDDEN)
    const access = this.access
    const group = this.options.workspaces
    // Read once: the hook receives the actor object, and a hook that rewrote it must not change whose
    // role the later pages check.
    const actorUserId = actor.id
    if (access === undefined || group === undefined) {
      throw new AuthException(AUTH_ERROR_CODES.FEATURE_NOT_CONFIGURED)
    }
    const span = trail.resolveWindow(read)
    return this.walk({
      actor,
      target: { type: 'workspace_audit', id: workspaceId, tenantId },
      details: this.detailsOf(read, span, max),
      maxRows: max,
      signal: read.signal,
      authorize: async () => {
        const member = await access.assertStillAuthorized(
          { tenantId, workspaceId, actorUserId },
          group.permissions.viewAudit,
          { allowPending: true }
        )
        return { userId: member.userId, role: member.role }
      },
      page: (cursor, limit, viewer) =>
        trail.list({ tenantId, workspaceId }, viewer, {
          ...span,
          ...this.filterOf(read),
          ...this.pageOf(cursor, limit)
        })
    })
  }

  /**
   * Exports the trail of every workspace of one tenant.
   *
   * A dashboard administrator may export only their own tenant; a platform administrator may name any.
   * The host decides who may call, and the actor is checked once, at the call, not before each
   * page: a host that revokes the administrator during a walk must abort `signal` to stop it.
   * Otherwise as {@link exportWorkspaceAudit}.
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
    const tenantId = idOf(read, 'tenantId')
    const { trail, max } = this.trailOf()
    if (!trail.reads().tenant) {
      throw new AuthException(AUTH_ERROR_CODES.FEATURE_NOT_CONFIGURED)
    }
    const actor = assertActor(read.actor, { tenantId })
    const span = trail.resolveWindow(read)
    return this.walk({
      actor,
      target: { type: 'workspace_audit', tenantId },
      details: this.detailsOf(read, span, max),
      maxRows: max,
      signal: read.signal,
      authorize: noCheck,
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
   * The actor is checked once, at the call, as in {@link exportTenantAudit}, and otherwise as it.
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
    const { trail, max } = this.trailOf()
    if (!trail.reads().platform) {
      throw new AuthException(AUTH_ERROR_CODES.FEATURE_NOT_CONFIGURED)
    }
    // A dashboard actor names a tenant and this call names none, so the check refuses it as forbidden.
    const actor = assertActor(read.actor, {})
    const span = trail.resolveWindow(read)
    return this.walk({
      actor,
      target: { type: 'workspace_audit' },
      details: this.detailsOf(read, span, max),
      maxRows: max,
      signal: read.signal,
      authorize: noCheck,
      page: (cursor, limit) =>
        trail.listAcrossTenants({
          ...span,
          ...this.filterOf(read),
          ...this.pageOf(cursor, limit)
        })
    })
  }

  /**
   * The trail service and the row cap, or the refusal that the feature is not configured. A bound
   * trail implies the `workspaces` group, since the trail's constructor throws without it.
   */
  private trailOf(): { trail: WorkspaceAuditService; max: number } {
    const group = this.options.workspaces
    if (this.trail === undefined || group === undefined) {
      throw new AuthException(AUTH_ERROR_CODES.FEATURE_NOT_CONFIGURED)
    }
    return { trail: this.trail, max: group.maxExportRows }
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
    span: { from: string; to: string },
    max: number
  ): Record<string, string | number | boolean | null> {
    return { ...span, filters: filterNames(read), maxRows: max }
  }

  /**
   * The walk: authorize, record `requested`, then page until the trail, the cap or the consumer ends
   * it. The workspace method authorizes the caller again before every page, within the same bounds
   * as the page; the tenant and platform methods authorize once, at the call.
   */
  private async *walk<R, A>(
    plan: ExportPlan<R, A>
  ): AsyncGenerator<R, AuditExportResult, undefined> {
    const authorize = plan.authorize
    await within(authorize, plan.signal)
    const record = await this.audit.open({
      action: WORKSPACE_AUDIT_EXPORT_ACTION,
      actor: plan.actor,
      target: plan.target,
      details: plan.details
    })
    const max = plan.maxRows
    let rows = 0
    let truncated = false
    let ended = false
    try {
      let cursor: string | undefined
      while (!truncated) {
        const authorized = await within(authorize, plan.signal)
        const limit = Math.min(PAGE_SIZE, max - rows + 1)
        const page = await within(() => plan.page(cursor, limit, authorized), plan.signal)
        if (page.nextCursor === cursor) {
          // A repository that answers the cursor it was given would repeat its rows up to the cap.
          throw new AuthException(AUTH_ERROR_CODES.INTERNAL)
        }
        for (const row of page.items) {
          plan.signal?.throwIfAborted()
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
