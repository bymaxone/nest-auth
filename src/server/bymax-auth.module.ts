/**
 * @fileoverview Root NestJS dynamic module for `@bymax-one/nest-auth`.
 *
 * Exposes `BymaxAuthModule.forRoot()` and `BymaxAuthModule.registerAsync()`
 * as the sole entry points for library configuration.
 *
 * @layer Module
 */
import { DynamicModule, Module, type Provider, type Type } from '@nestjs/common'
import { DiscoveryModule } from '@nestjs/core'
import { JwtModule } from '@nestjs/jwt'

import {
  BYMAX_AUTH_API_KEY_CLOCK,
  BYMAX_AUTH_API_KEY_REPOSITORY,
  BYMAX_AUTH_REGISTERED_CONTROLLERS,
  BYMAX_AUTH_BREACH_CHECKER,
  BYMAX_AUTH_EMAIL_PROVIDER,
  BYMAX_AUTH_HOOKS,
  BYMAX_AUTH_MEMBERSHIP_REPOSITORY,
  BYMAX_AUTH_OPTIONS,
  BYMAX_AUTH_PLATFORM_USER_REPOSITORY,
  BYMAX_AUTH_REDIS_CLIENT,
  BYMAX_AUTH_USER_REPOSITORY,
  BYMAX_AUTH_WORKSPACE_AUDIT_REPOSITORY,
  BYMAX_AUTH_WORKSPACE_REPOSITORY
} from './bymax-auth.constants'
import { withHiddenConstructor } from './config/no-inherited-keys'
import { validateRegistrationShapes } from './config/provider-shape'
import { resolveOptions, type ResolvedOptions } from './config/resolved-options'
import { assertInvitationControllers, assertWorkspaceProviders } from './config/workspace-options'
import { AccountDeletionController } from './controllers/account-deletion.controller'
import { AuthController } from './controllers/auth.controller'
import { CapabilitiesController } from './controllers/capabilities.controller'
import { EmailChangePendingController } from './controllers/email-change-pending.controller'
import { EmailChangeController } from './controllers/email-change.controller'
import { InvitationController } from './controllers/invitation.controller'
import { MfaController } from './controllers/mfa.controller'
import { PasswordResetController } from './controllers/password-reset.controller'
import { PlatformAuthController } from './controllers/platform-auth.controller'
import { PlatformMfaController } from './controllers/platform-mfa.controller'
import { ProfileController } from './controllers/profile.controller'
import { SessionController } from './controllers/session.controller'
import { WorkspaceAuditController } from './controllers/workspace-audit.controller'
import { WorkspaceInvitationController } from './controllers/workspace-invitation.controller'
import { WorkspaceController } from './controllers/workspace.controller'
import { FLOW_SERVICES } from './flow-services'
import { ApiKeyGuard } from './guards/api-key.guard'
import { JwtAuthGuard } from './guards/jwt-auth.guard'
import { JwtPlatformGuard } from './guards/jwt-platform.guard'
import { MfaRequiredGuard } from './guards/mfa-required.guard'
import { PlatformRolesGuard } from './guards/platform-roles.guard'
import { RequestEncodingGuard } from './guards/request-encoding.guard'
import { RolesGuard } from './guards/roles.guard'
import { TrustedOriginGuard } from './guards/trusted-origin.guard'
import { UserStatusGuard } from './guards/user-status.guard'
import { WorkspaceGuard } from './guards/workspace.guard'
import { WsWorkspaceGuard } from './guards/ws-workspace.guard'
import { NoOpAuthHooks } from './hooks/no-op-auth.hooks'
import { NoStoreInterceptor } from './interceptors/no-store.interceptor'
import type { AuthModuleAsyncOptions } from './interfaces/auth-module-options.interface'
import { OAuthController } from './oauth/oauth.controller'
import { oauthOptionFactories } from './oauth/oauth.module'
import { OAuthService } from './oauth/oauth.service'
import { OBSERVABILITY_EXPORTS, OBSERVABILITY_PROVIDERS } from './observability/providers'
import type { RegisteredControllers } from './openapi/auth-openapi-fragment'
import { AuthOpenApiContributor } from './openapi/auth-openapi.contributor'
import { withOptionalRoutes } from './profile-wiring'
import { CommonPasswordChecker } from './providers/common-password-checker.provider'
import { NoOpEmailProvider } from './providers/no-op-email.provider'
import { RATE_LIMIT_PROVIDERS } from './rate-limit/auth-rate-limit-marker.service'
import { AuthRedisService } from './redis/auth-redis.service'
import { RedisReadinessService } from './redis/redis-readiness.service'
import { AccountStatusService } from './services/account-status.service'
import { SystemApiKeyClock } from './services/api-key-clock'
import { ApiKeyLastUsedService } from './services/api-key-last-used.service'
import { ApiKeyScopeAuditService } from './services/api-key-scope-audit.service'
import { ApiKeyVerifierService } from './services/api-key-verifier.service'
import { ApiKeyService } from './services/api-key.service'
import { AuthCapabilitiesService } from './services/auth-capabilities.service'
import { AuthRevocationService } from './services/auth-revocation.service'
import { AuthTokenVerifierService } from './services/auth-token-verifier.service'
import { BruteForceService } from './services/brute-force.service'
import { EmailChangeService } from './services/email-change.service'
import { InvitationService } from './services/invitation.service'
import { MembershipService } from './services/membership.service'
import { MfaChallengeService } from './services/mfa-challenge.service'
import { MfaFlowLockoutService } from './services/mfa-flow-lockout.service'
import { MfaManagementService } from './services/mfa-management.service'
import { MfaRecordService } from './services/mfa-record.service'
import { MfaService } from './services/mfa.service'
import { OtpService } from './services/otp.service'
import { PasswordResetService } from './services/password-reset.service'
import { PasswordService } from './services/password.service'
import { PlatformAuthService } from './services/platform-auth.service'
import { ReauthenticationService } from './services/reauthentication.service'
import { SessionService } from './services/session.service'
import { TokenDeliveryService } from './services/token-delivery.service'
import { TokenManagerService } from './services/token-manager.service'
import { WorkspaceAccessService } from './services/workspace-access.service'
import { WorkspaceActionsService } from './services/workspace-actions.service'
import { WorkspaceAuditService } from './services/workspace-audit.service'
import { WorkspaceCallerService } from './services/workspace-caller.service'
import { WorkspaceDeniedEventsService } from './services/workspace-denied-events.service'
import { WorkspaceEventsService } from './services/workspace-events.service'
import { WorkspaceInvitationAcceptService } from './services/workspace-invitation-accept.service'
import { WorkspaceInvitationService } from './services/workspace-invitation.service'
import { WorkspaceInvitationStore } from './services/workspace-invitation.store'
import { WorkspaceMemberIdentityService } from './services/workspace-member-identity.service'
import { WorkspaceService } from './services/workspace.service'
import { WsTicketService } from './services/ws-ticket.service'
import { jwtModuleOptions } from './utils/dependency-options'
import { hostHasKey, readHostOptions, callFactory, withGuardedViews } from './utils/host-read'
import { assertRootIsStandardAtBoot } from './utils/object-prototype-guard'
import { checked, pinned } from './utils/settle'

