/**
 * @fileoverview The optional `admin` subpath: administrative actions on accounts, each audited.
 *
 * @layer Admin
 */

export { BymaxAuthAdminModule } from './bymax-auth-admin.module'
export type { BymaxAuthAdminModuleOptions } from './bymax-auth-admin.module'
export { AuthAdminService } from './auth-admin.service'
export type { CreateUserInput } from './auth-admin.service'
export { AuthAccountAdminService } from './account-admin.service'
export type { ListUsersInput } from './account-admin.service'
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
  AdminUserSummary
} from './account-admin.types'
export type { AdminStatuses } from './admin-options'
export type { AdminActor, AdminActorInput, SystemActor } from './admin-actor'
export type {
  AdminAuditActor,
  AdminAuditEvent,
  AdminAuditOutcome,
  AdminAuditTarget
} from '@bymax-one/nest-auth'
