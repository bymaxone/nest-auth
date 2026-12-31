// @bymax-one/nest-auth — Server subpath public API

// ---------------------------------------------------------------------------
// Module
// ---------------------------------------------------------------------------

export { BymaxAuthModule } from './bymax-auth.module'

// ---------------------------------------------------------------------------
// Injection tokens
// ---------------------------------------------------------------------------

export {
  BYMAX_AUTH_ACCOUNT_PROVISIONER,
  BYMAX_AUTH_API_KEY_CLOCK,
  BYMAX_AUTH_API_KEY_REPOSITORY,
  BYMAX_AUTH_BREACH_CHECKER,
  BYMAX_AUTH_EMAIL_PROVIDER,
  BYMAX_AUTH_HOOKS,
  BYMAX_AUTH_MEMBERSHIP_REPOSITORY,
  BYMAX_AUTH_OPTIONS,
  BYMAX_AUTH_PLATFORM_PASSWORD_PREPARER,
  BYMAX_AUTH_PLATFORM_USER_REPOSITORY,
  BYMAX_AUTH_REDIS_CLIENT,
  BYMAX_AUTH_USER_DIRECTORY_REPOSITORY,
  BYMAX_AUTH_USER_REPOSITORY,
  BYMAX_AUTH_EVENT_REPOSITORY,
  BYMAX_AUTH_WORKSPACE_AUDIT_REPOSITORY,
  BYMAX_AUTH_WORKSPACE_REPOSITORY
} from './bymax-auth.constants'

// ---------------------------------------------------------------------------
// Configuration
// ---------------------------------------------------------------------------

export type { ResolvedOptions } from './config/resolved-options'

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

export { AUTH_THROTTLE_CONFIGS } from './constants/throttle-configs'

// ---------------------------------------------------------------------------
// Crypto utilities
// ---------------------------------------------------------------------------

export {
  decrypt,
  encrypt,
  generateSecureToken,
  hmacSha256,
  sha256,
  timingSafeCompare
} from './crypto'

// ---------------------------------------------------------------------------
// Errors
// ---------------------------------------------------------------------------

export { AUTH_ERROR_CODES, AUTH_ERROR_MESSAGES, AUTH_ERROR_STATUS } from './errors'

/**
 * The OpenAPI security-scheme NAMES, so a consumer never spells one as a string literal.
 *
 * A platform-only deployment guarding its own routes with `JwtAuthGuard` has to declare the
 * dashboard access scheme itself — `schemesFor` gates dashboard schemes on `dashboardMounted`,
 * so the fragment will not define one. Before this was exported the README told that consumer
 * to write `bymaxAuthAccessCookie` by hand, with nothing checking the spelling, in a section
 * whose whole subject is that literals drift from configuration.
 *
 * The names are stable identifiers — renaming one is a break a generated client feels — while
 * their DEFINITIONS are derived from configuration. That asymmetry is why the names are worth
 * exporting and the definitions are not.
 */
export { AUTH_SECURITY_SCHEMES } from './openapi/auth-openapi-fragment'

/**
 * The derivation itself, because exporting the names only narrows the problem above.
 *
 * A consumer reading a correct spelling off a constant still has to decide WHICH of the four
 * applies to their deployment, and that answer is not spelled anywhere they can reach — it takes
 * the guard family and `tokenDelivery` together, which is why every consumer setting a document
 * default was re-deriving it by reading this package's source. One of them derived it wrong and
 * their backend stopped booting when an environment variable changed.
 */
export { authDocumentSecurity } from './openapi/document-security'
export type {
  AuthDocumentSecurityParams,
  AuthGuardFamily,
  OpenApiSecurityRequirement
} from './openapi/document-security'
export type { AuthErrorCode } from './errors'
export { AuthException } from './errors'
export { isServiceUnavailable } from './redis/redis-outage'

// ---------------------------------------------------------------------------
// Hooks
// ---------------------------------------------------------------------------

export { NoOpAuthHooks } from './hooks/no-op-auth.hooks'

