/**
 * @bymax-one/nest-auth/shared — Public API of the shared subpath.
 *
 * Pure types and constants only. This entry point ships ZERO runtime
 * dependencies and must remain importable in browser, edge, and Node.js
 * runtimes alike. Anything imported here must transitively avoid the
 * `node:`, NestJS, ioredis, and class-validator namespaces.
 */

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

export {
  AUTH_ACCESS_COOKIE_NAME,
  AUTH_HAS_SESSION_COOKIE_NAME,
  AUTH_REFRESH_COOKIE_NAME,
  AUTH_REFRESH_COOKIE_PATH,
  PLATFORM_ACCESS_COOKIE_NAME,
  PLATFORM_MFA_TEMP_COOKIE_NAME,
  PLATFORM_REFRESH_COOKIE_NAME
} from './constants/cookie-defaults'

export { AUTH_ERROR_CODES, AUTH_ERROR_STATUS } from './constants/error-codes'
export type { AuthErrorCode } from './constants/error-codes'

export { AUTH_CODE_RESEND_COOLDOWN_SECONDS } from './constants/code-delivery'

export { TENANT_STATUSES } from './constants/tenant-statuses'
export type { TenantStatus } from './constants/tenant-statuses'
export { isTenantConflict, TENANT_CONFLICT_FIELDS, tenantConflict } from './utils/tenant-conflict'
export type { TenantConflictError, TenantConflictField } from './utils/tenant-conflict'
export type { AuthTenantClient } from './types/tenant.types'

export { fillRoute, pathSegment } from './utils/fill-route'
export { trimSlashes } from './utils/trim-slashes'

export {
  AUTH_DASHBOARD_ROUTES,
  AUTH_EMAIL_CHANGE_ROUTES,
  AUTH_ACCOUNT_ROUTES,
  AUTH_INVITATION_ROUTES,
  AUTH_MFA_ROUTES,
  AUTH_OAUTH_ROUTES,
  AUTH_PASSWORD_ROUTES,
  AUTH_PLATFORM_MFA_ROUTES,
  AUTH_PLATFORM_ROUTES,
  AUTH_PROXY_ROUTES,
  AUTH_REFRESH_SKIP_PATH_SUFFIXES,
  AUTH_ROUTES,
  AUTH_SESSION_ROUTES,
  AUTH_WORKSPACE_ROUTES,
  buildAuthRefreshSkipSuffixes
} from './constants/routes'

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type { AuthPlatformUserClient, AuthUserClient } from './types/auth-user.types'

export type { AuthCapabilities, AuthWorkspaceCapabilities } from './types/capabilities.types'
export type { PendingEmailChange } from './types/pending-email-change.types'
export type {
  AccountDeletionStatus,
  BlockingWorkspace,
  WorkspaceResolution
} from './types/account-deletion.types'

export type { CodeDelivery, CodeDeliveryFlow } from './types/code-delivery.types'

export type {
  MfaSetupClient,
  SessionClient,
  VerifiedResetToken,
  WsTicketClient
} from './types/client-views.types'

export type {
  AuthResult,
  RegisterResult,
  BearerAuthResult,
  BearerLoginResult,
  IdTokenNonce,
  IdTokenProvider,
  IdTokenSignInRequest,
  IdTokenSignInResult,
  LoginResult,
  MfaChallengeResult,
  PlatformAuthResult,
  PlatformMeClient,
  PlatformLoginResult
} from './types/auth-result.types'

export type {
  AcceptedWorkspaceInvitation,
  BootstrapInvitationPreviewClient,
  MemberInvitationPreviewClient,
  MembershipStatusClient,
  WorkspaceAccessClient,
  WorkspaceAuditEntryClient,
  WorkspaceAuditPage,
  WorkspaceAuditParams,
  WorkspaceAuditPersonClient,
  WorkspaceAuditType,
  WorkspaceClient,
  WorkspaceInvitationClient,
  WorkspaceInvitationPage,
  WorkspaceInvitationPreview,
  WorkspaceListResult,
  WorkspaceMemberClient,
  WorkspaceMemberPage,
  WorkspaceListParams,
  WorkspaceMemberListItem,
  WorkspacePageParams,
  WorkspaceStatusClient
} from './types/workspace.types'

export { AuthClientError } from './types/auth-error.types'
export type { AuthErrorResponse, AuthResponseCode } from './types/auth-error.types'

export type {
  AuthJwtPayload,
  DashboardJwtPayload,
  MfaTempPayload,
  PlatformJwtPayload
} from './types/jwt-payload.types'

export type { AuthContextKind, AuthCookieNames, TokenDeliveryMode } from './types/auth-config.types'
