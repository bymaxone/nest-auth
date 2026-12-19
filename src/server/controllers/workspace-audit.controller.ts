/**
 * @fileoverview `WorkspaceAuditController`: the workspace audit read, behind its own repository.
 *
 * @layer Controller
 */

import {
  Controller,
  Get,
  Inject,
  Query,
  UseGuards,
  UseInterceptors,
  UsePipes
} from '@nestjs/common'

import { AUTH_THROTTLE_CONFIGS } from '../constants/throttle-configs'
import { AllowPendingWorkspace } from '../decorators/allow-pending-workspace.decorator'
import { AuthRateLimit } from '../decorators/auth-rate-limit.decorator'
import { CurrentWorkspace } from '../decorators/current-workspace.decorator'
import type { CurrentWorkspaceContext } from '../decorators/current-workspace.decorator'
import { Throttle } from '../decorators/throttle.decorator'
import { WorkspacePermission } from '../decorators/workspace-permission.decorator'
import { WorkspaceAuditQueryDto } from '../dto/workspace-audit-query.dto'
import { AuthRateLimitGuard } from '../guards/auth-rate-limit.guard'
import { JwtAuthGuard } from '../guards/jwt-auth.guard'
import { RequestEncodingGuard } from '../guards/request-encoding.guard'
import { TrustedOriginGuard } from '../guards/trusted-origin.guard'
import { UserStatusGuard } from '../guards/user-status.guard'
import { WorkspaceGuard } from '../guards/workspace.guard'
import { NoStoreInterceptor } from '../interceptors/no-store.interceptor'
import { RequestDeadlineInterceptor } from '../interceptors/request-deadline.interceptor'
import { createAuthValidationPipe } from '../pipes/auth-validation.pipe'
import { WorkspaceAuditService } from '../services/workspace-audit.service'
import type { WorkspaceAuditQuery } from '../services/workspace-audit.service'
import { toNumber } from '../utils/captured-builtins'
import { Pinned, pinned } from '../utils/settle'
import type { WorkspaceAuditResponse } from '../utils/workspace-views'

/**
 * Controller for the audit trail of one workspace.
 *
 * Mounted only when the application provides a workspace audit repository, and separately from
 * {@link WorkspaceController}, so a host that never recorded an audit trail exposes no route that
 * would answer an empty one. The route is behind {@link WorkspaceGuard} with the `viewAudit`
 * permission: a caller who is not an active member gets the same `404` as on every other workspace
 * route, and a member without the permission gets `403`.
 *
 * @remarks
 * Route prefix (`/workspaces`) is relative — the consuming application applies a global prefix.
 *
 * @layer Controller
 */
@UseInterceptors(NoStoreInterceptor, RequestDeadlineInterceptor)
@Controller('workspaces')
@UseGuards(
  RequestEncodingGuard,
  TrustedOriginGuard,
  AuthRateLimitGuard,
  JwtAuthGuard,
  UserStatusGuard
)
@UsePipes(createAuthValidationPipe())
export class WorkspaceAuditController {
  constructor(@Inject(WorkspaceAuditService) private readonly audit: WorkspaceAuditService) {}

  /**
   * Lists the audit trail of a workspace, newest first.
   *
   * It also answers for a workspace pending deletion, to the owner: the trail is what says who
   * scheduled it. The window defaults to the last 30 days and is at most 90; the cursor is bound to
   * this workspace and only says where the next page starts.
   *
   * @param workspace - The access the guard resolved.
   * @param query - The window, the filters and the page.
   * @returns One page of rows, each with who acted and who it was about.
   */
  @UseGuards(WorkspaceGuard)
  @WorkspacePermission('viewAudit')
  @AllowPendingWorkspace()
  @Throttle(AUTH_THROTTLE_CONFIGS.workspaceAudit)
  @AuthRateLimit(AUTH_THROTTLE_CONFIGS.workspaceAudit)
  @Get(':workspaceId/audit')
  @Pinned()
  async list(
    @CurrentWorkspace() workspace: CurrentWorkspaceContext,
    @Query() query: WorkspaceAuditQueryDto
  ): Promise<WorkspaceAuditResponse> {
    const page = await pinned(
      this.audit.list(
        { tenantId: workspace.tenantId, workspaceId: workspace.workspaceId },
        { userId: workspace.userId, role: workspace.role },
        queryOf(query)
      )
    )
    return page
  }
}

/** The query a caller sent, as the service takes it. */
function queryOf(query: WorkspaceAuditQueryDto): WorkspaceAuditQuery {
  return {
    ...(query.from === undefined ? {} : { from: query.from }),
    ...(query.to === undefined ? {} : { to: query.to }),
    ...(query.types === undefined ? {} : { types: query.types.split(',') }),
    ...(query.actorUserId === undefined ? {} : { actorUserId: query.actorUserId }),
    ...(query.subjectUserId === undefined ? {} : { subjectUserId: query.subjectUserId }),
    ...(query.cursor === undefined ? {} : { cursor: query.cursor }),
    ...(query.limit === undefined ? {} : { limit: toNumber(query.limit) })
  }
}