// ---------------------------------------------------------------------------
// Interfaces (types only — no runtime value)
// ---------------------------------------------------------------------------

export type {
  AuthenticatedRequest,
  PlatformAuthenticatedRequest
} from './interfaces/authenticated-request.interface'
export type {
  BeforeAccountDeletionResult,
  BeforeRegisterResult,
  BeforeWorkspaceCreateResult,
  CancelledDeletionAccount,
  DeletedAccount,
  EmailChangeLifecycleEvent,
  ScheduledDeletionAccount,
  ApiKeyAccessEvent,
  ApiKeyLifecycleEvent,
  ApiKeyDenyReason,
  HookContext,
  IAuthHooks,
  OAuthLoginContext,
  OAuthLoginResult,
  SessionRevocationReason,
  SessionsRevokedEvent
} from './interfaces/auth-hooks.interface'
export type {
  BymaxAuthModuleOptions,
  AuthModuleAsyncOptions,
  TenantResolverRequest
} from './interfaces/auth-module-options.interface'
export type {
  BymaxAuthRateLimitMarkerOption,
  BymaxAuthRateLimitOptions,
  ClientIpSource
} from './interfaces/rate-limit-options.interface'
export type {
  AuthResult,
  MfaChallengeResult,
  OAuthMfaChallengeResult,
  PlatformAuthResult,
  PlatformMeResult,
  RotatedTokenResult
} from './interfaces/auth-result.interface'
export type {
  IEmailProvider,
  InviteData,
  SessionAlertInfo
} from './interfaces/email-provider.interface'
export type {
  DashboardJwtPayload,
  MfaTempPayload,
  PlatformJwtPayload
} from './interfaces/jwt-payload.interface'
export type { OAuthProfile, OAuthProviderPlugin } from './interfaces/oauth-provider.interface'
export type { OAuthCentralCallbackOptions } from './interfaces/oauth-options.interface'
export type {
  AuthPlatformUser,
  CreatePlatformUserData,
  ListPlatformUsersParams,
  UpdatePlatformRoleParams,
  UpdatePlatformRoleResult,
  UpdatePlatformStatusGuardedParams,
  UpdatePlatformStatusGuardedResult,
  IPlatformUserRepository,
  PlatformUserCounts,
  PlatformUserPage,
  SafeAuthPlatformUser,
  UpdatePlatformMfaData
} from './interfaces/platform-user-repository.interface'
/**
 * The parameter shapes every tenant-scoped `IUserRepository` method takes.
 *
 * Exported because a consumer IMPLEMENTS this port and needs to name what it receives. They are
 * objects rather than positional strings for a reason the signature cannot show: TypeScript
 * accepts an implementation with fewer parameters, so a pre-upgrade `findById(id)` satisfied the
 * positional `findById(id, tenantId)` and ignored the tenant on a clean build — and a stale
 * `updatePassword(id, passwordHash)` bound the tenant id into the credential column. An object is
 * structurally incompatible with the old shape, so the same implementation now fails to compile.
 */
export type {
  AuthUser,
  BeginUserDeletionOutcome,
  BeginUserDeletionParams,
  CancelScheduledDeletionOutcome,
  CreateUserData,
  CreateWithOAuthData,
  FindManyUsersByIdsParams,
  FindUserByEmailParams,
  FindUserByOAuthIdParams,
  IUserRepository,
  LinkOAuthParams,
  SafeAuthUser,
  ScheduleUserDeletionOutcome,
  ScheduleUserDeletionParams,
  TenantScopedUserRef,
  UpdateEmailParams,
  UpdateEmailVerifiedParams,
  UpdateMfaData,
  UpdateMfaParams,
  UpdatePasswordParams,
  UpdateProfileParams,
  UpdateStatusParams
} from './interfaces/user-repository.interface'

/**
 * The workspace option types and the marker a permission list uses for "every active member".
 *
 * Exported because a host writes these in its module options: `ANY_WORKSPACE_MEMBER` is a value,
 * and the types name the `workspaces` group and the `registration` mode.
 */
