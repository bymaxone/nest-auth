/**
 * @fileoverview The optional `admin` subpath: administrative actions on accounts, each audited.
 *
 * @layer Admin
 */

export { BymaxAuthAdminModule } from './bymax-auth-admin.module'
export type { BymaxAuthAdminPlatformOptions } from './platform-admin-options'
export type {
  BymaxAuthAdminModuleAsyncOptions,
  BymaxAuthAdminModuleOptions,
  BymaxAuthAdminResolvedOptions
} from './bymax-auth-admin.module'
export { AuthAdminService } from './auth-admin.service'
export type { CreateUserInput } from './auth-admin.service'
export { AuthAccountAdminService } from './account-admin.service'
export type { ListUsersInput } from './account-admin.service'
export { PlatformAdminService } from './platform-admin.service'
export { TenantAdminService } from './tenant-admin.service'
export type { TenantAdminConfig } from './tenant-admin.service'
export type { TenantListInput } from './tenant-admin-input'
export type { CreateTenantInput, UpdateTenantInput } from './tenant-admin.actions'
export type {
  ScheduleTenantDeletionInput,
  SuspendTenantInput,
  TenantIdInput
} from './tenant-status.actions'
export type {
  ChangeOwnPasswordInput,
  CreatePlatformAdministratorInput,
  PlatformAdministratorListInput,
  SetPlatformAdministratorPasswordInput
} from './platform-admin-input'
export type {
  PlatformAdminConfig,
  PlatformAdministratorCounts,
  PlatformAdministratorCreated,
  PlatformAdministratorPage,
  PlatformAdministratorView
} from './platform-admin.types'
export { AuthAuditExportService, WORKSPACE_AUDIT_EXPORT_ACTION } from './audit-export.service'
export type {
  AuditExportFilter,
  AuditExportResult,
  PlatformAuditExportInput,
  TenantAuditExportInput,
  WorkspaceAuditExportInput
} from './audit-export.service'
export type {
  AdminAccountConfig,
  AdminMembershipView,
  AdminOwnedWorkspaceView,
  AdminSessionView,
  AdminUserDetail,
  AdminUserPage,
  AdminUserSummary,
  RequireReverificationOptions,
  ReverificationResult,
  SessionRevocationInput
} from './account-admin.types'
export { AuthEventsAdminService } from './auth-events-admin.service'
export type {
  AuthEventsConfig,
  AuthEventsPage,
  AuthEventView,
  AuthEventIpCountView,
  AuthEventIpCounts,
  AuthEventReasonCountView,
  AuthEventReasonCounts,
  AuthEventViewAcrossTenants,
  CountAuthEventsAcrossTenantsInput,
  CountAuthEventsByIpAcrossTenantsInput,
  CountAuthEventsByIpInput,
  CountAuthEventsInput,
  ExportAuthEventsInput,
  AuthEventsExportResult,
  ListAuthEventsAcrossTenantsInput,
  ListAuthEventsInput,
  PurgeAuthEventsAcrossTenantsInput,
  PurgeAuthEventsInput,
  PurgeAuthEventsResult
} from './auth-events-admin.types'
export { WorkspaceAdminService } from './workspace-admin.service'
export type { ListWorkspacesInput, WorkspaceReference } from './workspace-admin.service'
export type { RawWorkspaceListParams } from './workspace-admin-input'
export type {
  AdminWorkspaceChange,
  AdminWorkspaceConfig,
  AdminWorkspaceCounts,
  AdminWorkspaceCountsAcrossTenants,
  AdminWorkspaceOwner,
  AdminWorkspacePage,
  AdminWorkspaceSummary
} from './workspace-admin.types'
export type {
  CountWorkspacesParams,
  ListWorkspacesAcrossTenantsParams,
  ListWorkspacesParams,
  WorkspaceCounts,
  WorkspaceDirectoryPage,
  WorkspaceDirectoryRow
} from '@bymax-one/nest-auth'
export type { AdminStatuses } from './admin-options'
export type { AdminActor, AdminActorInput, SystemActor } from './admin-actor'
export type {
  AdminAuditActor,
  AdminAuditEvent,
  AdminAuditOutcome,
  AdminAuditTarget
} from '@bymax-one/nest-auth'
// The directory port a host binds for the account directory. Re-exported from the package entry so the
// token keeps one identity, and a host binding it imports from one place.
export { BYMAX_AUTH_USER_DIRECTORY_REPOSITORY } from '@bymax-one/nest-auth'
export type {
  CountUsersParams,
  DeleteUserGuardedParams,
  DeleteUserGuardedResult,
  IUserDirectoryRepository,
  ListUsersAcrossTenantsParams,
  ListUsersParams,
  UpdateEmailVerifiedGuardedParams,
  UpdateEmailVerifiedGuardedResult,
  UpdateUserRoleParams,
  UpdateUserRoleResult,
  UpdateUserStatusGuardedParams,
  UpdateUserStatusGuardedResult,
  UserDirectoryCounts,
  UserDirectoryPage
} from '@bymax-one/nest-auth'
