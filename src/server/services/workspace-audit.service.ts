/**
 * @fileoverview Reads a workspace's audit trail, and the same trail across a tenant or across all
 * tenants for an application's own administrative controllers.
 *
 * @layer Service
 */

import { Inject, Injectable, Logger } from '@nestjs/common'

import {
  BYMAX_AUTH_OPTIONS,
  GUARDED_USER_REPOSITORY,
  GUARDED_WORKSPACE_AUDIT_REPOSITORY
} from '../bymax-auth.constants'
import type { ResolvedOptions } from '../config/resolved-options'
import type { ResolvedWorkspaceOptions } from '../config/workspace-options'
import {
  WORKSPACE_AUDIT_DEFAULT_WINDOW_MS,
  WORKSPACE_AUDIT_MAX_WINDOW_MS,
  WORKSPACE_AUDIT_TYPES
} from '../constants/workspace-audit'
import { AUTH_ERROR_CODES, type AuthErrorCode } from '../errors/auth-error-codes'
import { AuthException } from '../errors/auth-exception'
import type { WorkspaceActor } from '../interfaces/acting-member.interface'
import type { IUserRepository, SafeAuthUser } from '../interfaces/user-repository.interface'
import type {
  IWorkspaceAuditRepository,
  StoredWorkspaceAuditEvent,
  WorkspaceAuditFilter,
  WorkspaceAuditPage,
  WorkspaceAuditCrossTenantPosition,
  WorkspaceAuditPosition,
  WorkspaceAuditType
} from '../interfaces/workspace-audit-repository.interface'
import type { WorkspaceAuditEvent } from '../interfaces/workspace-audit.interface'
import type { WorkspaceRef } from '../interfaces/workspace-repository.interface'
import { logAuditAppend } from '../observability/log-event'
import { mapBounded } from '../utils/bounded-all'
import { inWorkspace } from '../utils/host-scope'
import { PinnedAll, checked, detached, pinned } from '../utils/settle'
import { acceptsWorkspaceRole } from '../utils/workspace-access-decision'
import { readTenantAccounts } from '../utils/workspace-accounts'
import {
  decodeWorkspaceCursor,
  decodeWorkspaceTieCursor,
  encodeWorkspaceCursor,
  encodeWorkspaceTieCursor,
  readWorkspacePosition,
  workspacePositionOf,
  workspaceQueryKey
} from '../utils/workspace-cursor'
import type {
  WorkspaceAuditPersonView,
  WorkspaceAuditResponse,
  WorkspaceAuditView
} from '../utils/workspace-views'
import { pageSize } from './membership.service'

/** What a caller may narrow an audit read by, as it arrives: every part optional. */
export interface WorkspaceAuditQuery {
  /** Inclusive lower bound, an ISO-8601 instant. Default: 30 days before `to`. */
  from?: string
  /** Exclusive upper bound, an ISO-8601 instant. Default: now. */
  to?: string
  /** Only events of these types. Absent or empty: every type. */
  types?: readonly string[]
  /** Only events this user made. */
  actorUserId?: string
  /** Only events about this member. */
  subjectUserId?: string
  /** The `nextCursor` of the previous page. Anything else restarts from the first page. */
  cursor?: string
  /** Page size, 1 to 100. Default: 50. */
  limit?: number
}

/** A row of {@link WorkspaceAuditService.listForTenant}: the trail row and the workspace it is in. */
export interface TenantWorkspaceAuditView extends WorkspaceAuditView {
  workspaceId: string
  /** The workspace's name now. */
  workspaceName: string
}

/** A row of {@link WorkspaceAuditService.listAcrossTenants}: a tenant row and the tenant it is in. */
export interface PlatformWorkspaceAuditView extends TenantWorkspaceAuditView {
  tenantId: string
}

/** The parts of an event a row shows, read once from the variant the event is. */
interface EventDetails {
  subjectUserId: string | null
  email: string | null
  role: string | null
  fromRole: string | null
  toRole: string | null
}