export { ANY_WORKSPACE_MEMBER } from './constants/workspace-roles'
export { AUTH_EVENT_TYPES, AUTH_EVENT_VIAS, AUTH_EVENT_VOCABULARY } from './constants/auth-events'
export type { AuthEventsOptions } from './interfaces/auth-events-options.interface'
export type { TenantsMode, TenantsOptions } from './interfaces/tenants-options.interface'
export { registryTenantResolver } from './utils/registry-tenant-resolver'
export type { RegistryTenantResolverConfig } from './utils/registry-tenant-resolver'
export type {
  AuthEventIpCount,
  AuthEventPlane,
  AuthEventReadOptions,
  AuthEventReasonCount,
  AuthEventRecord,
  AuthEventsFilter,
  AuthEventsScope,
  AuthEventType,
  AuthEventVia,
  CountAuthEventsParams,
  IAuthEventRepository,
  ListAuthEventsParams
} from './interfaces/auth-event-repository.interface'
export type {
  RegistrationMode,
  WorkspaceOptions,
  WorkspacePermissionOptions,
  WorkspaceRoleList
} from './interfaces/workspace-options.interface'

/**
 * The workspace ports and their parameter shapes.
 *
 * Exported because a consumer IMPLEMENTS these ports. Every shape names the full key of what it
 * addresses (tenant and workspace, plus the member where one is named) so an implementation can
 * always scope the row it reads or writes.
 */
export type {
  AccountRemovalAudit,
  AuthMembership,
  ChangeMembershipRoleParams,
  CountOwnedParams,
  CreateMembershipParams,
  CreateMembershipResult,
  GuardedWriteResult,
  IMembershipRepository,
  LastActiveWorkspaceRef,
  ListMembershipsForUserParams,
  ListMembershipsForWorkspaceParams,
  ListSoleOwnedParams,
  MemberChangeResult,
  MembershipPage,
  MembershipRef,
  MembershipStatus,
  MembershipWithWorkspace,
  RemoveAllMembershipsParams,
  RemoveAllMembershipsResult,
  RemoveMembershipParams,
  RemovedMembership,
  SetLastActiveWorkspaceParams,
  TransferOwnershipParams,
  TransferOwnershipResult
} from './interfaces/membership-repository.interface'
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
} from './interfaces/user-directory-repository.interface'
export type { ActingMember, WorkspaceActor } from './interfaces/acting-member.interface'
export type { WorkspaceAuditEvent } from './interfaces/workspace-audit.interface'
export type {
  IWorkspaceAuditRepository,
  ListAllAuditParams,
  ListTenantAuditParams,
  ListWorkspaceAuditParams,
  StoredWorkspaceAuditEvent,
  StoredWorkspaceAuditEventWithWorkspace,
  WorkspaceAuditFilter,
  WorkspaceAuditPage,
  WorkspaceAuditCrossTenantPosition,
  WorkspaceAuditPosition,
  WorkspaceAuditType
} from './interfaces/workspace-audit-repository.interface'
export type { IPlatformPasswordPreparer } from './interfaces/platform-password-preparer.interface'
export type {
  IAccountProvisioner,
  ProvisionAccountInput,
  ProvisionedAccount
} from './interfaces/account-provisioner.interface'
export type {
  AdminAuditActor,
  AdminAuditEvent,
  AdminAuditOutcome,
  AdminAuditTarget
} from './interfaces/admin-audit.interface'
export type {
  AuthWorkspace,
  CreateWorkspaceResult,
  CreateWorkspaceWithOwnerParams,
  IWorkspaceRepository,
  RenameWorkspaceParams,
  RenameWorkspaceResult,
  UpdateWorkspaceStatusParams,
  UpdateWorkspaceStatusResult,
  WorkspaceRef,
  WorkspaceStatus
} from './interfaces/workspace-repository.interface'
export type {
  CountWorkspacesParams,
  ListWorkspacesAcrossTenantsParams,
  ListWorkspacesParams,
  WorkspaceCounts,
  WorkspaceDirectoryPage,
  WorkspaceDirectoryRow
} from './interfaces/workspace-directory.interface'

