/**
 * @fileoverview `WorkspaceController`: the workspace read routes, behind `controllers.workspaces`.
 *
 * @layer Controller
 */

import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Inject,
  Param,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
  UseInterceptors,
  UsePipes
} from '@nestjs/common'
import type { Request } from 'express'

import { AUTH_THROTTLE_CONFIGS } from '../constants/throttle-configs'
import { ANY_WORKSPACE_MEMBER } from '../constants/workspace-roles'
import { AllowPendingWorkspace } from '../decorators/allow-pending-workspace.decorator'
import { AuthRateLimit } from '../decorators/auth-rate-limit.decorator'
import { CurrentUser } from '../decorators/current-user.decorator'
import { CurrentWorkspace } from '../decorators/current-workspace.decorator'
import type { CurrentWorkspaceContext } from '../decorators/current-workspace.decorator'
import { RequestEncoding } from '../decorators/request-encoding.decorator'
import { Throttle } from '../decorators/throttle.decorator'
import { WorkspacePermission } from '../decorators/workspace-permission.decorator'
import { WorkspaceRoles } from '../decorators/workspace-roles.decorator'
import { ChangeMemberRoleDto } from '../dto/change-member-role.dto'
import { CreateWorkspaceDto } from '../dto/create-workspace.dto'
import { MemberRouteParamsDto } from '../dto/member-route-params.dto'
import { MyWorkspacesQueryDto } from '../dto/my-workspaces-query.dto'
import { RenameWorkspaceDto } from '../dto/rename-workspace.dto'
import { ScheduleWorkspaceDeletionDto } from '../dto/schedule-workspace-deletion.dto'
import { TransferOwnershipDto } from '../dto/transfer-ownership.dto'
import { WorkspacePageQueryDto } from '../dto/workspace-page-query.dto'
import { AuthRateLimitGuard } from '../guards/auth-rate-limit.guard'
import { JwtAuthGuard } from '../guards/jwt-auth.guard'
import { RequestEncodingGuard } from '../guards/request-encoding.guard'
import { TrustedOriginGuard } from '../guards/trusted-origin.guard'
import { UserStatusGuard } from '../guards/user-status.guard'
import { WorkspaceGuard } from '../guards/workspace.guard'
import { NoStoreInterceptor } from '../interceptors/no-store.interceptor'
import { RequestDeadlineInterceptor } from '../interceptors/request-deadline.interceptor'
import type { DashboardJwtPayload } from '../interfaces/jwt-payload.interface'
import type { WorkspaceRef } from '../interfaces/workspace-repository.interface'
import { createAuthValidationPipe } from '../pipes/auth-validation.pipe'
import { MembershipService } from '../services/membership.service'
import { WorkspaceActionsService } from '../services/workspace-actions.service'
import { WorkspaceMemberIdentityService } from '../services/workspace-member-identity.service'
import { WorkspaceService } from '../services/workspace.service'
import { toNumber } from '../utils/captured-builtins'
import { dashboardHookContext } from '../utils/request-hook-context'
import { Pinned, pinned } from '../utils/settle'
import {
  toAccessResponse,
  toMemberView,
  toMembersResponse,
  toMyWorkspacesResponse,
  toWorkspaceView
} from '../utils/workspace-views'
import type {
  MemberView,
  MembersResponse,
  MyWorkspacesResponse,
  WorkspaceAccessResponse,
  WorkspaceView
} from '../utils/workspace-views'

// ---------------------------------------------------------------------------
// WorkspaceController
// ---------------------------------------------------------------------------

/**
 * Controller for the workspaces a signed-in identity belongs to: who they are in each, and who
 * else belongs to the ones they may see.
 *
 * Every route needs a verified dashboard access token. A route under `:workspaceId` is also behind
 * {@link WorkspaceGuard}, which checks the caller's active membership in that workspace and the
 * roles the route declares; the workspace a request acts in is always the path segment, never the
 * body, a query or a remembered default. The two lists answer only the caller's own data: their
 * memberships, or the members of a workspace the guard admitted them to, so neither enumerates.
 *
 * @remarks
 * Route prefix (`/workspaces`) is relative — the consuming application applies a global prefix
 * (e.g. `/auth`) via `RouterModule` or `setGlobalPrefix`. Registered only with
 * `controllers.workspaces: true`.
 *
 * @layer Controller
 */