/** The person an audit row names, with the name the account carries now. */
function personOf(
  userId: string | null,
  nameOf: (userId: string) => string
): WorkspaceAuditPersonView | null {
  if (userId === null) return null
  return { userId, name: nameOf(userId) }
}

/** The name lookup of the accounts of one tenant; an account that is gone has an empty name. */
function namesOf(accounts: ReadonlyMap<string, SafeAuthUser>): (userId: string) => string {
  return (userId) => accounts.get(userId)?.name ?? ''
}

/**
 * Reads the variant-specific parts of an event.
 *
 * @param event - The stored event.
 * @returns The member it is about and the invitation and role fields it carries; `null` where it
 *   has none.
 */
function detailsOf(event: StoredWorkspaceAuditEvent): EventDetails {
  const none: EventDetails = {
    subjectUserId: null,
    email: null,
    role: null,
    fromRole: null,
    toRole: null
  }
  switch (event.type) {
    case 'member.invited':
    case 'invitation.resent':
    case 'invitation.revoked':
      return { ...none, email: event.email, role: event.role }
    case 'invitation.accepted':
      return { ...none, subjectUserId: event.userId, email: event.email, role: event.role }
    case 'member.role_changed':
      return { ...none, subjectUserId: event.userId, fromRole: event.from, toRole: event.to }
    case 'member.removed':
    case 'member.left':
    case 'workspace.switched':
    case 'access.denied':
      return { ...none, subjectUserId: event.userId }
    case 'ownership.transferred':
      return { ...none, subjectUserId: event.toUserId }
    default:
      return none
  }
}

/** The ids of the accounts a page of rows names: who acted and who the event is about. */
function accountIdsOf(events: readonly StoredWorkspaceAuditEvent[]): string[] {
  const ids: string[] = []
  for (const event of events) {
    if (event.actorUserId !== null) ids.push(event.actorUserId)
    const { subjectUserId } = detailsOf(event)
    if (subjectUserId !== null) ids.push(subjectUserId)
  }
  return ids
}

/**
 * Shapes one stored event for a reader.
 *
 * @param event - The stored event.
 * @param nameOf - The name an account carries now, empty when it is gone.
 * @param mayReadEmail - Whether the reader may see an invited address.
 * @returns The row.
 */
function toAuditView(
  event: StoredWorkspaceAuditEvent,
  nameOf: (userId: string) => string,
  mayReadEmail: boolean
): WorkspaceAuditView {
  const details = detailsOf(event)
  return {
    id: event.id,
    at: event.at,
    type: event.type,
    actor: personOf(event.actorUserId, nameOf),
    subject: personOf(details.subjectUserId, nameOf),
    email: mayReadEmail ? details.email : null,
    role: details.role,
    fromRole: details.fromRole,
    toRole: details.toRole
  }
}

/**
 * Reads audit rows: one workspace's for a member who holds `viewAudit`, and, for an application's
 * own administrative controllers, a tenant's or every tenant's.
 *
 * `listForTenant` and `listAcrossTenants` have no route and take no actor: the application that
 * calls them MUST authorize its caller first (a tenant administrator for the first, platform staff
 * for the second), because the library has no caller to check. They answer
 * `auth.feature_not_configured` when the host's repository does not implement the read.
 *
 * Names are the ones the accounts carry now, read inside the event's own tenant, and an account
 * that no longer exists leaves an empty name rather than dropping the row. An invited address is
 * shown to a reader who holds `workspaces.permissions.manageMembers`, and to the application
 * callers, and is `null` for everyone else.
 *
 * The cursor is issued here, from the last row of the page and the query it belongs to, so it is
 * bound to the workspace (or tenant) whatever the host's repository stores; a cursor issued for
 * another query restarts from the first page.
 */
@PinnedAll()
@Injectable()
export class WorkspaceAuditService {
  private readonly logger = new Logger(WorkspaceAuditService.name)
  private readonly group: ResolvedWorkspaceOptions