// ---------------------------------------------------------------------------
// Internal helpers
// ---------------------------------------------------------------------------

/**
 * Checks whether a given injection token is already declared in a providers array.
 *
 * Used to determine whether NoOp fallback providers should be registered.
 * Only checks object-form providers with an explicit `provide` field — class
 * shorthand providers do not carry an injection token and are skipped.
 */
function hasProviderToken(providers: Provider[], token: symbol): boolean {
  return providers.some((p) => {
    if (typeof p === 'function') return false
    return 'provide' in p && p.provide === token
  })
}

/**
 * The fallback binding of `token` to `useClass`, or nothing when the host already supplied that
 * token in `have`.
 */
function fallback(have: Provider[], token: symbol, useClass: Type<object>): Provider[] {
  return hasProviderToken(have, token) ? [] : [{ provide: token, useClass }]
}

/**
 * Whether the hooks the host registers plainly lack `onApiKeyRequest`.
 *
 * Only two shapes can be decided before anything is built: no hooks provider at all (the no-op
 * fallback has no such hook) and a ready-made value, whose own members are all visible. A class
 * is not one of them — the hook may be an instance field, which exists only on the constructed
 * object — and neither is a factory or an alias. Those are given the benefit of the doubt here,
 * and the guard's own runtime check denies a request when auditing is required and no hook exists.
 *
 * @param providers - The host's `extraProviders`.
 * @returns `true` when no registered hooks implementation can audit.
 */
function cannotAuditApiKeys(providers: Provider[]): boolean {
  const hooks = providers.find((p) => 'provide' in p && p.provide === BYMAX_AUTH_HOOKS)
  if (hooks === undefined) return true
  if ('useValue' in hooks) {
    return (
      typeof (hooks.useValue as { onApiKeyRequest?: unknown } | null)?.onApiKeyRequest !==
      'function'
    )
  }
  return false
}

// ---------------------------------------------------------------------------
// BymaxAuthModule
// ---------------------------------------------------------------------------

/**
 * Every controller this module can mount, whatever the feature flags say.
 *
 * The list the suites read when they have to reason about the whole surface — the route-constant
 * completeness gate, and the check that no contributed request body lands on a method without
 * payload semantics. Both of those pass by knowing less if their view of "every controller" is a
 * copy that fell behind, so neither keeps one.
 *
 * It is **not** the array `registerAsync` builds: that one names the same classes again, each
 * behind its own feature flag, because which controllers exist and which a given deployment
 * mounts are different questions. The two are held together by an e2e that boots with every
 * switch on and asserts the container registered exactly these classes — so a controller added
 * to one and not the other is a red test rather than a gate that silently skips a family.
 *
 * Internal: exported for those tests, and deliberately absent from the package barrel.
 */
export const AUTH_CONTROLLERS: readonly Type<object>[] = [
  AuthController,
  MfaController,
  PasswordResetController,
  SessionController,
  PlatformAuthController,
  PlatformMfaController,
  OAuthController,
  InvitationController,
  EmailChangeController,
  EmailChangePendingController,
  WorkspaceController,
  WorkspaceInvitationController,
  WorkspaceAuditController,
  AccountDeletionController,
  CapabilitiesController,
  ProfileController
]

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
 * What `workspaces.enabled` registers: the access layer, and the audit service when the host
 * supplied an audit repository.
 *
 * The audit service is public surface too: `listForTenant` and `listAcrossTenants` have no route
 * and serve the host's own admin controllers, which must authorize their callers.
 */