// ---------------------------------------------------------------------------
// Providers
// ---------------------------------------------------------------------------

export { NoOpEmailProvider } from './providers/no-op-email.provider'
export { AUTH_EMAIL_KINDS, DefaultAuthEmailProvider } from './providers/default-auth-email.provider'
export type {
  AuthEmailSink,
  AuthEmailMessage,
  AuthEmailCatalogue,
  AuthEmailContext,
  AuthEmailKind,
  DeliveryErrorPolicy,
  DeliveryErrorPolicyMap,
  DefaultAuthEmailProviderOptions
} from './providers/default-auth-email.provider'
export {
  CommonPasswordChecker,
  reduceToBaseWord
} from './providers/common-password-checker.provider'
export { AllowAllBreachChecker, HibpBreachChecker } from './providers/hibp-breach-checker.provider'

// ---------------------------------------------------------------------------
// Guards
// ---------------------------------------------------------------------------

export { JwtAuthGuard } from './guards/jwt-auth.guard'
export { JwtPlatformGuard } from './guards/jwt-platform.guard'
export { MfaRequiredGuard } from './guards/mfa-required.guard'
export { OptionalAuthGuard } from './guards/optional-auth.guard'
export { PlatformRolesGuard } from './guards/platform-roles.guard'
export { RolesGuard } from './guards/roles.guard'
export { SelfOrAdminGuard } from './guards/self-or-admin.guard'
export { AuthRateLimitGuard } from './guards/auth-rate-limit.guard'
export { RequestEncodingGuard } from './guards/request-encoding.guard'
export { TrustedOriginGuard } from './guards/trusted-origin.guard'
export { PlatformOriginGuard } from './guards/platform-origin.guard'
export { UserStatusGuard } from './guards/user-status.guard'
export { WorkspaceGuard } from './guards/workspace.guard'
export { WsWorkspaceGuard } from './guards/ws-workspace.guard'
export { WsJwtGuard } from './guards/ws-jwt.guard'

// ---------------------------------------------------------------------------
// Filters
// ---------------------------------------------------------------------------

export { AuthExceptionFilter } from './filters/auth-exception.filter'
export { WsAuthExceptionFilter } from './filters/ws-auth-exception.filter'

// ---------------------------------------------------------------------------
// Pipes
// ---------------------------------------------------------------------------

export { createAuthValidationPipe } from './pipes/auth-validation.pipe'
export type { AuthFieldError } from './pipes/auth-validation.pipe'

// ---------------------------------------------------------------------------
// Decorators
// ---------------------------------------------------------------------------

export { CurrentUser } from './decorators/current-user.decorator'
export { PLATFORM_ROLES_KEY, PlatformRoles } from './decorators/platform-roles.decorator'
export { Authenticated } from './decorators/authenticated.decorator'
export { IS_PUBLIC_KEY, Public } from './decorators/public.decorator'
export { RequestEncoding } from './decorators/request-encoding.decorator'
export type { RequestEncodingPolicy } from './decorators/request-encoding.decorator'
export { ROLES_KEY, Roles } from './decorators/roles.decorator'
export {
  ALLOW_MFA_ENROLLMENT_KEY,
  AllowMfaEnrollment
} from './decorators/allow-mfa-enrollment.decorator'
export { SKIP_MFA_KEY, SkipMfa } from './decorators/skip-mfa.decorator'

// ---------------------------------------------------------------------------
// DTOs
// ---------------------------------------------------------------------------