  constructor(
    @Inject(GUARDED_WORKSPACE_AUDIT_REPOSITORY) private readonly audit: IWorkspaceAuditRepository,
    @Inject(GUARDED_USER_REPOSITORY) private readonly users: IUserRepository,
    @Inject(BYMAX_AUTH_OPTIONS) options: ResolvedOptions
  ) {
    if (options.workspaces === undefined) {
      throw new Error('[BymaxAuthModule] WorkspaceAuditService needs workspaces.enabled.')
    }
    this.group = options.workspaces
  }

  /**
   * Hands an invitation event to the host's audit port and returns at once.
   *
   * The port is not awaited: a store that is slow, throws, rejects or never answers cannot delay or
   * fail the invitation, which is already published. A failure is logged with the event type and a
   * code of the library's own catalog (`unknown` for anything else); the event itself carries the
   * invitee's address and is never written to the log.
   *
   * @param event - The event: `member.invited`, `invitation.resent` or `invitation.revoked`.
   */
  record(event: WorkspaceAuditEvent): void {
    detached(
      () => this.audit.append(event),
      (_how, error) => {
        logAuditAppend(this.logger, event.type, libraryCodeOf(error))
      }
    )
  }

  /**
   * Lists one workspace's trail.
   *
   * The caller has already been admitted by the workspace guard with `viewAudit`; this only decides
   * whether they also see invited addresses.
   *
   * @param ref - The workspace.
   * @param viewer - The reader, as the guard resolved them.
   * @param query - The window, the filters and the page.
   * @returns One page, newest first.
   * @throws {@link AuthException} `VALIDATION` for an unreadable or too wide window, or a type no
   *   trail holds.
   */
  async list(
    ref: WorkspaceRef,
    viewer: WorkspaceActor,
    query: WorkspaceAuditQuery = {}
  ): Promise<WorkspaceAuditResponse> {
    const key = workspaceQueryKey('listAudit', ref.tenantId, ref.workspaceId)
    const filter = this.filterOf(query)
    const after = positionOf(query.cursor, key)
    const page = await pinned(
      this.audit.list({
        ...ref,
        ...filter,
        ...(after === undefined ? {} : { after }),
        limit: pageSize(query.limit)
      })
    )
    const items = page.items.filter((event) => inWorkspace(event, ref))
    const accounts = await pinned(readTenantAccounts(this.users, ref.tenantId, accountIdsOf(items)))
    const names = namesOf(accounts)
    const mayReadEmail = acceptsWorkspaceRole(
      this.group.permissions.manageMembers,
      viewer.role,
      this.group.roles.hierarchy
    )
    return checked({
      items: items.map((event) => toAuditView(event, names, mayReadEmail)),
      nextCursor: cursorOf(items, page.nextCursor, key)
    })
  }

  /**
   * Lists the trail of every workspace of one tenant.
   *
   * @param params - The tenant, then the window, the filters and the page.
   * @returns One page, newest first, each row with its workspace.
   * @throws {@link AuthException} `FEATURE_NOT_CONFIGURED` when the repository has no
   *   `listForTenant`; `VALIDATION` as {@link list}.
   */
  async listForTenant(
    params: WorkspaceAuditQuery & { tenantId: string }
  ): Promise<WorkspaceAuditPage<TenantWorkspaceAuditView>> {
    const { tenantId, ...query } = params
    if (this.audit.listForTenant === undefined)
      throw new AuthException(AUTH_ERROR_CODES.FEATURE_NOT_CONFIGURED)
    const key = workspaceQueryKey('listTenantAudit', tenantId)
    const filter = this.filterOf(query)
    const after = positionOf(query.cursor, key)
    const page = await pinned(
      this.audit.listForTenant({
        tenantId,
        ...filter,
        ...(after === undefined ? {} : { after }),
        limit: pageSize(query.limit)
      })
    )
    const items = page.items.filter((event) => event.tenantId === tenantId)
    const accounts = await pinned(readTenantAccounts(this.users, tenantId, accountIdsOf(items)))
    const names = namesOf(accounts)
    return checked({
      items: items.map((event) => ({
        ...toAuditView(event, names, true),
        workspaceId: event.workspaceId,
        workspaceName: event.workspaceName
      })),
      nextCursor: cursorOf(items, page.nextCursor, key)
    })
  }

