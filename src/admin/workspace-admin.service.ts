/**
 * @fileoverview The workspace administration: an operator's view of the workspaces of a tenant, or of every
 * tenant, with their owners, their size and their state, and the three status changes an operator can make.
 *
 * The reads are not audited, and the only state a read touches is the invitation index, which a listing prunes of
 * expired entries: a read is audited only when it returns another person's sessions, and no workspace read does.
 * The three status changes (suspend, reactivate, restore) are audited before they write.
 *
 * @layer Admin
 */

import { Inject, Injectable, Optional } from '@nestjs/common'

import {
  AUTH_ERROR_CODES,
  AuthException,
  BYMAX_AUTH_OPTIONS,
  MembershipService,
  WorkspaceAccessService,
  WorkspaceInvitationService,
  WorkspaceService
} from '@bymax-one/nest-auth'
import type {
  AdminAuditActor,
  AuthMembership,
  AuthWorkspace,
  HookContext,
  IUserRepository,
  IWorkspaceRepository,
  InvitationPage,
  MembershipPage,
  ResolvedOptions,
  WorkspaceDirectoryRow,
  WorkspaceStatus
} from '@bymax-one/nest-auth'

import { DEFAULT_PAGE_SIZE, MAX_PAGE_SIZE, MAX_TENANT_IDS, text } from './account-admin-input'
import { count, isOfAnotherTenant, isOfAnotherTenantStrict } from './account-admin-rows'
import { assertActor } from './admin-actor'
import type { AdminActorInput } from './admin-actor'
import { AdminAuditRunner } from './admin-audit-runner'
import { BYMAX_AUTH_ADMIN_USERS } from './admin-options'
import { mapInChunks } from './bounded-map'
import { boundedRace } from './bounded-race'
import {
  MAX_OWNERS_PER_ROW,
  WORKSPACE_STATUSES,
  readPageRequest,
  readReason,
  readWorkspaceFilters,
  readWorkspaceRef,
  readWorkspaceTenantIds
} from './workspace-admin-input'
import type { RawWorkspaceListParams } from './workspace-admin-input'
import {
  readMembershipPage,
  readPage,
  readWorkspaceCounts,
  readWorkspaceRow,
  workspaceFields
} from './workspace-admin-rows'
import { BYMAX_AUTH_ADMIN_WORKSPACES } from './workspace-admin-tokens'
import type {
  AdminWorkspaceChange,
  AdminWorkspaceConfig,
  AdminWorkspaceCounts,
  AdminWorkspaceCountsAcrossTenants,
  AdminWorkspaceOwner,
  AdminWorkspacePage,
  AdminWorkspaceSummary
} from './workspace-admin.types'

/** The longest the invitation count of one row may take before the row reads `null`. */
const INVITATION_COUNT_TIMEOUT_MS = 2000

/** The longest `query`, in characters. */
const MAX_QUERY_LENGTH = 128

/** The optional repository methods a read can need. */
type DirectoryMethod = 'list' | 'count' | 'listAcrossTenants' | 'countAcrossTenants'

/** The tenant-scoped list parameters: the filters, and the tenant. */
export type ListWorkspacesInput = RawWorkspaceListParams & { tenantId: string }

/** The caller of a status change: how the audit names them, and how the workspace event does. */
interface Operator {
  audit: AdminAuditActor
  actor: { plane: 'dashboard' | 'platform'; id: string }
}

function operatorOf(audit: AdminAuditActor): Operator {
  // `assertActor` is called without `system`, so a caller that got here has a plane.
  const plane = audit.plane === 'platform' ? 'platform' : 'dashboard'
  return { audit, actor: { plane, id: audit.id } }
}

function contextOf(caller: Operator, ref: WorkspaceReference): HookContext {
  return {
    tenantId: ref.tenantId,
    plane: caller.actor.plane,
    ip: '',
    userAgent: '',
    sanitizedHeaders: {}
  }
}

function conflict(): AuthException {
  return new AuthException(AUTH_ERROR_CODES.WORKSPACE_STATUS_CONFLICT)
}

/** What names one workspace. */
export interface WorkspaceReference {
  tenantId: string
  workspaceId: string
}

type WorkspaceOptions = Pick<ResolvedOptions, 'workspaces'>

