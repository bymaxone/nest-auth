/**
 * @fileoverview The providers of the workspace administration, kept apart from the module so the module
 * names them in one line.
 *
 * The service exists only when the registration it reads enables workspaces: with workspaces off the provider
 * resolves to `undefined`, never to a service that throws on its first call.
 *
 * @layer Admin
 */

import type { Provider } from '@nestjs/common'

import {
  BYMAX_AUTH_OPTIONS,
  BYMAX_AUTH_WORKSPACE_REPOSITORY,
  MembershipService,
  WorkspaceAccessService,
  WorkspaceInvitationService,
  WorkspaceService,
  guardWorkspaceRepository
} from '@bymax-one/nest-auth'
import type { IUserRepository, IWorkspaceRepository, ResolvedOptions } from '@bymax-one/nest-auth'

import { AdminAuditRunner } from './admin-audit-runner'
import { BYMAX_AUTH_ADMIN_USERS } from './admin-options'
import { BYMAX_AUTH_ADMIN_WORKSPACES } from './workspace-admin-tokens'
import { WorkspaceAdminService } from './workspace-admin.service'

/**
 * The providers `BymaxAuthAdminModule` adds for the workspace administration.
 *
 * @returns The guarded repository binding and the service.
 */
export function workspaceAdminProviders(): Provider[] {
  return [
    {
      provide: BYMAX_AUTH_ADMIN_WORKSPACES,
      useFactory: (workspaces?: IWorkspaceRepository): IWorkspaceRepository | undefined =>
        workspaces === undefined ? undefined : guardWorkspaceRepository(workspaces),
      inject: [{ token: BYMAX_AUTH_WORKSPACE_REPOSITORY, optional: true }]
    },
    {
      provide: WorkspaceAdminService,
      useFactory: (
        options: ResolvedOptions,
        workspaces: IWorkspaceRepository | undefined,
        users: IUserRepository,
        audit: AdminAuditRunner,
        members?: MembershipService,
        lifecycle?: WorkspaceService,
        access?: WorkspaceAccessService,
        invitations?: WorkspaceInvitationService
      ): WorkspaceAdminService | undefined =>
        options.workspaces === undefined ||
        workspaces === undefined ||
        members === undefined ||
        lifecycle === undefined ||
        access === undefined
          ? undefined
          : new WorkspaceAdminService(
              options,
              workspaces,
              users,
              members,
              lifecycle,
              access,
              audit,
              invitations
            ),
      inject: [
        BYMAX_AUTH_OPTIONS,
        BYMAX_AUTH_ADMIN_WORKSPACES,
        BYMAX_AUTH_ADMIN_USERS,
        AdminAuditRunner,
        { token: MembershipService, optional: true },
        { token: WorkspaceService, optional: true },
        { token: WorkspaceAccessService, optional: true },
        { token: WorkspaceInvitationService, optional: true }
      ]
    }
  ]
}