  /**
   * Lists the trail of every workspace of every tenant.
   *
   * @param query - The window, the filters and the page.
   * @returns One page, newest first, each row with its tenant and workspace.
   * @throws {@link AuthException} `FEATURE_NOT_CONFIGURED` when the repository has no
   *   `listAcrossTenants`; `VALIDATION` as {@link list}.
   */
  async listAcrossTenants(
    query: WorkspaceAuditQuery = {}
  ): Promise<WorkspaceAuditPage<PlatformWorkspaceAuditView>> {
    if (this.audit.listAcrossTenants === undefined)
      throw new AuthException(AUTH_ERROR_CODES.FEATURE_NOT_CONFIGURED)
    const key = workspaceQueryKey('listAllAudit')
    const filter = this.filterOf(query)
    const after = crossTenantPositionOf(query.cursor, key)
    const page = await pinned(
      this.audit.listAcrossTenants({
        ...filter,
        ...(after === undefined ? {} : { after }),
        limit: pageSize(query.limit)
      })
    )
    const tenants = [...new Set(page.items.map((event) => event.tenantId))]
    // Ids are unique only inside a tenant, so every name is kept under the pair.
    const names = new Map<string, string>()
    await pinned(
      mapBounded(tenants, async (tenantId) => {
        const accounts = await pinned(
          readTenantAccounts(
            this.users,
            tenantId,
            accountIdsOf(page.items.filter((event) => event.tenantId === tenantId))
          )
        )
        for (const [id, account] of accounts)
          names.set(workspaceQueryKey(tenantId, id), account.name)
      })
    )
    return checked({
      items: page.items.map((event) => ({
        ...toAuditView(
          event,
          (userId) => names.get(workspaceQueryKey(event.tenantId, userId)) ?? '',
          true
        ),
        tenantId: event.tenantId,
        workspaceId: event.workspaceId,
        workspaceName: event.workspaceName
      })),
      nextCursor: crossTenantCursorOf(page, key)
    })
  }

  /**
   * Which reads across workspaces the host's repository offers: `tenant` for {@link listForTenant}
   * and `platform` for {@link listAcrossTenants}. The repository itself is never handed out.
   *
   * @returns Whether each of the two optional reads exists.
   */
  reads(): { tenant: boolean; platform: boolean } {
    return {
      tenant: this.audit.listForTenant !== undefined,
      platform: this.audit.listAcrossTenants !== undefined
    }
  }

  /**
   * Resolves the window of a read by the rules every read of this trail follows: each end an
   * ISO-8601 instant that exists, `from` before `to`, at most 90 days. `to` defaults to now and `from`
   * to 30 days before `to`.
   *
   * @param query - The instants the caller named, if any.
   * @returns The window as canonical ISO-8601 instants, which can be passed back unchanged.
   * @throws {@link AuthException} `VALIDATION`, naming the field.
   */
  resolveWindow(query: { from?: string; to?: string }): { from: string; to: string } {
    const to = query.to === undefined ? Date.now() : instantOf(query.to, 'to')
    const from =
      query.from === undefined
        ? to - WORKSPACE_AUDIT_DEFAULT_WINDOW_MS
        : instantOf(query.from, 'from')
    if (Number.isNaN(new Date(from).getTime())) {
      throw invalid('from', 'from must be an ISO-8601 instant')
    }
    if (from >= to) throw invalid('from', 'from must be before to')
    if (to - from > WORKSPACE_AUDIT_MAX_WINDOW_MS) {
      throw invalid('from', 'the window must not be wider than 90 days')
    }
    return { from: new Date(from).toISOString(), to: new Date(to).toISOString() }
  }