/**
 * Reads workspaces for an operator console: the workspaces of one tenant, of every tenant, one workspace with
 * its owners, its members and its pending invitations. It also suspends, reactivates and restores a workspace;
 * those three calls are audited as `auth.workspace.*` before they write, and the reads are not audited.
 *
 * It registers no controller and no guard. Every method takes the caller as an actor from the host's own
 * verified token: a dashboard actor reads only its own tenant, and a platform actor reads any tenant, or every
 * tenant through the methods named `…AcrossTenants`. Addresses are returned in full, so the host's controller
 * must not log what these methods return; a host that wants a trail of reads records it in its own controller.
 */
@Injectable()
export class WorkspaceAdminService {
  private readonly ownerRole: string

  private readonly deletionGraceDays: number

  constructor(
    @Inject(BYMAX_AUTH_OPTIONS) options: WorkspaceOptions,
    @Inject(BYMAX_AUTH_ADMIN_WORKSPACES) private readonly workspaces: IWorkspaceRepository,
    @Inject(BYMAX_AUTH_ADMIN_USERS) private readonly users: IUserRepository,
    @Inject(MembershipService) private readonly members: MembershipService,
    @Inject(WorkspaceService) private readonly lifecycle: WorkspaceService,
    @Inject(WorkspaceAccessService) private readonly access: WorkspaceAccessService,
    @Inject(AdminAuditRunner) private readonly audit: AdminAuditRunner,
    @Optional()
    @Inject(WorkspaceInvitationService)
    private readonly invitations?: WorkspaceInvitationService
  ) {
    const group = options.workspaces
    if (group === undefined) {
      throw new Error('[BymaxAuthAdminModule] WorkspaceAdminService needs workspaces.enabled.')
    }
    this.ownerRole = group.roles.ownerRole
    this.deletionGraceDays = group.deletionGraceDays
  }

  /**
   * Reports what the workspace administration can do and every bound it enforces. Holds no secret.
   *
   * @returns The configuration report.
   */
  describeConfig(): AdminWorkspaceConfig {
    const has = (name: DirectoryMethod): boolean => typeof this.workspaces[name] === 'function'
    return {
      isDirectoryConfigured: has('list') && has('count'),
      maxPageSize: MAX_PAGE_SIZE,
      defaultPageSize: DEFAULT_PAGE_SIZE,
      deletionGraceDays: this.deletionGraceDays,
      statuses: [...WORKSPACE_STATUSES],
      maxQueryLength: MAX_QUERY_LENGTH,
      maxTenantIds: MAX_TENANT_IDS,
      maxOwnersPerRow: MAX_OWNERS_PER_ROW,
      invitationCountTimeoutMs: INVITATION_COUNT_TIMEOUT_MS,
      capabilities: {
        list: has('list'),
        count: has('count'),
        listAcrossTenants: has('listAcrossTenants'),
        countAcrossTenants: has('countAcrossTenants'),
        invitations: this.invitations !== undefined
      }
    }
  }

  /**
   * Lists the workspaces of one tenant, newest first.
   *
   * @param params - The tenant, the filters and the page; a limit above 100 is refused.
   * @param actor - The caller: a dashboard actor of the same tenant, or a platform actor.
   * @returns One page of summaries.
   * @throws {@link AuthException} `auth.validation`, `auth.forbidden`, `auth.feature_not_configured` when the
   *   host's repository has no `list`, or `auth.internal` for a malformed row or an owner's user row that names no
   *   tenant.
   */
  async listWorkspaces(
    params: ListWorkspacesInput,
    actor: AdminActorInput
  ): Promise<AdminWorkspacePage> {
    const tenantId = this.scopeOf(params, actor)
    const filters = readWorkspaceFilters(params)
    const list = this.method('list')
    const page = readPage(
      await list.call(this.workspaces, { tenantId, ownerRole: this.ownerRole, ...filters }),
      filters.limit
    )
    return await this.present(page, tenantId)
  }

  /**
   * Counts the workspaces of one tenant by state.
   *
   * @param params - The tenant.
   * @param actor - The caller, as for {@link listWorkspaces}.
   * @returns The total and every state, `0` where none.
   * @throws {@link AuthException} `auth.validation`, `auth.forbidden`, or `auth.feature_not_configured`.
   */
  async countWorkspaces(
    params: { tenantId: string },
    actor: AdminActorInput
  ): Promise<AdminWorkspaceCounts> {
    const tenantId = this.scopeOf(params, actor)
    const counts = this.method('count')
    return readWorkspaceCounts(await counts.call(this.workspaces, { tenantId }))
  }