@UseInterceptors(NoStoreInterceptor, RequestDeadlineInterceptor)
@Controller('workspaces')
// One decorator, in the order every other controller uses: the rate limiter runs before the token
// is verified, so a flood of bad tokens is metered.
@UseGuards(
  RequestEncodingGuard,
  TrustedOriginGuard,
  AuthRateLimitGuard,
  JwtAuthGuard,
  UserStatusGuard
)
@UsePipes(createAuthValidationPipe())
export class WorkspaceController {
  constructor(
    @Inject(WorkspaceService) private readonly workspaces: WorkspaceService,
    @Inject(MembershipService) private readonly memberships: MembershipService,
    @Inject(WorkspaceActionsService) private readonly actions: WorkspaceActionsService,
    @Inject(WorkspaceMemberIdentityService)
    private readonly identities: WorkspaceMemberIdentityService
  ) {}

  // ---------------------------------------------------------------------------
  // GET /workspaces
  // ---------------------------------------------------------------------------

  /**
   * Lists the caller's own active memberships and the workspace they last switched to.
   *
   * Only the caller's memberships are ever listed: the tenant and the member come from the token,
   * and the cursor only says where the next page starts.
   *
   * @param user - Verified JWT payload from the access token.
   * @param query - The cursor and page size, and `include=memberCount` to count each workspace.
   * @returns One page, and the last active workspace id, `null` when none is recorded.
   */
  @Throttle(AUTH_THROTTLE_CONFIGS.workspaceList)
  @AuthRateLimit(AUTH_THROTTLE_CONFIGS.workspaceList)
  @Get()
  @Pinned()
  async list(
    @CurrentUser() user: DashboardJwtPayload,
    @Query() query: MyWorkspacesQueryDto
  ): Promise<MyWorkspacesResponse> {
    const page = await pinned(this.memberships.listMine(user.tenantId, user.sub, pageOf(query)))
    if (query.include !== 'memberCount') return toMyWorkspacesResponse(page)
    const counts = await pinned(
      this.memberships.countMembersOf(
        page.items.map((item) => ({ tenantId: user.tenantId, workspaceId: item.workspace.id }))
      )
    )
    return toMyWorkspacesResponse(page, counts)
  }

  // ---------------------------------------------------------------------------
  // GET /workspaces/:workspaceId/access
  // ---------------------------------------------------------------------------

  /**
   * Reads a workspace and the caller's role in it, for server-side rendering and clients.
   *
   * @param workspace - The access the guard resolved.
   * @returns The workspace and the caller's role.
   */
  @UseGuards(WorkspaceGuard)
  @WorkspaceRoles(ANY_WORKSPACE_MEMBER)
  @Throttle(AUTH_THROTTLE_CONFIGS.workspaceAccess)
  @AuthRateLimit(AUTH_THROTTLE_CONFIGS.workspaceAccess)
  @Get(':workspaceId/access')
  @Pinned()
  async access(
    @CurrentWorkspace() workspace: CurrentWorkspaceContext
  ): Promise<WorkspaceAccessResponse> {
    const ref = refOf(workspace)
    const view = await pinned(this.workspaces.getAccess(ref, workspace.userId))
    return toAccessResponse(view, await pinned(this.memberships.countMembers(ref)))
  }

  // ---------------------------------------------------------------------------
  // POST /workspaces/:workspaceId/switch
  // ---------------------------------------------------------------------------

  /**
   * Records the workspace as the caller's last active one and reports the switch.
   *
   * Nothing about the session changes: the token carries no workspace.
   *
   * @param workspace - The access the guard resolved.
   * @param user - Verified JWT payload from the access token.
   * @param req - Incoming request, for the hook context.
   */
  @UseGuards(WorkspaceGuard)
  @WorkspaceRoles(ANY_WORKSPACE_MEMBER)
  @Throttle(AUTH_THROTTLE_CONFIGS.workspaceSwitch)
  @AuthRateLimit(AUTH_THROTTLE_CONFIGS.workspaceSwitch)
  @HttpCode(HttpStatus.NO_CONTENT)
  @RequestEncoding('when-body')
  @Post(':workspaceId/switch')
  @Pinned()
  async switchTo(
    @CurrentWorkspace() workspace: CurrentWorkspaceContext,
    @CurrentUser() user: DashboardJwtPayload,
    @Req() req: Request
  ): Promise<void> {
    await pinned(
      this.workspaces.switchTo(refOf(workspace), workspace.userId, dashboardHookContext(req, user))
    )
  }