  /**
   * Resolves the window and the filters of a read into what the repository receives.
   *
   * @throws {@link AuthException} `VALIDATION`.
   */
  private filterOf(query: WorkspaceAuditQuery): WorkspaceAuditFilter {
    const window = this.resolveWindow(query)
    const types = typesOf(query.types)
    return {
      ...window,
      ...(types === undefined ? {} : { types }),
      ...(query.actorUserId === undefined ? {} : { actorUserId: query.actorUserId }),
      ...(query.subjectUserId === undefined ? {} : { subjectUserId: query.subjectUserId })
    }
  }
}

/** The codes of the library's own catalog: the only values a failed append may put in the log. */
const LIBRARY_CODES: ReadonlySet<unknown> = new Set(Object.values(AUTH_ERROR_CODES))

/**
 * The library code a failed append carries, or `unknown`. A host's error, its `code` property and an
 * exception built with a code outside the catalog are the host's text and are never published.
 */
function libraryCodeOf(error: unknown): AuthErrorCode | 'unknown' {
  if (!(error instanceof AuthException)) return 'unknown'
  const code: unknown = (error.getResponse() as { error?: { code?: unknown } }).error?.code
  return LIBRARY_CODES.has(code) ? (code as AuthErrorCode) : 'unknown'
}

/** A `VALIDATION` refusal that names the field. */
function invalid(field: string, message: string): AuthException {
  return new AuthException(AUTH_ERROR_CODES.VALIDATION, [{ field, message }])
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
function instantOf(value: string, field: string): number {
  const at = EXISTING_INSTANT.test(value) ? Date.parse(value) : Number.NaN
  if (Number.isNaN(at)) throw invalid(field, `${field} must be an ISO-8601 instant`)
  return at
}

/** The types of a filter, deduplicated, or none when the caller named none. */
function typesOf(types: readonly string[] | undefined): readonly WorkspaceAuditType[] | undefined {
  if (types === undefined || types.length === 0) return undefined
  const wanted = new Set<WorkspaceAuditType>()
  for (const type of types) {
    const known = WORKSPACE_AUDIT_TYPES.find((candidate) => candidate === type)
    if (known === undefined) throw invalid('types', 'types holds a type no trail has')
    wanted.add(known)
  }
  return [...wanted]
}

/** Where a cursor resumes, or none for the first page. */
function positionOf(cursor: string | undefined, key: string): WorkspaceAuditPosition | undefined {
  const position = decodeWorkspaceCursor(cursor, key)
  const read = position === undefined ? undefined : readWorkspacePosition(position)
  return read === undefined ? undefined : { at: read.at.toISOString(), id: read.id }
}

/**
 * The cursor of the next page: bound to the query, at the last row KEPT, `null` on the last page.
 *
 * It is cut from the rows the caller is shown, never from the page the host answered: a dropped row is a row of
 * another tenant or workspace, and a cursor carrying its position would resume the walk there. A page that kept
 * nothing while the host reports more ends the walk (`null`) rather than resume at a position it cannot vouch for.
 */
function cursorOf(
  kept: readonly StoredWorkspaceAuditEvent[],
  more: string | null,
  key: string
): string | null {
  const last = kept.at(-1)
  if (more === null || last === undefined) return null
  return encodeWorkspaceCursor(key, workspacePositionOf(new Date(last.at), last.id))
}

/** Where a cross-tenant cursor resumes: the triple it carries, or none for the first page. */
function crossTenantPositionOf(
  cursor: string | undefined,
  key: string
): WorkspaceAuditCrossTenantPosition | undefined {
  const decoded = decodeWorkspaceTieCursor(cursor, key)
  const read = decoded === undefined ? undefined : readWorkspacePosition(decoded.position)
  return decoded === undefined || read === undefined
    ? undefined
    : { at: read.at.toISOString(), id: read.id, tenantId: decoded.tie }
}

/** The cross-tenant cursor of the next page, at the last row's instant, id and tenant. */
function crossTenantCursorOf(
  page: WorkspaceAuditPage<StoredWorkspaceAuditEvent>,
  key: string
): string | null {
  const last = page.items.at(-1)
  if (page.nextCursor === null || last === undefined) return null
  return encodeWorkspaceTieCursor(
    key,
    workspacePositionOf(new Date(last.at), last.id),
    last.tenantId
  )
}