  /**
   * Lists the workspaces of every tenant, or of the tenants named. A platform actor only.
   *
   * @param params - The filters and the page, and `tenantIds`: at most 50, distinct.
   * @param actor - A platform actor.
   * @returns One page of summaries.
   * @throws {@link AuthException} `auth.forbidden` for a dashboard actor, `auth.validation`, or
   *   `auth.feature_not_configured` when the host's repository has no `listAcrossTenants`, or `auth.internal` for
   *   a malformed row or an owner's user row that names no tenant.
   */
  async listWorkspacesAcrossTenants(
    params: RawWorkspaceListParams,
    actor: AdminActorInput
  ): Promise<AdminWorkspacePage> {
    // No tenant in scope: a dashboard actor always carries one, so only a platform actor passes.
    assertActor(actor, {})
    const list = this.method('listAcrossTenants')
    const tenantIds = readWorkspaceTenantIds(Object(params).tenantIds)
    const filters = readWorkspaceFilters(params)
    const page = readPage(
      await list.call(this.workspaces, {
        ownerRole: this.ownerRole,
        ...filters,
        ...(tenantIds === undefined ? {} : { tenantIds })
      }),
      filters.limit
    )
    return await this.present(page, tenantIds)
  }

  /**
   * Counts the workspaces of every tenant by state. A platform actor only.
   *
   * @param actor - A platform actor.
   * @returns The total, every state and how many tenants hold a workspace.
   * @throws {@link AuthException} `auth.forbidden` for a dashboard actor, `auth.internal` for a malformed
   *   answer, or `auth.feature_not_configured`.
   */
  async countWorkspacesAcrossTenants(
    actor: AdminActorInput
  ): Promise<AdminWorkspaceCountsAcrossTenants> {
    // No tenant in scope: a dashboard actor always carries one, so only a platform actor passes.
    assertActor(actor, {})
    const counts = this.method('countAcrossTenants')
    const answer = await counts.call(this.workspaces)
    const tenants = (answer as { tenants?: unknown } | null)?.tenants
    return { ...readWorkspaceCounts(answer), tenants: count(tenants) }
  }

  /**
   * Reads one workspace with its owners, its size and its pending invitations.
   *
   * A workspace of another tenant and one that does not exist answer alike.
   *
   * @param ref - The tenant and the workspace.
   * @param actor - The caller, as for {@link listWorkspaces}.
   * @returns The summary.
   * @throws {@link AuthException} `auth.workspace_not_found`, `auth.forbidden`, `auth.validation`,
   *   `auth.feature_not_configured`, or `auth.internal` for a malformed row or an owner's user row that names no
   *   tenant.
   */
  async getWorkspace(
    ref: WorkspaceReference,
    actor: AdminActorInput
  ): Promise<AdminWorkspaceSummary> {
    const { tenantId, workspaceId } = this.refOf(ref, actor)
    const list = this.method('list')
    const page = readPage(
      await list.call(this.workspaces, {
        tenantId,
        workspaceId,
        ownerRole: this.ownerRole,
        limit: 1
      }),
      1
    )
    const [found] = page.items
    // A row of another tenant is a row the tenant does not have; a malformed one is the host's fault.
    if (found === undefined || isOfAnotherTenant(Object(found).workspace, tenantId)) {
      throw new AuthException(AUTH_ERROR_CODES.WORKSPACE_NOT_FOUND)
    }
    const row = readWorkspaceRow(found, tenantId)
    if (row.workspace.id !== workspaceId)
      throw new AuthException(AUTH_ERROR_CODES.WORKSPACE_NOT_FOUND)
    return await this.summarise(row)
  }

  /**
   * Lists the members of a workspace of any status.
   *
   * @param ref - The tenant and the workspace.
   * @param actor - The caller, as for {@link listWorkspaces}.
   * @param page - The cursor and the size; a size above 100 is refused.
   * @returns One page of memberships, each rebuilt field by field from `AuthMembership`; a foreign row is dropped.
   * @throws {@link AuthException} `auth.workspace_not_found`, `auth.forbidden`, `auth.validation`, or
   *   `auth.internal` for a malformed membership row, a workspace row that names no tenant, or a page longer than
   *   the limit.
   *   An inherited `cursor` or `limit` is refused with `auth.validation`; an own accessor is read.
   */
  async listMembers(
    ref: WorkspaceReference,
    actor: AdminActorInput,
    page?: { cursor?: unknown; limit?: unknown }
  ): Promise<MembershipPage<AuthMembership>> {
    const target = this.refOf(ref, actor)
    const request = readPageRequest(page)
    await this.requireWorkspace(target)
    return readMembershipPage(await this.members.listMembers(target, request), request.limit)
  }