function workspaceProvidersOf(includeWorkspaces: boolean, includeAudit: boolean): Provider[] {
  if (!includeWorkspaces) return []
  return includeAudit ? [...WORKSPACE_PROVIDERS, WorkspaceAuditService] : WORKSPACE_PROVIDERS
}

/** Whether the host supplied a workspace audit repository, which registers the audit read. */
function hasAuditRepository(providers: Provider[]): boolean {
  return hasProviderToken(providers, BYMAX_AUTH_WORKSPACE_AUDIT_REPOSITORY)
}

/**
 * Refuses a workspace controller flag, or an audit repository, that has nothing to stand on.
 *
 * The audit repository is served only by the workspace audit route, so one without the workspace
 * controller reads nothing; and a workspace controller needs the workspace layer.
 *
 * @throws Error naming the missing piece.
 */
function assertWorkspaceMounts(
  resolved: ResolvedOptions,
  controllerOn: boolean,
  auditProvided: boolean
): void {
  const workspacesEnabled = resolved.workspaces !== undefined
  if (controllerOn && !workspacesEnabled) {
    throw new Error(
      '[BymaxAuthModule] controllers.workspaces: true requires workspaces.enabled: true ' +
        'and both workspace repository providers in extraProviders.'
    )
  }
  if (auditProvided && !(controllerOn && workspacesEnabled)) {
    throw new Error(
      '[BymaxAuthModule] BYMAX_AUTH_WORKSPACE_AUDIT_REPOSITORY is provided but ' +
        'controllers.workspaces is not true, or workspaces.enabled is not. Enable both, or ' +
        'remove the provider.'
    )
  }
}

/**
 * Root authentication module for the @bymax-one/nest-auth library.
 *
 * Registers all services, guards, and (optionally) controllers required for
 * the dashboard authentication flow. Consumed via `registerAsync()` — sync
 * registration is not supported because `resolveOptions()` may need to await
 * async configuration sources (e.g. `ConfigService`).
 *
 * @example
 * ```typescript
 * BymaxAuthModule.registerAsync({
 *   imports: [ConfigModule],
 *   useFactory: (config: ConfigService) => ({
 *     jwt: { secret: config.get('JWT_SECRET') },
 *     roles: { hierarchy: { ADMIN: ['MEMBER'], MEMBER: [] } },
 *     mfa: {
 *       encryptionKey: config.get('MFA_ENCRYPTION_KEY'),
 *       issuer: 'My App',
 *     },
 *   }),
 *   inject: [ConfigService],
 *   controllers: { mfa: true },
 *   extraProviders: [
 *     { provide: BYMAX_AUTH_USER_REPOSITORY, useClass: PrismaUserRepository },
 *     { provide: BYMAX_AUTH_REDIS_CLIENT, useValue: redisClient },
 *   ],
 * })
 * ```
 *
 * @remarks
 * - Route prefix (`routePrefix` option) is applied by the consuming app via
 *   `RouterModule.register()` — the library's controller uses no path prefix.
 * - Guards (`JwtAuthGuard`, `RolesGuard`, `UserStatusGuard`) are registered as
 *   providers and must be applied per-controller or per-route via `@UseGuards()`.
 *   They are NOT registered as `APP_GUARD` to avoid polluting the host application.
 * - `NoOpEmailProvider` and `NoOpAuthHooks` are registered as fallbacks when the
 *   consumer does not supply those tokens in `extraProviders`. When `NoOpEmailProvider`
 *   is active, password-reset and OTP endpoints return `200 OK` but no email is sent —
 *   this is intentional for testing environments. Supply a real `BYMAX_AUTH_EMAIL_PROVIDER`
 *   in production to ensure reset emails are delivered.
 * - **MFA is opt-in.** Set `controllers: { mfa: true }` **on the `registerAsync()`
 *   call** (not inside `useFactory`, which throws at startup if you do) **and** supply `mfa.encryptionKey` + `mfa.issuer`
 *   in the factory return value. Omitting either leaves `MfaService` and
 *   `MfaRequiredGuard` completely unregistered. Setting `controllers.mfa: true`
 *   without the `mfa` configuration group causes a startup error.
 * - **Platform MFA.** When `controllers.mfa: true` and `platform.enabled: true`,
 *   supply `BYMAX_AUTH_PLATFORM_USER_REPOSITORY` in `extraProviders` so that platform
 *   admin MFA challenges can resolve the admin identity. Omitting the token causes an
 *   `AUTH_ERROR_CODES.TOKEN_INVALID` response on the first platform MFA challenge.
 */
