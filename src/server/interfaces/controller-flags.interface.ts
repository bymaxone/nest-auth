/**
 * @fileoverview The registration switches of the controllers a deployment mounts.
 *
 * @layer Interface
 */

/**
 * Granular control over which controllers are registered.
 * Allows disabling endpoints that are not needed for a specific application.
 */
export interface ControllerFlags {
  /** Enables `AuthController` (register, login, logout, refresh, me). Default: `true` */
  auth?: boolean

  /**
   * Enables `MfaController`, `MfaService`, and `MfaRequiredGuard`.
   *
   * **Opt-in** — must be set to `true` explicitly **on the `registerAsync()` call**,
   * not inside `useFactory`. The factory is evaluated asynchronously after the module
   * is built; this field is the synchronous activation switch.
   *
   * When set to `true`, the `mfa` group (`encryptionKey`, `issuer`) **must** also be
   * present in the `useFactory` return value — omitting it causes a startup error.
   *
   * Default: `false`
   */
  mfa?: boolean

  /** Enables `PasswordResetController`. Default: `true` */
  passwordReset?: boolean

  /**
   * Enables `SessionController`. **Opt-in** — `Default: false`. Also requires
   * `sessions.enabled: true`; setting one without the other is a startup error.
   */
  sessions?: boolean

  /**
   * Enables `PlatformAuthController`. **Opt-in** — `Default: false`. Also requires
   * `platform.enabled: true`; setting one without the other is a startup error.
   */
  platform?: boolean

  /**
   * Enables `OAuthController` and `OAuthService`.
   *
   * **Opt-in** — requires the `oauth` group to be configured in the `useFactory` return
   * value. Omitting the `oauth` group causes a startup error when this flag is `true`.
   *
   * Default: `false`
   */
  oauth?: boolean

  /**
   * Enables `InvitationController`. **Opt-in** — `Default: false`. Also requires
   * `invitations.enabled: true`; setting one without the other is a startup error.
   */
  invitations?: boolean

  /**
   * Enables `EmailChangeController` and `EmailChangeService`. **Opt-in** — `Default: false`.
   *
   * Requires the configured `IEmailProvider` to implement
   * `sendEmailChangeVerification`: the flow cannot deliver its token without it, and the
   * module refuses to boot rather than mint tokens nobody receives.
   */
  emailChange?: boolean

  /**
   * Enables `ProfileController`: `PATCH me`, which changes the caller's display name.
   * **Opt-in** — `Default: false`.
   *
   * Requires the user repository to implement `updateProfile`; the module refuses to boot without it.
   */
  profile?: boolean

  /**
   * Enables `WorkspaceController`: the workspace routes. **Opt-in** — `Default: false`.
   *
   * Requires `workspaces.enabled: true` and both workspace repository providers in
   * `extraProviders`; the module refuses to boot without them.
   */
  workspaces?: boolean

  /**
   * Enables `WorkspaceInvitationController`: invite, list, resend, revoke and preview.
   * **Opt-in** — `Default: false`.
   *
   * Requires `workspaces.enabled: true`, both workspace repository providers, and an email
   * provider that implements `sendWorkspaceInvitation`; the module refuses to boot without them.
   */
  workspaceInvitations?: boolean

  /**
   * Enables `AccountDeletionController` and `AccountDeletionService`: the caller deletes their own
   * account. **Opt-in** — `Default: false`.
   *
   * Requires the user repository to implement `delete`; the module refuses to boot without it.
   * With workspaces enabled, the deletion removes the account's memberships first.
   */
  accountDeletion?: boolean

  /**
   * Enables `CapabilitiesController`: `GET capabilities`, a public and cacheable description of
   * what this deployment offers. **Opt-in** — `Default: false`.
   *
   * `AuthCapabilitiesService` is registered whatever this says, so a host that prefers its own
   * path can inject the service and return the value itself.
   */
  capabilities?: boolean

  /**
   * Enables `TenantProbeController`: `GET tenants/probe?host=`, a public answer to whether a
   * tenant owns a host, for a sign-up form or a front end that must tell an unknown host from a
   * suspended one. **Opt-in** — `Default: false`. Needs `tenants.mode` other than `off`, and
   * `registryTenantResolver` as the `tenantIdResolver`: the probe answers from the base domain that
   * resolver holds.
   *
   * The answer is `{ exists: boolean }` for a tenant of any status and is cacheable for a minute;
   * a registry outage answers 503 and is never cached.
   */
  tenantProbe?: boolean
}