  // ---------------------------------------------------------------------------
  // GET /workspaces/:workspaceId/members
  // ---------------------------------------------------------------------------

  /**
   * Lists the members of a workspace, in every membership status.
   *
   * Reached only by a caller the guard admitted to this workspace with a role that
   * `workspaces.permissions.viewMembers` accepts; the cursor says where the next page starts and
   * never which workspace is listed.
   *
   * @param workspace - The access the guard resolved.
   * @param query - The cursor and page size.
   * @returns One page of members, each with a name and, where the caller may see it, an address.
   */
  @UseGuards(WorkspaceGuard)
  @WorkspacePermission('viewMembers')
  @Throttle(AUTH_THROTTLE_CONFIGS.workspaceMembers)
  @AuthRateLimit(AUTH_THROTTLE_CONFIGS.workspaceMembers)
  @Get(':workspaceId/members')
  @Pinned()
  async members(
    @CurrentWorkspace() workspace: CurrentWorkspaceContext,
    @Query() query: WorkspacePageQueryDto
  ): Promise<MembersResponse> {
    return toMembersResponse(
      await pinned(this.identities.listMembers(refOf(workspace), actorOf(workspace), pageOf(query)))
    )
  }

  // ---------------------------------------------------------------------------
  // POST /workspaces
  // ---------------------------------------------------------------------------

  /**
   * Creates a workspace owned by the caller.
   *
   * No workspace exists yet, so there is no guard to pass: the caller needs only a verified token.
   * Whether they may create one, and how many they may own, is the service's decision.
   *
   * @param user - Verified JWT payload from the access token.
   * @param dto - The new workspace's name.
   * @param req - Incoming request, for the hook context.
   * @returns The created workspace.
   */
  @Throttle(AUTH_THROTTLE_CONFIGS.workspaceCreate)
  @AuthRateLimit(AUTH_THROTTLE_CONFIGS.workspaceCreate)
  @Post()
  @Pinned()
  async create(
    @CurrentUser() user: DashboardJwtPayload,
    @Body() dto: CreateWorkspaceDto,
    @Req() req: Request
  ): Promise<WorkspaceView> {
    return toWorkspaceView(
      await pinned(this.actions.create(user, dto.name, dashboardHookContext(req, user)))
    )
  }

  // ---------------------------------------------------------------------------
  // PATCH /workspaces/:workspaceId
  // ---------------------------------------------------------------------------

  /**
   * Renames the workspace.
   *
   * @param workspace - The access the guard resolved.
   * @param user - Verified JWT payload from the access token.
   * @param dto - The new name.
   * @param req - Incoming request, for the hook context.
   * @returns The workspace as it now reads.
   */
  @UseGuards(WorkspaceGuard)
  @WorkspacePermission('manageWorkspace')
  @Throttle(AUTH_THROTTLE_CONFIGS.workspaceRename)
  @AuthRateLimit(AUTH_THROTTLE_CONFIGS.workspaceRename)
  @Patch(':workspaceId')
  @Pinned()
  async rename(
    @CurrentWorkspace() workspace: CurrentWorkspaceContext,
    @CurrentUser() user: DashboardJwtPayload,
    @Body() dto: RenameWorkspaceDto,
    @Req() req: Request
  ): Promise<WorkspaceView> {
    return toWorkspaceView(
      await pinned(
        this.actions.rename(
          refOf(workspace),
          actorOf(workspace),
          dto.name,
          dashboardHookContext(req, user)
        )
      )
    )
  }

  // ---------------------------------------------------------------------------
  // POST /workspaces/:workspaceId/schedule-deletion
  // ---------------------------------------------------------------------------

  /**
   * Schedules the workspace for deletion, ending every member's access at once.
   *
   * The caller is re-proved only after the guard has admitted them with a role that may delete: a
   * caller who may not is refused before they can spend a key derivation or a lockout attempt.
   *
   * @param workspace - The access the guard resolved.
   * @param user - Verified JWT payload from the access token.
   * @param dto - The caller's proof.
   * @param req - Incoming request, for the hook context.
   */
  @UseGuards(WorkspaceGuard)
  @WorkspacePermission('deleteWorkspace')
  @Throttle(AUTH_THROTTLE_CONFIGS.workspaceScheduleDeletion)
  @AuthRateLimit(AUTH_THROTTLE_CONFIGS.workspaceScheduleDeletion)
  @HttpCode(HttpStatus.NO_CONTENT)
  @Post(':workspaceId/schedule-deletion')
  @Pinned()
  async scheduleDeletion(
    @CurrentWorkspace() workspace: CurrentWorkspaceContext,
    @CurrentUser() user: DashboardJwtPayload,
    @Body() dto: ScheduleWorkspaceDeletionDto,
    @Req() req: Request
  ): Promise<void> {
    await pinned(
      this.actions.scheduleDeletion(
        refOf(workspace),
        actorOf(workspace),
        user,
        dto.password,
        dashboardHookContext(req, user)
      )
    )
  }

