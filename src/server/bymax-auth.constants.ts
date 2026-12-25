/**
 * NestJS injection tokens for @bymax-one/nest-auth.
 *
 * All tokens are `Symbol`-based to avoid collisions with string tokens used
 * by the host application or other libraries. Never substitute these with
 * string literals — Symbol tokens provide guaranteed uniqueness.
 *
 * @example
 * ```typescript
 * // Host application — provide the user repository
 * {
 *   provide: BYMAX_AUTH_USER_REPOSITORY,
 *   useClass: PrismaUserRepository,
 * }
 * ```
 *
 * @layer Constants
 */

/**
 * Token for the resolved `BymaxAuthModuleOptions` object.
 * Injected into every service that needs access to the module configuration.
 */
export const BYMAX_AUTH_OPTIONS = Symbol('BYMAX_AUTH_OPTIONS')

/**
 * Token for the `IUserRepository` implementation.
 * **Required** — must be provided by the host application.
 * Bound to a class that implements `IUserRepository`.
 */
export const BYMAX_AUTH_USER_REPOSITORY = Symbol('BYMAX_AUTH_USER_REPOSITORY')

/**
 * Token for the `IPlatformUserRepository` implementation.
 * **Conditional** — required when `platform.enabled = true`.
 * Bound to a class that implements `IPlatformUserRepository`.
 */
export const BYMAX_AUTH_PLATFORM_USER_REPOSITORY = Symbol('BYMAX_AUTH_PLATFORM_USER_REPOSITORY')

/**
 * Token for the `IEmailProvider` implementation.
 * **Required** — must be provided by the host application.
 * Bound to a class that implements `IEmailProvider`.
 */
export const BYMAX_AUTH_EMAIL_PROVIDER = Symbol('BYMAX_AUTH_EMAIL_PROVIDER')

/**
 * Token for the `IAuthHooks` implementation.
 * **Optional** — when not provided, all hooks are silently skipped.
 * Bound to a class that implements `IAuthHooks`.
 */
export const BYMAX_AUTH_HOOKS = Symbol('BYMAX_AUTH_HOOKS')

/**
 * Token for the account provisioner (`IAccountProvisioner`): the narrow door the `admin` subpath
 * uses to create an account with no request, so `PasswordService` never has to be exported.
 * Always provided by `BymaxAuthModule`, built from the library's own `AuthService`.
 *
 * For `@bymax-one/nest-auth/admin`; calling it directly creates an account without the admin
 * audit trail.
 */
export const BYMAX_AUTH_ACCOUNT_PROVISIONER = Symbol('BYMAX_AUTH_ACCOUNT_PROVISIONER')

/**
 * Token for the platform password preparer (`IPlatformPasswordPreparer`): the narrow door the `admin`
 * subpath hashes a platform administrator's password through, so `PasswordService` never has to be exported.
 * Always provided by `BymaxAuthModule`.
 *
 * For the platform account writes of `@bymax-one/nest-auth/admin`.
 */
export const BYMAX_AUTH_PLATFORM_PASSWORD_PREPARER = Symbol('BYMAX_AUTH_PLATFORM_PASSWORD_PREPARER')

/**
 * Injection token for the password breach checker (`IPasswordBreachChecker`).
 *
 * Optional. When the consumer supplies none, the module registers a checker that approves
 * every password, so the credential path never reaches the network unless asked to.
 */
export const BYMAX_AUTH_BREACH_CHECKER = Symbol('BYMAX_AUTH_BREACH_CHECKER')

/**
 * Token for the `ioredis` Redis client instance.
 * **Required** — must be provided by the host application.
 * Bound to an `ioredis` `Redis` instance configured for the host environment.
 */
export const BYMAX_AUTH_REDIS_CLIENT = Symbol('BYMAX_AUTH_REDIS_CLIENT')

/**
 * Token carrying which of this library's controllers the module actually registered.
 *
 * Internal, and it exists for one reader: the OpenAPI contributor. Registration is decided
 * synchronously, from the `controllers` argument to `registerAsync()`, before any factory runs —
 * `BymaxAuthModule` refuses a `controllers` key inside the factory's return value for exactly
 * that reason. So the resolved options cannot carry it, and a contributor that guessed would
 * name handlers the document does not contain, which fails a consumer's document build rather
 * than degrading.
 */
export const BYMAX_AUTH_REGISTERED_CONTROLLERS = Symbol('BYMAX_AUTH_REGISTERED_CONTROLLERS')

/**
 * Injection token for the host's {@link IApiKeyRepository} implementation.
 *
 * Supplying it in `extraProviders` together with `apiKeys.enabled: true` is what registers the
 * service-key feature; either one without the other is a startup error.
 */
export const BYMAX_AUTH_API_KEY_REPOSITORY = Symbol('BYMAX_AUTH_API_KEY_REPOSITORY')