export { AcceptInvitationDto } from './dto/accept-invitation.dto'
export { CreateInvitationDto } from './dto/create-invitation.dto'
export { ForgotPasswordDto } from './dto/forgot-password.dto'
export { LoginDto } from './dto/login.dto'
export { MfaChallengeDto } from './dto/mfa-challenge.dto'
export { MfaDisableDto } from './dto/mfa-disable.dto'
export { MfaRegenerateRecoveryCodesDto } from './dto/mfa-regenerate-recovery-codes.dto'
export { MfaVerifyDto } from './dto/mfa-verify.dto'
export { PlatformLoginDto } from './dto/platform-login.dto'
export { RegisterDto } from './dto/register.dto'
export { ResendOtpDto } from './dto/resend-otp.dto'
export { ResendVerificationDto } from './dto/resend-verification.dto'
export { ChangePasswordDto } from './dto/change-password.dto'
export { ResetPasswordDto } from './dto/reset-password.dto'
export { VerifyEmailDto } from './dto/verify-email.dto'
export { VerifyOtpDto } from './dto/verify-otp.dto'

// ---------------------------------------------------------------------------
// Services
// ---------------------------------------------------------------------------

export { AuthService } from './services/auth.service'
/**
 * The shape {@link AuthService.revokeAllSessions} takes, for the same reason the `SessionService`
 * params types below are exported: a consumer calling it — a ban handler, an admin console — should
 * be able to name the object rather than assemble a literal and hope. Both fields are `string`, and
 * `revokeAllSessions(user.tenantId, user.id)` type checked against the old positional form, derived
 * an unrelated subject and returned normally: a "sign out everywhere" reported as done that revoked
 * nothing, or that revoked a colliding account in another tenant instead.
 */
export type { RevokeAllSessionsParams } from './services/auth.service'
// NOTE: `EmailChangeService` is only registered when `controllers.emailChange !== false`
// (the default). Importing it for a host module with the controller disabled causes an
// injection error — register it in `extraProviders` in that case.
export { EmailChangeService } from './services/email-change.service'
// NOTE: `AccountDeletionService` is only registered when `controllers.accountDeletion` is `true`.
export { AccountDeletionService } from './services/account-deletion.service'
// NOTE: `ProfileService` is only registered when `controllers.profile` is `true`.
export { ProfileService } from './services/profile.service'
// `BruteForceService` is exported for consumers building their own lockout tooling. The
// administrative unlock itself lives on `AuthService.unlockAccount`, because the counter is
// keyed by an HMAC of `dashboardLockoutSubject` under the library's own `hmacKey` — a key no
// consumer can derive, which made the lockout unclearable from outside until v1.0.12.
export { BruteForceService } from './services/brute-force.service'
export type { FailureSettlement, SuccessSettlement } from './services/brute-force.service'
export { CodeDeliveryService } from './services/code-delivery.service'
// NOTE: MfaService is only registered in the NestJS container when
// controllers.mfa: true OR controllers.platform: true. Importing it here for
// use in a host-app module without those flags set will cause an injection error —
// register it in extraProviders in that case.
//
// `MfaService.resetMfa` is the administrative removal of a second factor, for a user who has
// lost both the authenticator and the recovery codes — every self-service exit needs the
// factor itself, so without it that user is locked out permanently by the control meant to
// protect them (ASVS v5 §6.1.1). Like `AuthService.unlockAccount`, it ships as a method and
// NOT as a route: every route this library exposes is scoped to the caller's own account, and
// who may reset whom is a decision only the host application can make.
export { MfaService } from './services/mfa.service'
// `ReauthenticationService` is always registered and exported by the module. It re-proves the
// account password (counted against the `reauth` lockout) or, for an account with no password,
// requires a recent real sign-in.
export { ReauthenticationService } from './services/reauthentication.service'
export type { MfaSetupResult } from './services/mfa.service'
export { OtpService } from './services/otp.service'

