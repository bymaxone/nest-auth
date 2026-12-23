/**
 * @fileoverview The read side of the workspace administration: an operator's view of the workspaces of a
 * tenant, or of every tenant, with their owners, their size and their state.
 *
 * Nothing here is audited, and the only state a read touches is the invitation index, which a listing prunes of
 * expired entries: a read is audited only when it returns another person's sessions, and no workspace read does.
 *
 * @layer Admin
 */

import { Inject, Injectable, Optional } from '@nestjs/common'

import {
  AUTH_ERROR_CODES,
  AuthException,
  BYMAX_AUTH_OPTIONS,
  MembershipService,
  WorkspaceInvitationService
} from '@bymax-one/nest-auth'
import type {
  AuthMembership,
  IUserRepository,
  IWorkspaceRepository,
  InvitationPage,
  MembershipPage,
  ResolvedOptions,
  WorkspaceDirectoryRow
} from '@bymax-one/nest-auth'

import { DEFAULT_PAGE_SIZE, MAX_PAGE_SIZE, MAX_TENANT_IDS, text } from './account-admin-input'
import { count, isOfAnotherTenant } from './account-admin-rows'
import { assertActor } from './admin-actor'
import type { AdminActorInput } from './admin-actor'
import { BYMAX_AUTH_ADMIN_USERS } from './admin-options'
import { mapInChunks } from './bounded-map'
import { boundedRace } from './bounded-race'
import {
  MAX_OWNERS_PER_ROW,
  WORKSPACE_STATUSES,
  readPageRequest,
  readWorkspaceFilters,
  readWorkspaceRef,
  readWorkspaceTenantIds
} from './workspace-admin-input'
import type { RawWorkspaceListParams } from './workspace-admin-input'
import {
  readMembershipPage,
  readPage,
  readWorkspaceCounts,
  readWorkspaceRow
} from './workspace-admin-rows'
import { BYMAX_AUTH_ADMIN_WORKSPACES } from './workspace-admin-tokens'
import type {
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

/** What names one workspace. */
export interface WorkspaceReference {
  tenantId: string
  workspaceId: string
}

type WorkspaceOptions = Pick<ResolvedOptions, 'workspaces'>

/**
 * Reads workspaces for an operator console: the workspaces of one tenant, of every tenant, one workspace with
 * its owners, its members and its pending invitations.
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
   * @throws {@link AuthException} `auth.validation`, `auth.forbidden`, or `auth.feature_not_configured` when the
   *   host's repository has no `list`.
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
   *   `auth.feature_not_configured` when the host's repository has no `listAcrossTenants`.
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
   * @throws {@link AuthException} `auth.workspace_not_found`, `auth.forbidden`, `auth.validation`, or
   *   `auth.feature_not_configured`.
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
   *   `auth.internal` for a malformed membership row or a page longer than the limit.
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
   *   `auth.feature_not_configured` when invitations are not mounted.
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
    const found = await this.workspaces.findById(ref)
    if (found === null || found === undefined || isOfAnotherTenant(found, ref.tenantId)) {
      throw new AuthException(AUTH_ERROR_CODES.WORKSPACE_NOT_FOUND)
    }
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
      id: workspace.id,
      tenantId: workspace.tenantId,
      name: workspace.name,
      status: workspace.status,
      createdAt: workspace.createdAt.toISOString(),
      deletionScheduledAt: workspace.deletionScheduledAt?.toISOString() ?? null,
      memberCount: row.memberCount,
      owners,
      ownerCount: row.ownerCount,
      pendingInvitationCount: await this.pendingCount(ref)
    }
  }

  private async owner(tenantId: string, userId: string): Promise<AdminWorkspaceOwner> {
    const found = await this.users.findById({ id: userId, tenantId })
    // A user of another tenant, or none, is an owner whose row is gone: the id stays and nothing else.
    if (found === null || found === undefined || isOfAnotherTenant(found, tenantId)) {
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