  /**
   * Lists the pending invitations of a workspace of any status.
   *
   * @param ref - The tenant and the workspace.
   * @param actor - The caller, as for {@link listWorkspaces}.
   * @param page - The cursor and the size; a size above 100 is refused.
   * @returns One page of invitations.
   * @throws {@link AuthException} `auth.workspace_not_found`, `auth.forbidden`, `auth.validation`, or
   *   `auth.feature_not_configured` when invitations are not mounted, or `auth.internal` for a workspace row that
   *   names no tenant.
   *   An inherited `cursor` or `limit` is refused with `auth.validation`; an own accessor is read.
   */
  async listPendingInvitations(
    ref: WorkspaceReference,
    actor: AdminActorInput,
    page?: { cursor?: unknown; limit?: unknown }
  ): Promise<InvitationPage> {
    const target = this.refOf(ref, actor)
    const request = readPageRequest(page)
    const invitations = this.invitations
    if (invitations === undefined) throw new AuthException(AUTH_ERROR_CODES.FEATURE_NOT_CONFIGURED)
    await this.requireWorkspace(target)
    return await invitations.list(target, request)
  }

  /**
   * Suspends an active workspace: its members are refused until it is reactivated, and nothing is deleted.
   * A platform actor only.
   *
   * It is audited as `auth.workspace.suspended`, before the write: `requested` carries `to` (the status the
   * call leads to), and the closing event adds `from`, the status read before the write (absent when the call
   * failed before the read). The `reason` is kept in the workspace audit trail the repository writes, never in
   * the `onAdminAction` details or a log. Suspending a workspace that is
   * already suspended writes nothing and reports nothing, but ends the members' cached access again, so a
   * repeat repairs a bump that failed. A suspended workspace keeps its data: `finalizeDeletion` answers
   * `not_pending` for it.
   *
   * A failed bump after the write leaves the closing event `failed`. The `reason` reaches `onWorkspaceEvent`:
   * never forward it to a member. A repeat stores none.
   *
   * @param ref - The tenant and the workspace.
   * @param actor - A platform actor.
   * @param input - An optional `reason`, one to 500 characters.
   * @returns The workspace as it stands afterwards: the full summary when the repository implements `list`, and
   *   the workspace's own fields alone otherwise (see {@link AdminWorkspaceChange}). When `list` exists and
   *   fails, the call fails although the status may already be written; a repeat then answers success for
   *   `suspendWorkspace` (and for `reactivateWorkspace`), and `409` for `restoreWorkspace`.
   * @throws {@link AuthException} `auth.forbidden` for a dashboard actor, `auth.validation`,
   *   `auth.workspace_not_found` (also for another tenant's workspace), `auth.workspace_status_conflict` when the
   *   workspace is neither active nor suspended, `auth.feature_not_configured`, or `auth.internal` for a
   *   workspace row that names no tenant.
   *   An inherited `reason` is refused with `auth.validation`; an own accessor is read.
   */
  async suspendWorkspace(
    ref: WorkspaceReference,
    actor: AdminActorInput,
    input?: { reason?: unknown }
  ): Promise<AdminWorkspaceChange> {
    const reason = readReason(input)
    return await this.change('suspend', ref, actor, (target, caller, seen) =>
      this.moveTo('suspended', target, caller, seen, {
        action: 'suspend',
        ...(reason === undefined ? {} : { reason })
      })
    )
  }