// Observability — the counts the flows keep and the readiness probe; the optional `observability` subpath
// publishes them.
export {
  AUTH_PLANES,
  AuthMetricsTally,
  LOGIN_OUTCOMES,
  MFA_OUTCOMES,
  REFRESH_OUTCOMES,
  TENANT_REFUSAL_REASONS
} from './observability/auth-metrics-tally'
export type {
  LoginOutcome,
  MfaOutcome,
  RefreshOutcome,
  TenantRefusalReason
} from './observability/auth-metrics-tally'
export { AuthHealthProbe } from './observability/auth-health-probe'
// NOTE: `InvitationService` is only registered when `controllers.invitations` is enabled.
// Same caveat as the services above.
export { InvitationService } from './services/invitation.service'
// NOTE: PasswordResetService is only registered in the NestJS container when
// controllers.passwordReset !== false (the default). Importing it here for
// use in a host-app module where passwordReset is disabled will cause an
// injection error — register it in extraProviders in that case.
export { PasswordResetService } from './services/password-reset.service'
export type { AccountEventClient } from './utils/record-account-event'
// NOTE: `PlatformAuthService` is only registered when `controllers.platform` is enabled.
// Same caveat as the services above. Exported because the platform identity surface has the
// same reason to be driven from consumer code the dashboard one does — a custom console
// route that issues an operator session without going through the bundled controller.
export { PlatformAuthService } from './services/platform-auth.service'
export { BYMAX_AUTH_CAPABILITIES } from './capabilities/capability-names'
export type { BymaxAuthCapabilityName } from './capabilities/capability-names'
export { AuthCapabilitiesService } from './services/auth-capabilities.service'
export { SessionService } from './services/session.service'
/**
 * The shape `GET /sessions` returns, exported under the name a consumer reaches for first.
 *
 * Until 1.4.4 this name belonged to the email-alert type and THIS shape was exported as
 * `ActiveSessionInfo`, which is backwards: a consumer typing a session-listing response imports
 * `SessionInfo`, gets `device` and `ip` with no `id`, and a `sessionHash` that is the TRUNCATED
 * display value rather than the full 64-hex one the route returns and `DELETE /sessions/:id`
 * requires. Same name, different value. The alert type is now `SessionAlertInfo`.
 */
export type { SessionInfo } from './services/session.service'

/**
 * The parameter objects of {@link SessionService}'s five entry points.
 *
 * Exported because a consumer building one — a scheduled sweep, an admin console — should be able
 * to name its shape rather than assemble an object literal and hope. Objects rather than
 * positional arguments because most of these fields are `string`: `listSessions(userId, hash)`
 * type checked against the old positional form and treated the hash as the tenant, returning an
 * empty listing indistinguishable from "this user has no sessions".
 */
export type {
  CreateSessionParams,
  ListSessionsParams,
  LiveSessionParams,
  RevokeAllExceptCurrentParams,
  RevokeSessionParams
} from './services/session.service'
// `TokenDeliveryService` (v1.0.10+) is the only correct way to set the lib's
// auth cookies on a custom controller's response — replicating the cookie
// attributes inline would silently drift when the lib changes. Use it from
// consumer code that issues tokens via `AuthService.issueTokensForUserId`
// (or another password-less path) and needs to deliver them to the browser
// with the canonical attribute set.
export { TokenDeliveryService } from './services/token-delivery.service'
export { WsTicketService } from './services/ws-ticket.service'
export { AuthRevocationService } from './services/auth-revocation.service'
export type { RevocableTokenPayload } from './services/auth-revocation.service'
// The one call that establishes everything a guarded HTTP route establishes. Exported for a
// transport the guards never see — a WebSocket, an SSE stream, a message consumer — which must
// reach the same verdict without a guard in front of it. `AuthRevocationService` answers two
// channels and is one check among these; this is the whole chain.
export { AuthTokenVerifierService } from './services/auth-token-verifier.service'
export type {
  AuthPlane,
  VerifiedAccessToken,
  VerifiedWorkspaceAccessToken,
  VerifyAccessTokenOptions,
  WorkspaceCheck
} from './services/auth-token-verifier.service'
// Exported because `UserStatusGuard` depends on it, and so a consumer that already holds a
// verified payload can re-ask the one question whose answer changes while a stream is open.
export { AccountStatusService } from './services/account-status.service'
// Exported for the administrative subpath, which overwrites the cached entries of a tenant it has
// written; it is not a surface for a host.
export { TenantGateService } from './services/tenant-gate.service'
export { WS_TICKET_TTL_SECONDS } from './interfaces/ws-ticket.interface'
export type { WsTicketPlane, WsTicketSnapshot } from './interfaces/ws-ticket.interface'
export type { HandshakeLike } from './utils/handshake-request'
export type {
  BearerAuthResponse,
  BothAuthResponse,
  CookieAuthResponse,
  PlatformBearerAuthResponse,
  PlatformCookieAuthResponse,
  PlatformCookieMfaRequiredResponse,
  RegistrationResponse
} from './services/token-delivery.service'
// NOTE: OAuthService is only registered in the NestJS container when
// controllers.oauth: true. Importing it here for use in a host-app module without
// that flag set will cause an injection error.
export { OAuthService } from './oauth/oauth.service'