  // ---------------------------------------------------------------------------
  // POST /workspaces/:workspaceId/restore
  // ---------------------------------------------------------------------------

  /**
   * Undoes a scheduled deletion within its grace period.
   *
   * The guard admits only the owner of a workspace pending deletion here, and only on this route;
   * another member is told `workspace_pending_deletion`, a stranger gets the not-found.
   *
   * @param workspace - The access the guard resolved.
   * @param user - Verified JWT payload from the access token.
   * @param req - Incoming request, for the hook context.
   */
  @UseGuards(WorkspaceGuard)
  @WorkspacePermission('deleteWorkspace')
  @AllowPendingWorkspace()
  @Throttle(AUTH_THROTTLE_CONFIGS.workspaceRestore)
  @AuthRateLimit(AUTH_THROTTLE_CONFIGS.workspaceRestore)
  @HttpCode(HttpStatus.NO_CONTENT)
  @RequestEncoding('when-body')
  @Post(':workspaceId/restore')
  @Pinned()
  async restore(
    @CurrentWorkspace() workspace: CurrentWorkspaceContext,
    @CurrentUser() user: DashboardJwtPayload,
    @Req() req: Request
  ): Promise<void> {
    await pinned(
      this.workspaces.restore(refOf(workspace), actorOf(workspace), dashboardHookContext(req, user))
    )
  }

  // ---------------------------------------------------------------------------
  // PATCH /workspaces/:workspaceId/members/:userId
  // ---------------------------------------------------------------------------

  /**
   * Changes a member's role.
   *
   * The service applies the role ceiling and the last-owner rule; this route only names who, and
   * to what. The answer is the membership as it now stands.
   *
   * @param workspace - The access the guard resolved.
   * @param user - Verified JWT payload from the access token.
   * @param params - The workspace and the member.
   * @param dto - The role to give.
   * @param req - Incoming request, for the hook context.
   * @returns The updated membership.
   */
  @UseGuards(WorkspaceGuard)
  @WorkspacePermission('manageMembers')
  @Throttle(AUTH_THROTTLE_CONFIGS.workspaceChangeRole)
  @AuthRateLimit(AUTH_THROTTLE_CONFIGS.workspaceChangeRole)
  @Patch(':workspaceId/members/:userId')
  @Pinned()
  async changeRole(
    @CurrentWorkspace() workspace: CurrentWorkspaceContext,
    @CurrentUser() user: DashboardJwtPayload,
    @Param() params: MemberRouteParamsDto,
    @Body() dto: ChangeMemberRoleDto,
    @Req() req: Request
  ): Promise<MemberView> {
    return toMemberView(
      await pinned(
        this.actions.changeRole(
          refOf(workspace),
          params.userId,
          dto.role,
          actorOf(workspace),
          dashboardHookContext(req, user)
        )
      )
    )
  }

  // ---------------------------------------------------------------------------
  // DELETE /workspaces/:workspaceId/members/:userId
  // ---------------------------------------------------------------------------

  /**
   * Removes a member from the workspace. Nothing but the path is read.
   *
   * @param workspace - The access the guard resolved.
   * @param user - Verified JWT payload from the access token.
   * @param params - The workspace and the member.
   * @param req - Incoming request, for the hook context.
   */
  @UseGuards(WorkspaceGuard)
  @WorkspacePermission('manageMembers')
  @Throttle(AUTH_THROTTLE_CONFIGS.workspaceRemoveMember)
  @AuthRateLimit(AUTH_THROTTLE_CONFIGS.workspaceRemoveMember)
  @HttpCode(HttpStatus.NO_CONTENT)
  @Delete(':workspaceId/members/:userId')
  @Pinned()
  async removeMember(
    @CurrentWorkspace() workspace: CurrentWorkspaceContext,
    @CurrentUser() user: DashboardJwtPayload,
    @Param() params: MemberRouteParamsDto,
    @Req() req: Request
  ): Promise<void> {
    await pinned(
      this.memberships.remove(
        refOf(workspace),
        params.userId,
        actorOf(workspace),
        dashboardHookContext(req, user)
      )
    )
  }