  /**
   * Returns a suspended workspace to `active`. A platform actor only.
   *
   * It stores no deletion schedule: a workspace that was suspended and reactivated is `active` with none, and
   * `finalizeDeletion` answers `not_pending` for it until an owner schedules a deletion again. Reactivating
   * an active workspace writes nothing and reports nothing, but ends the cached access again.
   *
   * @param ref - The tenant and the workspace.
   * @param actor - A platform actor.
   * @returns The workspace as it stands afterwards, as for {@link suspendWorkspace}.
   * @throws {@link AuthException} as {@link suspendWorkspace}.
   */
  async reactivateWorkspace(
    ref: WorkspaceReference,
    actor: AdminActorInput
  ): Promise<AdminWorkspaceChange> {
    return await this.change('reactivate', ref, actor, (target, caller, seen) =>
      this.moveTo('active', target, caller, seen, { action: 'reactivate' })
    )
  }

  /**
   * Restores a workspace scheduled for deletion, as an operator, while its grace period runs.
   *
   * A dashboard actor may restore a workspace of their own tenant. The workspace must be `pending_deletion`
   * and not past its schedule; one that is active, suspended or deleted answers `409`, and one that does not
   * exist, belongs to another tenant or is past its grace period answers `404`. When the write went through but
   * the cache bump failed, the workspace is `active`, so a repeat answers `409`: call
   * `WorkspaceAccessService.invalidateWorkspace` to repair the cache; the closing event is `failed`.
   *
   * One whose only owner's membership was removed comes back `active` with no owner (`ownerCount` 0): the
   * host assigns one. It cancels the deletion that owner asked for.
   *
   * @param ref - The tenant and the workspace.
   * @param actor - A dashboard actor of the tenant, or a platform actor.
   * @returns The workspace as it stands afterwards, as for {@link suspendWorkspace}.
   * @throws {@link AuthException} as {@link suspendWorkspace}, except `auth.forbidden` is for a dashboard
   *   actor of another tenant.
   */
  async restoreWorkspace(
    ref: WorkspaceReference,
    actor: AdminActorInput
  ): Promise<AdminWorkspaceChange> {
    return await this.change('restore', ref, actor, (target, caller, seen) =>
      this.restore(target, caller, seen)
    )
  }

  private async change(
    verb: 'suspend' | 'reactivate' | 'restore',
    ref: WorkspaceReference,
    actor: AdminActorInput,
    run: (
      target: WorkspaceReference,
      caller: Operator,
      seen: (status: WorkspaceStatus) => void
    ) => Promise<void>
  ): Promise<AdminWorkspaceChange> {
    const target = readWorkspaceRef(ref)
    const caller = operatorOf(
      assertActor(actor, { tenantId: target.tenantId, platformOnly: verb !== 'restore' })
    )
    const done = { suspend: 'suspended', reactivate: 'reactivated', restore: 'restored' } as const
    const to = { suspend: 'suspended', reactivate: 'active', restore: 'active' } as const
    // `requested` is recorded before anything is read, so an attempt on an unknown workspace is on the trail.
    const record = await this.audit.open({
      action: `auth.workspace.${done[verb]}`,
      actor: caller.audit,
      target: { type: 'workspace', id: target.workspaceId, tenantId: target.tenantId },
      details: { to: to[verb] }
    })
    let from: WorkspaceStatus | undefined
    const closing = (): { from: WorkspaceStatus } | undefined =>
      from === undefined ? undefined : { from }
    try {
      await run(target, caller, (status) => {
        from = status
      })
    } catch (error) {
      await record.close('failed', closing())
      throw error
    }
    await record.close('succeeded', closing())
    return await this.changed(target, actor)
  }

  /** The workspace after a change: the full summary with a directory, the workspace's own fields without. */
  private async changed(
    target: WorkspaceReference,
    actor: AdminActorInput
  ): Promise<AdminWorkspaceChange> {
    if (typeof this.workspaces.list === 'function') return await this.getWorkspace(target, actor)
    return workspaceFields(await this.read(target))
  }

  private async moveTo(
    status: 'suspended' | 'active',
    target: WorkspaceReference,
    caller: Operator,
    seen: (status: WorkspaceStatus) => void,
    change: { action: 'suspend'; reason?: string } | { action: 'reactivate' }
  ): Promise<void> {
    const from: WorkspaceStatus = status === 'suspended' ? 'active' : 'suspended'
    const found = await this.read(target)
    seen(found.status)
    if (found.status === status) return await this.access.invalidateWorkspace(target)
    if (found.status !== from) throw conflict()
    const result = await this.lifecycle.changeStatusForOperator(
      { ref: target, actor: caller.actor, ...change },
      contextOf(caller, target)
    )
    if (result === 'applied') return
    // Lost a race: the workspace may already hold the status wanted.
    const now = await this.read(target)
    seen(now.status)
    if (now.status !== status) throw conflict()
    await this.access.invalidateWorkspace(target)
  }