/**
 * Injection token for the clock the service-key feature reads "now" from.
 *
 * Optional: the module registers the system clock when the host supplies none. It exists so
 * that expiry and revocation can be tested at the exact boundary instant.
 */
export const BYMAX_AUTH_API_KEY_CLOCK = Symbol('BYMAX_AUTH_API_KEY_CLOCK')

/**
 * Injection token for the host's {@link IWorkspaceRepository} implementation.
 *
 * Provide it in `extraProviders` together with {@link BYMAX_AUTH_MEMBERSHIP_REPOSITORY}: the
 * workspace feature reads and writes workspaces through this port.
 */
export const BYMAX_AUTH_WORKSPACE_REPOSITORY = Symbol('BYMAX_AUTH_WORKSPACE_REPOSITORY')

/**
 * Injection token for the host's {@link IMembershipRepository} implementation.
 *
 * Provide it in `extraProviders` together with {@link BYMAX_AUTH_WORKSPACE_REPOSITORY}: the
 * workspace feature reads and writes memberships through this port.
 */
export const BYMAX_AUTH_MEMBERSHIP_REPOSITORY = Symbol('BYMAX_AUTH_MEMBERSHIP_REPOSITORY')

/**
 * Injection token for the optional {@link IUserDirectoryRepository}, the read model behind the
 * administrative user directory. Provide it in `extraProviders`; a host that does not wants no directory
 * and the `admin` subpath answers `auth.feature_not_configured` where it is needed.
 */
export const BYMAX_AUTH_USER_DIRECTORY_REPOSITORY = Symbol('BYMAX_AUTH_USER_DIRECTORY_REPOSITORY')

/**
 * Injection token for the optional {@link ITenantRegistry}, the list of tenants a deployment accepts.
 * Provide it in `extraProviders`; without it no tenant is looked up and nothing about tenants changes.
 */
export const BYMAX_AUTH_TENANT_REGISTRY = Symbol('BYMAX_AUTH_TENANT_REGISTRY')

/**
 * Injection token for the host's {@link IWorkspaceAuditRepository} implementation.
 *
 * Optional, and a feature switch: providing it in `extraProviders` mounts
 * `GET workspaces/:workspaceId/audit` and registers {@link WorkspaceAuditService}. It needs the
 * workspace layer and `controllers.workspaces: true`; providing it without them is a startup error.
 */
export const BYMAX_AUTH_WORKSPACE_AUDIT_REPOSITORY = Symbol('BYMAX_AUTH_WORKSPACE_AUDIT_REPOSITORY')

/**
 * Injection token for the host's {@link IAuthEventRepository} implementation.
 *
 * Optional, and a feature switch together with `events.enabled`: providing it in `extraProviders`
 * while `events.enabled` is not true, or the reverse, is a startup error. Without it nothing is
 * recorded and the administrative reads answer `auth.feature_not_configured`.
 */
export const BYMAX_AUTH_EVENT_REPOSITORY = Symbol('BYMAX_AUTH_EVENT_REPOSITORY')

/*
 * Internal tokens: the guarded view of each repository the host provides. The library's own services inject these,
 * never the host's tokens above, so every record they read has been copied once behind `guardRepository`. The host's
 * tokens still resolve to the host's own instances, which the module exports as they are. These symbols are not
 * exported from the package.
 */

/** Guarded view of the host's {@link IUserRepository}, injected by the services that read dashboard users. */
export const GUARDED_USER_REPOSITORY = Symbol('GUARDED_USER_REPOSITORY')

/** Guarded view of the host's {@link IPlatformUserRepository}, injected by the platform-plane services. */
export const GUARDED_PLATFORM_USER_REPOSITORY = Symbol('GUARDED_PLATFORM_USER_REPOSITORY')

/** Guarded view of the host's {@link IApiKeyRepository}, injected by the API key services. */
export const GUARDED_API_KEY_REPOSITORY = Symbol('GUARDED_API_KEY_REPOSITORY')

/** Guarded view of the host's {@link IWorkspaceRepository}, injected by the workspace services. */
export const GUARDED_WORKSPACE_REPOSITORY = Symbol('GUARDED_WORKSPACE_REPOSITORY')

/** Guarded view of the host's {@link IMembershipRepository}, injected by the workspace and membership services. */
export const GUARDED_MEMBERSHIP_REPOSITORY = Symbol('GUARDED_MEMBERSHIP_REPOSITORY')

/** Guarded view of the host's {@link IWorkspaceAuditRepository}, injected by the audit service. */
export const GUARDED_WORKSPACE_AUDIT_REPOSITORY = Symbol('GUARDED_WORKSPACE_AUDIT_REPOSITORY')

/** Guarded view of the host's {@link IAuthEventRepository}, injected by the event recorder. */
export const GUARDED_AUTH_EVENT_REPOSITORY = Symbol('GUARDED_AUTH_EVENT_REPOSITORY')