  // ---------------------------------------------------------------------------
  // POST /workspaces/:workspaceId/leave
  // ---------------------------------------------------------------------------

  /**
   * Lets the caller leave the workspace.
   *
   * @param workspace - The access the guard resolved.
   * @param user - Verified JWT payload from the access token.
   * @param req - Incoming request, for the hook context.
   */
  @UseGuards(WorkspaceGuard)
  @WorkspaceRoles(ANY_WORKSPACE_MEMBER)
  @Throttle(AUTH_THROTTLE_CONFIGS.workspaceLeave)
  @AuthRateLimit(AUTH_THROTTLE_CONFIGS.workspaceLeave)
  @HttpCode(HttpStatus.NO_CONTENT)
  @RequestEncoding('when-body')
  @Post(':workspaceId/leave')
  @Pinned()
  async leave(
    @CurrentWorkspace() workspace: CurrentWorkspaceContext,
    @CurrentUser() user: DashboardJwtPayload,
    @Req() req: Request
  ): Promise<void> {
    await pinned(
      this.memberships.leave(refOf(workspace), workspace.userId, dashboardHookContext(req, user))
    )
  }

  // ---------------------------------------------------------------------------
  // POST /workspaces/:workspaceId/transfer-ownership
  // ---------------------------------------------------------------------------

  /**
   * Hands ownership to another member.
   *
   * The checks run from cheapest to costliest. The guard admits any member; then everything the
   * request alone decides (only an owner may hand ownership over, not to oneself, and the role the
   * giver keeps must exist) is checked before the password, so a caller who may not transfer cannot
   * spend a key derivation or a lockout attempt. Then the caller is re-proved, then the write.
   *
   * @param workspace - The access the guard resolved.
   * @param user - Verified JWT payload from the access token.
   * @param dto - The receiver, the role the giver keeps and the giver's proof.
   * @param req - Incoming request, for the hook context.
   */
  @UseGuards(WorkspaceGuard)
  @WorkspaceRoles(ANY_WORKSPACE_MEMBER)
  @Throttle(AUTH_THROTTLE_CONFIGS.workspaceTransferOwnership)
  @AuthRateLimit(AUTH_THROTTLE_CONFIGS.workspaceTransferOwnership)
  @HttpCode(HttpStatus.NO_CONTENT)
  @Post(':workspaceId/transfer-ownership')
  @Pinned()
  async transferOwnership(
    @CurrentWorkspace() workspace: CurrentWorkspaceContext,
    @CurrentUser() user: DashboardJwtPayload,
    @Body() dto: TransferOwnershipDto,
    @Req() req: Request
  ): Promise<void> {
    await pinned(
      this.actions.transferOwnership(
        refOf(workspace),
        actorOf(workspace),
        user,
        { toUserId: dto.userId, keeps: dto.demoteSelfTo ?? null, password: dto.password },
        dashboardHookContext(req, user)
      )
    )
  }
}

/**
 * Reads the page parameters a request carried.
 *
 * @param query - The validated query.
 * @returns The cursor and size, each present only when the request gave one.
 */
function pageOf(query: WorkspacePageQueryDto): { cursor?: string; limit?: number } {
  return {
    ...(query.cursor === undefined ? {} : { cursor: query.cursor }),
    ...(query.limit === undefined ? {} : { limit: toNumber(query.limit) })
  }
}

/**
 * The key of the workspace the guard admitted the caller to.
 *
 * Only the two halves of the key go to a service: the caller and their role stay out of what a
 * repository or an event receives.
 *
 * @param workspace - The access the guard resolved.
 * @returns The tenant and workspace.
 */
function refOf(workspace: CurrentWorkspaceContext): WorkspaceRef {
  return { tenantId: workspace.tenantId, workspaceId: workspace.workspaceId }
}

/**
 * The acting member as the guard resolved them, for a write the repository re-checks.
 *
 * @param workspace - The access the guard resolved.
 * @returns The caller and the role they held when the guard admitted them.
 */
function actorOf(workspace: CurrentWorkspaceContext): { userId: string; role: string } {
  return { userId: workspace.userId, role: workspace.role }
}