  private async restore(
    target: WorkspaceReference,
    caller: Operator,
    seen: (status: WorkspaceStatus) => void
  ): Promise<void> {
    const found = await this.read(target)
    seen(found.status)
    if (found.status !== 'pending_deletion') throw conflict()
    const due = found.deletionScheduledAt ?? null
    if (due !== null && due.getTime() <= Date.now()) {
      throw new AuthException(AUTH_ERROR_CODES.WORKSPACE_NOT_FOUND)
    }
    const result = await this.lifecycle.changeStatusForOperator(
      {
        ref: target,
        actor: caller.actor,
        action: 'restore',
        expectedDeletionScheduledAt: due
      },
      contextOf(caller, target)
    )
    if (result === 'applied') return
    seen((await this.read(target)).status)
    throw conflict()
  }

  /** The workspace asked for; another row finds none, and a row that names no tenant is `auth.internal`. */
  private async read(ref: WorkspaceReference): Promise<AuthWorkspace> {
    const found = await this.workspaces.findById(ref)
    if (
      found === null ||
      found === undefined ||
      found.id !== ref.workspaceId ||
      isOfAnotherTenantStrict(found, ref.tenantId)
    ) {
      throw new AuthException(AUTH_ERROR_CODES.WORKSPACE_NOT_FOUND)
    }
    return found
  }

  private scopeOf(params: { tenantId: unknown }, actor: AdminActorInput): string {
    const tenantId = text(Object(params).tenantId)
    assertActor(actor, { tenantId })
    return tenantId
  }

  private refOf(ref: WorkspaceReference, actor: AdminActorInput): WorkspaceReference {
    const target = readWorkspaceRef(ref)
    assertActor(actor, { tenantId: target.tenantId })
    return target
  }

  private method<K extends DirectoryMethod>(name: K): NonNullable<IWorkspaceRepository[K]> {
    const method = this.workspaces[name]
    if (typeof method !== 'function')
      throw new AuthException(AUTH_ERROR_CODES.FEATURE_NOT_CONFIGURED)
    return method as NonNullable<IWorkspaceRepository[K]>
  }

  private async requireWorkspace(ref: WorkspaceReference): Promise<void> {
    await this.read(ref)
  }

  private async present(
    page: { items: unknown[]; nextCursor: string | null },
    scope: string | readonly string[] | undefined
  ): Promise<AdminWorkspacePage> {
    const rows = page.items.map((item) => readWorkspaceRow(item, scope))
    return {
      items: await mapInChunks(rows, (row) => this.summarise(row)),
      nextCursor: page.nextCursor
    }
  }

  private async summarise(row: WorkspaceDirectoryRow): Promise<AdminWorkspaceSummary> {
    const { workspace } = row
    const ref = { tenantId: workspace.tenantId, workspaceId: workspace.id }
    const owners: AdminWorkspaceOwner[] = []
    for (const userId of row.ownerUserIds) owners.push(await this.owner(workspace.tenantId, userId))
    return {
      ...workspaceFields(workspace),
      memberCount: row.memberCount,
      owners,
      ownerCount: row.ownerCount,
      pendingInvitationCount: await this.pendingCount(ref)
    }
  }

  private async owner(tenantId: string, userId: string): Promise<AdminWorkspaceOwner> {
    const found = await this.users.findById({ id: userId, tenantId })
    // A user of another tenant, or none, is an owner whose row is gone; a row naming no tenant is `auth.internal`.
    if (found === null || found === undefined || isOfAnotherTenantStrict(found, tenantId)) {
      return { userId, name: '', email: '' }
    }
    return {
      userId,
      name: typeof found.name === 'string' ? found.name : '',
      email: typeof found.email === 'string' ? found.email : ''
    }
  }

  private async pendingCount(ref: WorkspaceReference): Promise<number | null> {
    const invitations = this.invitations
    if (invitations === undefined) return null
    try {
      const counted = await boundedRace(
        () => invitations.countPending(ref),
        INVITATION_COUNT_TIMEOUT_MS
      )
      return 'settled' in counted ? counted.settled : null
    } catch {
      // A store that fails is a count that was not made: `null`, never `0`.
      return null
    }
  }
}
