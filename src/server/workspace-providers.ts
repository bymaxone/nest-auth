/**
 * @fileoverview The providers `workspaces.enabled` registers and exports.
 *
 * @layer Module
 */
import type { Provider } from '@nestjs/common'

import { BYMAX_AUTH_WORKSPACE_REPOSITORY } from './bymax-auth.constants'
import { WorkspaceGuard } from './guards/workspace.guard'
import { WsWorkspaceGuard } from './guards/ws-workspace.guard'
import { MembershipService } from './services/membership.service'
import { WorkspaceAccessService } from './services/workspace-access.service'
import { WorkspaceActionsService } from './services/workspace-actions.service'
import { WorkspaceAuditService } from './services/workspace-audit.service'
import { WorkspaceCallerService } from './services/workspace-caller.service'
import { WorkspaceDeniedEventsService } from './services/workspace-denied-events.service'
import { WorkspaceEventsService } from './services/workspace-events.service'
import { WorkspaceInvitationService } from './services/workspace-invitation.service'
import { WorkspaceMemberIdentityService } from './services/workspace-member-identity.service'
import { WorkspaceService } from './services/workspace.service'

/**
 * What `workspaces.enabled` registers and exports. A host mounts the guard and calls the services
 * from its own modules, so each of them is public surface.
 */
const WORKSPACE_PROVIDERS: Provider[] = [
  WorkspaceAccessService,
  WorkspaceEventsService,
  WorkspaceDeniedEventsService,
  WorkspaceService,
  MembershipService,
  WorkspaceCallerService,
  WorkspaceActionsService,
  WorkspaceMemberIdentityService,
  WorkspaceGuard,
  WsWorkspaceGuard
]

/**
 * The workspace providers for a module, with the audit service when the host supplied an audit
 * repository.
 *
 * The audit service is public surface too: `listForTenant` and `listAcrossTenants` have no route
 * and serve the host's own admin controllers, which must authorize their callers.
 *
 * @param includeWorkspaces - Whether `workspaces.enabled` registers the access layer.
 * @param includeAudit - Whether the audit repository token is provided.
 * @returns The providers to register and export.
 */
export function workspaceProvidersOf(
  includeWorkspaces: boolean,
  includeAudit: boolean
): Provider[] {
  if (!includeWorkspaces) return []
  return includeAudit ? [...WORKSPACE_PROVIDERS, WorkspaceAuditService] : WORKSPACE_PROVIDERS
}

/**
 * What the module exports of the workspace feature besides its access layer: the invitation service when
 * invitations are on, and the host's workspace repository, which the `admin` subpath reads through its own guard.
 *
 * @param workspaces - Whether workspaces are configured.
 * @param invitations - Whether workspace invitations are on.
 * @returns The tokens and providers to export.
 */
export function workspacePortExports(
  workspaces: boolean,
  invitations: boolean
): (symbol | typeof WorkspaceInvitationService)[] {
  return [
    ...(invitations ? [WorkspaceInvitationService] : []),
    ...(workspaces ? [BYMAX_AUTH_WORKSPACE_REPOSITORY] : [])
  ]
}