// ---------------------------------------------------------------------------
// Utilities
// ---------------------------------------------------------------------------

export {
  describeChannelStatus,
  describeError,
  hasRole,
  redactSecrets,
  sanitizeHeaders,
  sleep
} from './utils'
export type { IPasswordBreachChecker } from './interfaces/password-breach-checker.interface'
export { AuthRateLimit } from './decorators/auth-rate-limit.decorator'
export {
  AUTH_RATE_LIMIT_METADATA,
  BYMAX_RATE_LIMIT_EXTERNAL_LIMITER_METADATA,
  isLimitedByAuthRateLimit
} from './rate-limit/auth-rate-limit-marker'
export { AuthRateLimitMarkerService } from './rate-limit/auth-rate-limit-marker.service'
export {
  AUTH_RATE_LIMIT_API_KEY_TENANT,
  AUTH_RATE_LIMIT_PLATFORM_TENANT,
  AuthRateLimitIdentity,
  BYMAX_AUTH_RATE_LIMIT_PLANES,
  readAuthenticatedRateLimitSubject
} from './rate-limit/auth-rate-limit-identity'
export type {
  AuthRateLimitPlane,
  AuthRateLimitSubject
} from './rate-limit/auth-rate-limit-identity'
export type { AuthRateLimitRoute } from './rate-limit/auth-rate-limit-marker.service'
export type { AuthRateLimitWindow } from './decorators/auth-rate-limit.decorator'

// ---------------------------------------------------------------------------
// Service API keys (machine callers)
// ---------------------------------------------------------------------------