@Module({})
export class BymaxAuthModule {
  /**
   * Registers the auth module asynchronously.
   *
   * @param options - Async registration options including a `useFactory` that
   *   returns `BymaxAuthModuleOptions`. Optionally supply `extraProviders` with
   *   the user repository and Redis client tokens.
   * @returns A fully configured `DynamicModule`.
   */
  static registerAsync(options: AuthModuleAsyncOptions): DynamicModule {
    const extraProviders = options.extraProviders ?? []
    const controllerFlags = validateRegistrationShapes(options.controllers, extraProviders)

    // BYMAX_AUTH_USER_REPOSITORY is required by AuthService, AccountStatusService (and through
    // it UserStatusGuard), SessionService, MfaService, OAuthService, InvitationService, and
    // PasswordResetService. Without it every request that touches user data fails with a NestJS
    // injection error at runtime. Catching the omission here — at synchronous module-build time —
    // gives a clear startup error, not a cryptic "No provider for BYMAX_AUTH_USER_REPOSITORY".
    if (!hasProviderToken(extraProviders, BYMAX_AUTH_USER_REPOSITORY)) {
      throw new Error(
        '[BymaxAuthModule] BYMAX_AUTH_USER_REPOSITORY is required in extraProviders. ' +
          'Provide your IUserRepository implementation: ' +
          '{ provide: BYMAX_AUTH_USER_REPOSITORY, useClass: YourUserRepository }.'
      )
    }

    // BYMAX_AUTH_REDIS_CLIENT is required by AuthRedisService and therefore by every downstream
    // service (token rotation, brute-force, OTP, sessions, MFA setup); the same synchronous check
    // as above gives a clear startup error instead of a cryptic NestJS DI failure at the first request.
    if (!hasProviderToken(extraProviders, BYMAX_AUTH_REDIS_CLIENT)) {
      throw new Error(
        '[BymaxAuthModule] BYMAX_AUTH_REDIS_CLIENT is required in extraProviders. ' +
          'Provide your ioredis client instance: ' +
          '{ provide: BYMAX_AUTH_REDIS_CLIENT, useValue: new Redis(url) }.'
      )
    }

    // ---------------------------------------------------------------------------
    // Feature flags — evaluated synchronously from the registerAsync() call options.
    // These control which providers and controllers are registered at module build time.
    // Cross-validation (checking that the required config groups are present) happens
    // inside the async factory below, after resolveOptions() has run.
    // ---------------------------------------------------------------------------

    // AuthController — opt-out. Enabled by default, disable via controllers.auth: false.
    const includeAuth = controllerFlags.auth !== false

    // MfaController — opt-in only. The consumer must set controllers.mfa: true when
    // they configure the `mfa` group. This prevents MfaService from being registered
    // without a valid mfa.encryptionKey/issuer in the resolved options.
    const includeMfa = controllerFlags.mfa === true

    // PasswordResetController — opt-out. Enabled by default unless explicitly disabled.
    const includePasswordReset = controllerFlags.passwordReset !== false

    // SessionController — opt-in. Requires controllers.sessions: true AND sessions.enabled: true
    // in the factory return value. Enabling the controller without session tracking active would
    // register endpoints that return stale/empty data.
    const includeSessions = controllerFlags.sessions === true

    // PlatformAuthController — opt-in. Requires platform.enabled: true in the resolved
    // options. MfaService is also required (platform MFA challenge endpoint) so the mfa group
    // must be configured as well.
    const includePlatform = controllerFlags.platform === true

    // OAuthController — opt-in. Requires the oauth group to be configured in the factory.
    // OAUTH_PLUGINS is built lazily via a factory provider so that buildOAuthPlugins()
    // runs after BYMAX_AUTH_OPTIONS is resolved rather than at module build time.
    const includeOAuth = controllerFlags.oauth === true

    // InvitationController — opt-in. Requires invitations.enabled: true in the resolved options.
    const includeInvitations = controllerFlags.invitations === true
    // Service API keys have no controller: the host's repository provider is what opts in.
    const includeApiKeys = hasProviderToken(extraProviders, BYMAX_AUTH_API_KEY_REPOSITORY)

    // EmailChangeController — opt-in. Boot is refused when the email provider cannot deliver the token.
    const includeEmailChange = controllerFlags.emailChange === true

    // WorkspaceController — opt-in. Needs the workspace layer, which the repository providers
    // register and `workspaces.enabled` configures; the factory below checks both.
    const includeWorkspaceController = controllerFlags.workspaces === true

    // WorkspaceInvitationController — opt-in, on the same workspace layer. Its service refuses to
    // boot when the email provider cannot deliver the invitation.
    const includeWorkspaceInvitations = controllerFlags.workspaceInvitations === true

    const includeWorkspaceAudit = hasAuditRepository(extraProviders)

    // Resolved options provider — wraps the consumer's factory with resolveOptions().
    const resolvedOptionsProvider: Provider = {
      provide: BYMAX_AUTH_OPTIONS,
      useFactory: async (...args: unknown[]): Promise<ResolvedOptions> => {
        // Nest supplies the injected values, and their types are the consumer's declaration.
        const { value: userOptions } = await pinned(callFactory(options.useFactory, args))

        // `controllers` belongs on the `registerAsync()` call, never in the factory's return value.
        // Nest decides a module's shape before any factory runs, so a `controllers` key here is read
        // by nothing: the flags are dropped and the endpoints they were meant to enable are simply
        // absent. It was documented; documentation is not a control.
        if (hostHasKey(userOptions, 'controllers')) {
          throw new Error(
            '[BymaxAuthModule] `controllers` must be passed to registerAsync() itself, not ' +
              'returned from useFactory — the module is assembled before the factory runs, so ' +
              'flags returned here are ignored and the endpoints are never registered.'
          )
        }

        assertRootIsStandardAtBoot()
        const resolved = readHostOptions(() => resolveOptions(userOptions))

        // Cross-validate: controllers.mfa: true without the mfa config group would
        // register MfaService with a null mfa getter and throw a TypeError at the first
        // MFA request. Catch this at startup where the error is actionable.
        if (includeMfa && resolved.mfa === undefined) {
          throw new Error(
            '[BymaxAuthModule] controllers.mfa: true requires the mfa group ' +
              '(encryptionKey and issuer) to be configured in the useFactory return value.'
          )
        }

        // Cross-validate: controllers.sessions: true without sessions.enabled: true registers
        // session endpoints that silently return empty data because SessionService.createSession()
        // is never called from the auth flow unless sessions are active. Catch misconfiguration
        // at startup rather than letting consumers debug empty session lists.
        if (includeSessions && resolved.sessions.enabled !== true) {
          throw new Error(
            '[BymaxAuthModule] controllers.sessions: true requires sessions.enabled: true ' +
              'in the useFactory return value.'
          )
        }

        // Cross-validate: controllers.platform: true requires platform.enabled: true
        // in the resolved options and the mfa group (MfaService backs the platform MFA challenge
        // endpoint). Also requires BYMAX_AUTH_PLATFORM_USER_REPOSITORY in extraProviders —
        // without it, all platform auth requests fail at runtime rather than at startup.
        // Stryker disable next-line OptionalChaining: resolveOptions always sets `platform`, so `resolved.platform?.enabled` and `.enabled` are identical
        if (includePlatform && !resolved.platform?.enabled) {
          throw new Error(
            '[BymaxAuthModule] controllers.platform: true requires ' +
              'platform.enabled: true in the useFactory return value.'
          )
        }
        if (includePlatform && resolved.mfa === undefined) {
          throw new Error(
            '[BymaxAuthModule] controllers.platform: true requires the mfa group ' +
              '(encryptionKey and issuer) to be configured — MfaService is used for ' +
              'platform admin MFA challenges.'
          )
        }
        if (
          includePlatform &&
          !hasProviderToken(extraProviders, BYMAX_AUTH_PLATFORM_USER_REPOSITORY)
        ) {
          throw new Error(
            '[BymaxAuthModule] controllers.platform: true requires ' +
              'BYMAX_AUTH_PLATFORM_USER_REPOSITORY in extraProviders. ' +
              'Omitting it will cause TOKEN_INVALID on all platform auth requests.'
          )
        }

        // Cross-validate: controllers.oauth: true without the oauth group would register
        // OAuthService without any plugins, causing all OAuth requests to throw OAUTH_FAILED.
        if (includeOAuth && !resolved.oauth) {
          throw new Error(
            '[BymaxAuthModule] controllers.oauth: true requires the oauth group ' +
              'to be configured in the useFactory return value.'
          )
        }

        // Cross-validate: controllers.invitations: true requires invitations.enabled: true.
        // Stryker disable next-line OptionalChaining: resolveOptions always sets `invitations`, so `resolved.invitations?.enabled` and `.enabled` are identical
        if (includeInvitations && !resolved.invitations?.enabled) {
          throw new Error(
            '[BymaxAuthModule] controllers.invitations: true requires ' +
              'invitations.enabled: true in the useFactory return value.'
          )
        }

        // Cross-validate: the service-key feature is registered by the repository provider and
        // configured by `apiKeys.enabled`. One without the other is a half-configured feature
        // that would either authenticate nothing or crash on first use, so it fails at startup.
        if (includeApiKeys !== resolved.apiKeys.enabled) {
          throw new Error(
            includeApiKeys
              ? '[BymaxAuthModule] BYMAX_AUTH_API_KEY_REPOSITORY is provided but apiKeys.enabled ' +
                  'is not true. Enable apiKeys in the useFactory return value, or remove the provider.'
              : '[BymaxAuthModule] apiKeys.enabled: true requires BYMAX_AUTH_API_KEY_REPOSITORY in ' +
                  'extraProviders. Provide your IApiKeyRepository implementation.'
          )
        }

        // Cross-validate: workspaces are registered by their two repository providers and
        // configured by `workspaces.enabled`; the flag and the providers must agree.
        assertWorkspaceProviders(
          resolved.workspaces !== undefined,
          hasProviderToken(extraProviders, BYMAX_AUTH_WORKSPACE_REPOSITORY),
          hasProviderToken(extraProviders, BYMAX_AUTH_MEMBERSHIP_REPOSITORY)
        )
        assertWorkspaceMounts(resolved, includeWorkspaceController, includeWorkspaceAudit)

        assertInvitationControllers(resolved, includeWorkspaceInvitations, includeInvitations)

        // Auditing every request was demanded: refuse a module that is plainly unable to write it.
        // The guard denies at runtime too, which also covers what is not inspectable here.
        if (resolved.apiKeys.auditMode === 'required' && cannotAuditApiKeys(extraProviders)) {
          throw new Error(
            "[BymaxAuthModule] apiKeys.auditMode: 'required' needs an onApiKeyRequest hook, and " +
              'the BYMAX_AUTH_HOOKS provider has none. Implement it, or use ' +
              "auditMode: 'best-effort'."
          )
        }

        return withHiddenConstructor(resolved)
      },
      inject: options.inject ?? []
    }

    // Service API keys — registered only when the host supplied the repository. The clock is a
    // fallback, like the email provider: the host replaces it only to test a boundary instant.
    const apiKeyProviders: Provider[] = includeApiKeys
      ? [
          ...(hasProviderToken(extraProviders, BYMAX_AUTH_API_KEY_CLOCK)
            ? []
            : [{ provide: BYMAX_AUTH_API_KEY_CLOCK, useClass: SystemApiKeyClock }]),
          ApiKeyLastUsedService,
          ApiKeyVerifierService,
          ApiKeyService,
          ApiKeyGuard,
          ApiKeyScopeAuditService
        ]
      : []

    // Workspace access — registered with the repositories that back it; `assertWorkspaceProviders`
    // refuses a module whose flag and providers disagree, so the service never starts half-wired.
    const includeWorkspaces = hasProviderToken(extraProviders, BYMAX_AUTH_WORKSPACE_REPOSITORY)
    const workspaceProviders = workspaceProvidersOf(includeWorkspaces, includeWorkspaceAudit)
    const workspaceInvitationProviders: Provider[] = includeWorkspaceInvitations
      ? [WorkspaceInvitationStore, WorkspaceInvitationService, WorkspaceInvitationAcceptService]
      : []

    // Fallback providers — each registered only when the consumer has not supplied that token.
    const emailProviders = fallback(extraProviders, BYMAX_AUTH_EMAIL_PROVIDER, NoOpEmailProvider)
    // The breach checker approves every password, so the credential path never reaches the
    // network unless the consumer wires a real checker (e.g. HibpBreachChecker).
    const breachCheckerProviders = fallback(
      extraProviders,
      BYMAX_AUTH_BREACH_CHECKER,
      CommonPasswordChecker
    )
    const hooksProviders = fallback(extraProviders, BYMAX_AUTH_HOOKS, NoOpAuthHooks)

    // ---------------------------------------------------------------------------
    // Controllers and provider arrays — built from the feature flags above.
    // ---------------------------------------------------------------------------

    const controllers = [
      ...(includeAuth ? [AuthController] : []),
      ...(includeMfa ? [MfaController] : []),
      ...(includePasswordReset ? [PasswordResetController] : []),
      ...(includeSessions ? [SessionController] : []),
      ...(includePlatform ? [PlatformAuthController, PlatformMfaController] : []),
      ...(includeOAuth ? [OAuthController] : []),
      ...(includeInvitations ? [InvitationController] : []),
      ...(includeEmailChange ? [EmailChangeController, EmailChangePendingController] : []),
      ...(includeWorkspaceController ? [WorkspaceController] : []),
      ...(includeWorkspaceInvitations ? [WorkspaceInvitationController] : []),
      ...(includeWorkspaceAudit ? [WorkspaceAuditController] : []),
      ...(controllerFlags.capabilities === true ? [CapabilitiesController] : [])
    ]

    // MfaService and MfaRequiredGuard are only registered when MFA is enabled so
    // that modules without MFA configuration have zero overhead from this feature.
    // Using a shared array prevents providers/exports from diverging when new MFA
    // components are added in the future.
    const mfaProviders: Provider[] = includeMfa ? [MfaService, MfaRequiredGuard] : []

    // MfaService is also required by PlatformAuthController for the MFA challenge endpoint.
    // Only register it here when MFA controllers are disabled — avoids duplicate registration
    // when both controllers.mfa and controllers.platform are true.
    const platformMfaProvider: Provider[] = includePlatform && !includeMfa ? [MfaService] : []

    // PasswordResetService is registered as a named provider array so providers/exports
    // stay in sync (same pattern as mfaProviders).
    const passwordResetProviders: Provider[] = includePasswordReset ? [PasswordResetService] : []

    // PlatformAuthService, JwtPlatformGuard, and PlatformRolesGuard — only when
    // controllers.platform: true.
    const platformProviders: Provider[] = includePlatform
      ? [PlatformAuthService, JwtPlatformGuard, PlatformRolesGuard]
      : []

    // OAuth providers — the plugins and the ID-token verifiers are built lazily from
    // BYMAX_AUTH_OPTIONS, so they run after the resolved options are available. OAuthService
    // is registered as a class provider alongside them.
    const oauthProviders: Provider[] = includeOAuth ? [...oauthOptionFactories(), OAuthService] : []

    const invitationProviders: Provider[] = includeInvitations ? [InvitationService] : []

    const emailChangeProviders: Provider[] = includeEmailChange ? [EmailChangeService] : []

    return withOptionalRoutes(controllerFlags, {
      module: BymaxAuthModule,
      imports: [
        ...(options.imports ?? []),
        // The bootstrap audits (API key scopes, rate-limit marker) walk controllers through discovery.
        DiscoveryModule,
        // A second call of the consumer factory, not resolveOptions: what it answers is not what the
        // BYMAX_AUTH_OPTIONS provider validated, so every sign and verify names the resolved secret.
        // expiresIn is omitted — TokenManagerService sets it per-call via accessSignOptions().
        JwtModule.registerAsync({
          // The factory runs here too, so it needs the modules the consumer's `inject` tokens come from.
          imports: options.imports ?? [],
          useFactory: async (...args: unknown[]) => {
            // Nest supplies the injected values, and their types are the consumer's declaration.
            const { value: userOptions } = await pinned(callFactory(options.useFactory, args))
            return checked(jwtModuleOptions(readHostOptions(() => userOptions.jwt.secret)))
          },
          inject: options.inject ?? []
        })
      ],
      providers: [
        // Consumer-supplied providers first so they can override internal ones.
        ...withGuardedViews(extraProviders),
        // Resolved options (depends on consumer's inject tokens).
        resolvedOptionsProvider,
        // Which controllers this registration mounted, and the contributor that reads it.
        //
        // The flags are computed above from the `controllers` argument, which Nest reads
        // synchronously — before any factory runs — so they cannot travel inside the resolved
        // options. The contributor needs them because a fragment naming a handler the document
        // does not contain FAILS a consumer's document build: a library that described its
        // platform routes on a deployment that never mounted them would break the build it was
        // supposed to describe.
        {
          provide: BYMAX_AUTH_REGISTERED_CONTROLLERS,
          useValue: {
            auth: includeAuth,
            passwordReset: includePasswordReset,
            mfa: includeMfa,
            sessions: includeSessions,
            platform: includePlatform,
            // One switch mounts both platform controllers, so they cannot disagree.
            platformMfa: includePlatform,
            invitations: includeInvitations,
            emailChange: includeEmailChange,
            oauth: includeOAuth,
            workspaces: includeWorkspaceController,
            workspaceInvitations: includeWorkspaceInvitations,
            workspaceAudit: includeWorkspaceAudit,
            accountDeletion: controllerFlags.accountDeletion === true,
            profile: controllerFlags.profile === true,
            capabilities: controllerFlags.capabilities === true
          } satisfies RegisteredControllers
        },
        AuthOpenApiContributor,
        AuthCapabilitiesService,
        // Fallback NoOp providers (skipped if consumer already supplied them).
        ...emailProviders,
        ...breachCheckerProviders,
        ...hooksProviders,
        // Core services.
        // AuthRedisService is registered directly (not via AuthRedisModule) so that the client and
        // the options provided via extraProviders are visible in the same module scope.
        AuthRedisService,
        RedisReadinessService,
        AuthRevocationService,
        AccountStatusService,
        AuthTokenVerifierService,
        PasswordService,
        TokenManagerService,
        TokenDeliveryService,
        WsTicketService,
        BruteForceService,
        // Registered unconditionally: it depends only on services that are always present, and
        // it is the one place a caller re-proves the password before a sensitive change.
        MfaFlowLockoutService,
        MfaRecordService,
        MfaChallengeService,
        MfaManagementService,
        ReauthenticationService,
        OtpService,
        // SessionService is always registered (not gated on includeSessions) because
        // AuthService.login() and AuthService.refresh() call session methods. Registering
        // it unconditionally avoids an injection error when sessions.enabled: true is set
        // but controllers.sessions: false (session tracking active, session UI disabled).
        SessionService,
        ...FLOW_SERVICES,
        // Guards — registered as providers so they can be applied via @UseGuards().
        JwtAuthGuard,
        RequestEncodingGuard,
        TrustedOriginGuard,
        ...RATE_LIMIT_PROVIDERS,
        // Applied by every library controller.
        NoStoreInterceptor,
        ...OBSERVABILITY_PROVIDERS,
        RolesGuard,
        UserStatusGuard,
        // MFA services and guard — only registered when controllers.mfa: true.
        ...mfaProviders,
        // MfaService for platform admin MFA challenges (when controllers.mfa is disabled).
        ...platformMfaProvider,
        // Password reset service — only registered when controllers.passwordReset !== false.
        ...passwordResetProviders,
        // Platform admin components — only when controllers.platform: true.
        ...platformProviders,
        // OAuth providers — only when controllers.oauth: true.
        ...oauthProviders,
        ...invitationProviders,
        // Address-change service — only when controllers.emailChange: true.
        ...emailChangeProviders,
        // Service API keys — only when the host supplied the repository.
        ...apiKeyProviders,
        ...workspaceProviders,
        ...workspaceInvitationProviders
      ],
      controllers,
      exports: [
        // Export resolved options so host-app modules can inspect configuration.
        BYMAX_AUTH_OPTIONS,
        // Export core services for host-app controllers that extend auth flows.
        ...FLOW_SERVICES,
        // Export guards so host-app modules can apply them without reimporting.
        JwtAuthGuard,
        RequestEncodingGuard,
        TrustedOriginGuard,
        ...RATE_LIMIT_PROVIDERS,
        RolesGuard,
        UserStatusGuard,
        // Export TokenDeliveryService for host-app refresh endpoints.
        TokenDeliveryService,
        // Export SessionService unconditionally — mirrors provider registration above.
        SessionService,
        // The same value `GET capabilities` answers, for a host that serves it on its own path.
        AuthCapabilitiesService,
        // Read by the optional observability subpath.
        ...OBSERVABILITY_EXPORTS,
        // Export ReauthenticationService so a host module can guard its own destructive routes
        // with the same password check and lockout counter the library uses.
        ReauthenticationService,
        // Export MFA components when enabled — allows host-app modules to inject
        // MfaService and apply MfaRequiredGuard without re-registering them.
        // Spreads mfaProviders directly so providers and exports always stay in sync.
        ...mfaProviders,
        // MfaService exported for platform admin use when MFA controllers are disabled.
        ...platformMfaProvider,
        // Export PasswordResetService when enabled — allows host-app modules to call
        // service methods (e.g. initiateReset) from custom controllers.
        ...passwordResetProviders,
        // Export platform admin components — allows host-app modules to apply
        // JwtPlatformGuard and PlatformRolesGuard without re-registering them.
        ...platformProviders,
        // Export OAuthService — allows host-app modules to extend OAuth flows.
        // NOTE: oauthProviders is NOT spread here because OAUTH_PLUGINS is an internal
        // injection token — host-app modules have no reason to inject the plugin array
        // directly. Only OAuthService is part of the public integration surface.
        ...(includeOAuth ? [OAuthService] : []),
        // Export email provider — allows host-app modules (e.g. custom invitation flows)
        // to inject the configured IEmailProvider without re-registering it.
        BYMAX_AUTH_EMAIL_PROVIDER,
        BYMAX_AUTH_BREACH_CHECKER,
        // Export InvitationService — allows host-app modules to send or manage invitations.
        ...invitationProviders,
        // Export EmailChangeService — a host app may want to drive the flow from its own
        // profile screen rather than through the shipped controller.
        ...emailChangeProviders,
        // Export AuthRedisService so host-app modules that apply JwtPlatformGuard,
        // WsJwtGuard, or other guards via @UseGuards() have AuthRedisService in scope.
        // NestJS auto-registers @UseGuards() guards as local providers in the controller's
        // module; all constructor deps must be resolvable from that module's context.
        AuthRedisService,
        // Export AuthRevocationService for the same @UseGuards() reason — the exported guards now
        // depend on it — and so a host bridging a realtime transport can inject it and consult
        // the revocation channels rather than granting a stream that outlives a logout.
        AuthRevocationService,
        // AccountStatusService is UserStatusGuard's only constructor dependency, so it must be
        // exported for the same @UseGuards() reason as the entries around it: the guard is
        // re-instantiated in the consumer's injector, where an unexported dep fails their boot.
        AccountStatusService,
        // AuthTokenVerifierService is the one call that establishes everything a guarded route
        // establishes, which is what a long-lived transport needs and cannot assemble from the
        // exported parts alone. `WsJwtGuard` depends on it, and a host may call it directly.
        AuthTokenVerifierService,
        // Same reason, for the two exported guards whose remaining constructor deps are not
        // covered by the entries above. Exporting the guard class is necessary but not
        // sufficient: because @UseGuards() re-instantiates the guard in the *consumer's*
        // injector, a dep missing here fails the consumer's boot with
        // UnknownDependenciesException even though the guard itself is exported.
        //
        //   UserStatusGuard -> AccountStatusService
        //   WsJwtGuard      -> AuthTokenVerifierService, WsTicketService
        //
        // Only the DIRECT dependency needs exporting. An exported provider arrives already
        // instantiated, so the consumer's injector binds that instance and never re-resolves its
        // own constructor — `AccountStatusService` reaches `BYMAX_AUTH_USER_REPOSITORY` through
        // this module, not through the consumer's. Measured both ways on the `@UseGuards`
        // consumer-module test: dropping the service fails it, dropping the repository token
        // does not.
        //
        // The repository token, one row down, is exported for its own reason: a host may inject
        // the very instance it supplied, and re-exporting it (rather than asking the consumer to
        // register the repository again) is what keeps every injector bound to the SAME object —
        // a second registration would resolve against a different one. Pinned by the `should
        // export BYMAX_AUTH_USER_REPOSITORY as the instance supplied by the consumer` test, which
        // is the one that fails without it.
        BYMAX_AUTH_USER_REPOSITORY,
        // The hooks, always: the `@ServiceKey()` guard and the optional `admin` subpath read them.
        BYMAX_AUTH_HOOKS,
        // Service API keys: the guard is re-instantiated in the consumer's injector by
        // `@ServiceKey()`, so its direct dependencies must be exported with it — the verifier and
        // the hooks. The service is public surface for a host's own admin routes.
        ...(includeApiKeys ? [ApiKeyGuard, ApiKeyVerifierService, ApiKeyService] : []),
        // The workspace access service is public surface: a host that changes memberships outside
        // the library calls its invalidation methods.
        ...workspaceProviders,
        // The invitation service is public surface too: a platform bootstrap invitation has no
        // route, so the host's own admin code issues and withdraws it through this service.
        ...(includeWorkspaceInvitations ? [WorkspaceInvitationService] : []),
        // WsTicketService also stands on its own as public surface: single-use ticket
        // handshakes are the credential a realtime transport is meant to use, and a consumer
        // cannot mint one without injecting this service.
        WsTicketService,
        // Export JwtModule so host-app modules that apply JWT-dependent guards via
        // @UseGuards() have JwtService in scope.
        JwtModule
      ]
    })
  }
}