export type {
  ApiKeyLevel,
  ApiKeyListQuery,
  ApiKeyListState,
  ApiKeyPage,
  ApiKeyPrincipal,
  ApiKeyState,
  AuthApiKey,
  AuthApiKeySummary,
  IApiKeyRepository
} from './interfaces/api-key-repository.interface'
export { ApiKeyGuard } from './guards/api-key.guard'
export { ApiKeyAnyScope, ApiKeyScopes } from './decorators/api-key-scopes.decorator'
export { ServiceKey, ServiceKeyAny } from './decorators/service-key.decorator'
export { CurrentApiKey } from './decorators/current-api-key.decorator'
export {
  API_KEY_MAX_LABEL_LENGTH,
  API_KEY_MAX_OVERLAP_SECONDS,
  ApiKeyService
} from './services/api-key.service'
export type {
  IssueApiKeyInput,
  IssuedApiKey,
  ListApiKeysParams,
  RotateApiKeyInput,
  TenantApiKeys,
  TenantIssueApiKeyInput,
  TenantListApiKeysParams,
  TenantRotateApiKeyInput
} from './services/api-key.service'
export type { ApiKeyClock } from './services/api-key-clock'
export { WorkspaceRoles, WORKSPACE_ROLES_KEY } from './decorators/workspace-roles.decorator'
export {
  WorkspacePermission,
  WORKSPACE_PERMISSION_KEY
} from './decorators/workspace-permission.decorator'
export type { WorkspaceAction } from './decorators/workspace-permission.decorator'
export {
  ALLOW_PENDING_WORKSPACE_KEY,
  AllowPendingWorkspace
} from './decorators/allow-pending-workspace.decorator'
export { CurrentWorkspace } from './decorators/current-workspace.decorator'
export { CurrentWsWorkspace } from './decorators/current-ws-workspace.decorator'
export type {
  CurrentWorkspaceContext,
  WorkspaceRequest
} from './decorators/current-workspace.decorator'
export { WorkspaceAccessService } from './services/workspace-access.service'
export { decodeWorkspaceScopedName, workspaceScopedName } from './utils/workspace-scoped'
export {
  WORKSPACE_CURSOR_MAX_LENGTH,
  WORKSPACE_CURSOR_PART_MAX_LENGTH,
  WORKSPACE_CURSOR_TENANT_MAX_LENGTH,
  WORKSPACE_OWNER_ROLE_MAX_LENGTH,
  decodeWorkspaceCursor,
  encodeWorkspaceCursor,
  isWorkspaceOwnerRole,
  readWorkspacePosition,
  workspacePositionOf,
  workspaceQueryKey
} from './utils/workspace-cursor'
export { WORKSPACE_ID_MAX_LENGTH, assertWorkspaceId } from './utils/resolve-request-workspace'
export { AUTH_SECRET_MIN_LENGTH } from './config/secret-strength'
export { stampJobContext } from './utils/workspace-job'
export {
  guardPlatformUserRepository,
  guardUserDirectory,
  guardUserRepository,
  guardWorkspaceRepository
} from './utils/host-read'
export type { WorkspaceJobContext } from './interfaces/workspace-job-context.interface'
export { MembershipBumpFailedError, MembershipService } from './services/membership.service'
export { WorkspaceCallerService } from './services/workspace-caller.service'
export { WorkspaceActionsService } from './services/workspace-actions.service'
export type { MyWorkspaces } from './services/membership.service'
export { WorkspaceService } from './services/workspace.service'
export { WorkspaceInvitationService } from './services/workspace-invitation.service'
export { WorkspaceAuditService } from './services/workspace-audit.service'
export type {
  PlatformWorkspaceAuditView,
  TenantWorkspaceAuditView,
  WorkspaceAuditQuery
} from './services/workspace-audit.service'
export type {
  WorkspaceAuditPersonView,
  WorkspaceAuditResponse,
  WorkspaceAuditView
} from './utils/workspace-views'
export type { InvitationPage } from './utils/workspace-invitation-page'
export type {
  AcceptedInvitation,
  AcceptedSignup,
  SignupRequest
} from './services/workspace-invitation-accept.service'
export type {
  BootstrapInvitationRecord,
  MemberInvitationRecord,
  StoredWorkspaceInvitation,
  WorkspaceInvitationPreview,
  WorkspaceInvitationView
} from './interfaces/workspace-invitation.interface'
export type { WorkspaceInviteData } from './interfaces/email-provider.interface'
export type {
  FinalizeResult,
  OperatorWorkspaceChange,
  ScheduledDeletion,
  WorkspaceAccessView
} from './services/workspace.service'
export type { ResolvedWorkspaceMember, WorkspaceAccess } from './services/workspace-access.service'

// ---------------------------------------------------------------------------
// Tenant registry (port, record, vocabulary)
// ---------------------------------------------------------------------------

export { BYMAX_AUTH_TENANT_REGISTRY } from './bymax-auth.constants'
export { RESERVED_TENANT_LABELS } from './constants/reserved-tenant-labels'
export { TENANT_STATUSES } from '../shared/constants/tenant-statuses'
export type { TenantStatus } from '../shared/constants/tenant-statuses'
export {
  isTenantConflict,
  TENANT_CONFLICT_FIELDS,
  tenantConflict
} from '../shared/utils/tenant-conflict'
export type { TenantConflictError, TenantConflictField } from '../shared/utils/tenant-conflict'
export type {
  AuthTenant,
  ITenantRegistry,
  ListTenantsParams,
  NewAuthTenant,
  TenantPage,
  TenantPatch,
  TenantUpdateFailure
} from './interfaces/tenant-registry.interface'
