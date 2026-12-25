/**
 * Authentication lifecycle hooks contract for @bymax-one/nest-auth.
 *
 * Hooks allow consumers to inject custom logic at key points in the auth flow
 * without modifying library internals. All hooks are optional in the type. An unimplemented hook
 * is skipped, with two exceptions: every OAuth sign-in fails without `onOAuthLogin`, and under
 * `apiKeys.auditMode: 'required'` every API-key request is refused without `onApiKeyRequest`.
 *
 * @remarks
 * - `beforeRegister`, `beforeLogin`, `onOAuthLogin`, `beforeWorkspaceCreate`,
 *   `beforeAccountDeletion` and, under `apiKeys.auditMode: 'required'`, `onApiKeyRequest` are
 *   awaited: they delay the request, and a throw from one fails it.
 * - Every other call is not awaited: a throw or a rejection is logged as `AUTH_HOOK_FAILED` and
 *   changes nothing.
 * - Never access raw HTTP headers inside hooks — use `context.sanitizedHeaders`
 *   which has been pre-processed by the `sanitizeHeaders` utility to remove
 *   authorization tokens, cookies, and other sensitive values.
 *
 * @layer Interface
 */

import type { AdminAuditActor, AdminAuditEvent } from './admin-audit.interface'
import type { SessionAlertInfo } from './email-provider.interface'
import type { OAuthProfile } from './oauth-provider.interface'
import type { SafeAuthUser } from './user-repository.interface'
import type { WorkspaceAuditEvent } from './workspace-audit.interface'

/**
 * Request context passed to every hook invocation.
 *
 * Contains the minimal set of HTTP request metadata needed for audit logging,
 * rate limiting, and geolocation — without exposing sensitive header values.
 */
export interface HookContext {
  /** Internal user ID, available after the user has been identified. */
  userId?: string
  /** User email address, available after identification. */
  email?: string
  /** Tenant identifier, available in multi-tenant flows. */
  tenantId?: string
  /**
   * Which identity plane the event belongs to.
   *
   * Set on every context this library builds. It exists because the tenant alone cannot answer the
   * question: a platform administrator belongs to no tenant, and `MfaService` renders one as a
   * `SafeAuthUser` with the sentinel `tenantId: ''` because the type demands the field — while a
   * platform access token carries no tenant claim at all and reads `undefined`. A consumer
   * correlating a hook against a live connection by comparing those two values matches nothing on
   * the platform plane and silently skips every platform admin.
   *
   * Branch on this rather than on the shape of `tenantId`. Absent only on a context a consumer
   * built itself.
   */
  plane?: 'dashboard' | 'platform'
  /**
   * IP address of the originating request.
   *
   * @remarks
   * Must be extracted using a trusted proxy configuration (e.g. Express
   * `app.set('trust proxy', 1)`). Never read directly from `X-Forwarded-For`
   * without proxy trust configured — false IPs undermine brute-force protection
   * and geolocation-based alerting.
   */
  ip: string
  /** Raw `User-Agent` header value from the request. */
  userAgent: string
  /**
   * Headers pre-sanitized by the `sanitizeHeaders` utility — never raw request headers.
   * Sensitive values (authorization, cookies, tokens, secrets, keys) have been removed
   * and all keys are normalized to lowercase.
   */
  sanitizedHeaders: Record<string, string | string[] | undefined>
  /**
   * Who removed the account, when an administrator or a system caller made the removal through
   * `AuthAccountAdminService.deleteUser`: on {@link IAuthHooks.beforeAccountDeletion}, on
   * {@link IAuthHooks.afterAccountDeletion}, and on the `member.removed` events of
   * {@link IAuthHooks.onWorkspaceEvent} that the removal emits, one per membership, because the memberships
   * are removed with the same context. Absent on the account's own deletion (`POST /account/delete`),
   * where the caller is the account itself and is already the `user` the hook receives, and on every
   * hook that does not belong to a removal made by `deleteUser`.
   */
  actor?: AdminAuditActor
  /**
   * `true` only on the {@link IAuthHooks.beforeWorkspaceCreate} call made before an invitation
   * signup creates its account. The `user` of that call is provisional: its `id` is empty, so it
   * cannot be looked up. Absent on every other call.
   */
  accountPending?: boolean
  /**
   * How the library found the account of an OAuth sign-in. Set on every context of an OAuth
   * sign-in, the {@link IAuthHooks.onOAuthLogin} call included; absent on every other flow.
   */
  oauthLogin?: OAuthLoginContext
}

/**
 * What the library knows about an OAuth sign-in before {@link IAuthHooks.onOAuthLogin} decides it.
 */
export interface OAuthLoginContext {
  /**
   * `true` when the `existingUser` given to the hook is the account already linked to this
   * provider subject (`findByOAuthId`); `false` when it is an account found by a verified address,
   * or when there is none.
   */
  linkedBySubject: boolean
  /**
   * `false` only when the provider's ID token carried no `email` claim at all (Apple after the
   * first sign-in). The redirect flow always carries one; an empty or unverified address is a
   * claim that is present.
   */
  emailClaimed: boolean
}

/**
 * Return value of the {@link IAuthHooks.beforeRegister} hook.
 *
 * Controls whether the registration should proceed and optionally overrides
 * default field values assigned to the new user.
 */
export interface BeforeRegisterResult {
  /** When `false`, registration is rejected with `403 auth.forbidden`. */
  allowed: boolean
  /**
   * Why it was refused, for the host's own use: the library does not read it and the caller is not
   * given it.
   */
  reason?: string
  /**
   * Optional field overrides applied to the new user record before persistence.
   * Only fields explicitly set here are modified; omitted fields use defaults.
   */
  modifiedData?: {
    /** Override the default role assigned at registration (e.g. `'viewer'`). */
    role?: string
    /** Override the initial account status (e.g. `'pending'`, `'active'`). */
    status?: string
    /** Override the email-verification state; ignored when verification is required. */
    emailVerified?: boolean
  }
}

/**
 * Return value of the {@link IAuthHooks.onOAuthLogin} hook.
 *
 * Determines how an OAuth login should be handled when the provider profile
 * arrives (create new user, link to existing, or reject).
 */
export interface OAuthLoginResult {
  /**
   * Desired action for this OAuth login attempt:
   * - `'create'` — provision a new user account from the OAuth profile.
   * - `'link'`   — keep the OAuth identity linked to the user passed as `existingUser`;
   *   refused when there is none.
   * - `'reject'` — deny the login attempt (e.g. domain allowlist enforcement).
   */
  action: 'link' | 'create' | 'reject'
  /**
   * Why it was rejected, for the host's own use: the library does not read it and the caller is
   * answered `auth.oauth_failed` without it.
   */
  reason?: string
}

/**
 * Why sessions were revoked, as reported to {@link IAuthHooks.onSessionsRevoked}.
 *
 * - `logout`: the owner signed out.
 * - `session_revoked`: one named session was revoked.
 * - `other_sessions_revoked`: every session but the current one was revoked.
 * - `all_sessions_revoked`: every session was revoked by the caller's request.
 * - `account_unavailable`: a refresh found the account missing or blocked.
 * - `password_changed` / `password_reset`: the password was replaced.
 * - `mfa_enabled` / `mfa_disabled`: the second factor changed.
 * - `session_evicted`: the session limit pushed out a session.
 * - `refresh_reuse`: a consumed refresh token was replayed and its family was revoked.
 * - `account_deleted`: the account is being deleted.
 */
export type SessionRevocationReason =
  | 'logout'
  | 'session_revoked'
  | 'other_sessions_revoked'
  | 'all_sessions_revoked'
  | 'account_unavailable'
  | 'password_changed'
  | 'password_reset'
  | 'mfa_enabled'
  | 'mfa_disabled'
  | 'session_evicted'
  | 'refresh_reuse'
  | 'account_deleted'

/** What {@link IAuthHooks.onSessionsRevoked} is told about one revocation. */
export interface SessionsRevokedEvent {
  /** The account whose sessions were revoked. */
  userId: string
  /** The account's tenant. Absent on the platform plane, and for a session record that names none. */
  tenantId?: string
  /** The identity plane of the account. */
  plane: 'dashboard' | 'platform'
  /** Why the sessions were revoked. */
  reason: SessionRevocationReason
  /**
   * SHA-256 hashes of the revoked refresh sessions, when the operation names them. Absent when it
   * does not, as for a revocation of every session: read that as "any session of this account".
   */
  sessionIds?: string[]
}

/**
 * Optional lifecycle hooks that consumers can implement to extend the default
 * authentication behaviour of @bymax-one/nest-auth.
 *
 * @remarks
 * Register the implementation under the `BYMAX_AUTH_HOOKS` token, in the `extraProviders` of
 * `BymaxAuthModule.registerAsync()`. It replaces {@link NoOpAuthHooks} entirely, so extend that
 * class to keep its `onOAuthLogin`.
 *
 * Hook parameters use {@link SafeAuthUser} instead of the full `AuthUser` to
 * ensure that `passwordHash`, `mfaSecret`, and `mfaRecoveryCodes` are never
 * forwarded to consumer code (analytics, audit loggers, etc.).
 *
 * @example
 * ```typescript
 * class MyAuthHooks extends NoOpAuthHooks implements IAuthHooks {
 *   async afterLogin(user: SafeAuthUser, context: HookContext): Promise<void> {
 *     await this.auditService.log('login', user.id, context.ip)
 *   }
 * }
 * ```
 */
export interface IAuthHooks {
  /**
   * Called before a new user account is persisted during registration.
   *
   * Use this hook to enforce domain allowlists, custom business rules, or to
   * override default field values (role, status, emailVerified) for the new user.
   * Return `{ allowed: false, reason }` to reject the registration.
   *
   * @param data - The normalized email, the name and the resolved tenant.
   * @param context - Request metadata (IP, user agent, sanitized headers).
   * @returns A {@link BeforeRegisterResult} controlling whether to proceed.
   */
  beforeRegister?(
    data: { email: string; name: string; tenantId: string },
    context: HookContext
  ): Promise<BeforeRegisterResult> | BeforeRegisterResult

  /**
   * Called immediately after a new user account has been successfully created.
   *
   * Use this hook for post-registration side effects: welcome emails, analytics
   * events, audit log entries, or CRM sync.
   *
   * @param user - The newly created user (credential fields omitted).
   * @param context - Request metadata (IP, user agent, sanitized headers).
   */
  afterRegister?(user: SafeAuthUser, context: HookContext): Promise<void> | void

  /**
   * Called before credentials are validated during a login attempt.
   *
   * Use this hook to enforce pre-authentication rules such as tenant-level IP
   * allowlists, login-time restrictions, or maintenance-mode blocks.
   *
   * **To abort the login:** throw an exception (e.g. `throw new UnauthorizedException()`).
   * Returning normally (void) allows the login to proceed to credential validation.
   * Unlike `beforeRegister`, there is no return-value-based rejection — throwing is
   * the only way to block. The request fails with what was thrown, so choose an exception that
   * answers the status you intend.
   *
   * @param email - The email address of the login request, trimmed and lower-cased.
   * @param tenantId - The tenant context for this login attempt.
   * @param context - Request metadata (IP, user agent, sanitized headers).
   */
  beforeLogin?(email: string, tenantId: string, context: HookContext): Promise<void> | void

  /**
   * Called immediately after a successful login and token issuance.
   *
   * Use this hook for post-login side effects: last-login timestamp updates,
   * audit log entries, or analytics events.
   *
   * @param user - The authenticated user (credential fields omitted).
   * @param context - Request metadata (IP, user agent, sanitized headers).
   */
  afterLogin?(user: SafeAuthUser, context: HookContext): Promise<void> | void

  /**
   * Called after the user's session has been successfully invalidated (logout).
   *
   * Use this hook to clean up session-related state, emit audit events, or
   * notify downstream services.
   *
   * Fired by a logout that completes and can name its owner, from the session record, from the
   * marker a failed attempt left or, for a refresh token already exchanged, from a session its
   * sign-in still holds. A failed attempt does not fire it; its retry does, once for
   * retries made one after another, and possibly more than once when attempts run concurrently.
   * A logout is not reported when the marker could not be written or has expired by the retry.
   *
   * @param userId - The internal ID of the user who logged out.
   * @param context - Request metadata (IP, user agent, sanitized headers).
   */
  afterLogout?(userId: string, context: HookContext): Promise<void> | void

  /**
   * Called after a platform administrator's session has been invalidated.
   *
   * Separate from {@link IAuthHooks.afterLogout} rather than sharing it with a `plane` marker,
   * deliberately: an existing `afterLogout` handler was written for dashboard users and may look up
   * a tenant, so routing platform events into it would change what that handler receives without
   * the handler asking. A distinct member is additive and unambiguous.
   *
   * **`PlatformAuthService` reports a completed logout only through this hook**, and emits no
   * other. A consumer that does not implement it learns nothing when an administrator signs out.
   * That matters most for a live platform stream, which has no other signal to close on.
   *
   * It follows the same rule as {@link IAuthHooks.afterLogout}, the retry of a failed attempt
   * included.
   *
   * @param userId - The internal ID of the administrator who logged out.
   * @param context - Request metadata; `plane` is `'platform'` and there is no tenant.
   */
  afterPlatformLogout?(userId: string, context: HookContext): Promise<void> | void

  /**
   * Called when a login attempt is refused.
   *
   * Without a hook on the failure side, authentication has no structured seam there: the events
   * that matter most to detection — a burst of wrong passwords, an account tripping its lockout,
   * a stolen refresh token being replayed — existed only as English log lines whose wording is not
   * a contract and whose change is not semver-visible. ASVS v5 §16.3.1 expects authentication
   * operations to be logged with their outcome, and §6.1.1 expects an *adaptive* response, which
   * needs a signal to adapt to.
   *
   * The email is passed rather than a user id because the common case has no user: a failure
   * against an address that does not exist is exactly the credential-stuffing signal a consumer
   * wants. `userId` is present only when the account resolved.
   *
   * Fire-and-forget: a throw is logged and swallowed, never turned into a different answer for
   * the caller.
   *
   * @param details - What failed, and for whom, as far as it is known.
   * @param context - Request metadata (IP, user agent, sanitized headers).
   */
  onLoginFailed?(
    details: {
      /** The address the attempt was made against, trimmed and lower-cased. */
      email: string
      /** The tenant the attempt was scoped to. */
      tenantId: string
      /**
       * Present for a wrong password, `account_blocked` and `email_not_verified`. Absent for an
       * unknown account, an account with no password and `locked_out`.
       */
      userId?: string
      /**
       * Why it was refused. `invalid_credentials` covers both an unknown address and a wrong
       * password — the two are deliberately indistinguishable to the *caller*, but not to the
       * hook, which the `userId` above tells apart.
       */
      reason: 'invalid_credentials' | 'account_blocked' | 'email_not_verified' | 'locked_out'
    },
    context: HookContext
  ): Promise<void> | void

  /**
   * Called when an identifier crosses the brute-force threshold and is locked out.
   *
   * The single highest-value moment for alerting: one account under sustained attack, or —
   * seen across many identifiers at once — a credential-stuffing run in progress. It is also
   * the moment a support queue is about to receive a call, since the lockout is indiscriminate
   * about who is doing the guessing.
   *
   * @param details - The locked identifier and the window it is locked for.
   * @param context - Request metadata (IP, user agent, sanitized headers).
   */
  onLockout?(
    details: {
      /** The address that was locked, trimmed and lower-cased. */
      email: string
      /** The tenant the lockout is scoped to. */
      tenantId: string
      /**
       * Seconds until the window expires and attempts are accepted again. When the remaining
       * time cannot be read from the store this is the configured `bruteForce.windowSeconds`,
       * an upper bound, rather than the exact remainder.
       */
      retryAfterSeconds: number
    },
    context: HookContext
  ): Promise<void> | void

  /**
   * Called when a consumed refresh token is replayed after its grace window — the signature of
   * a stolen token — and its family is revoked.
   *
   * This is the strongest evidence of compromise the library produces. It is not a guess about
   * risk: a token that was already exchanged has been presented again by *someone*, and one of
   * the two holders is not the owner. A consumer wanting to force a password reset, page an
   * on-call, or raise the account's risk score has nothing else to key on.
   *
   * @param details - Whose lineage was revoked.
   * @param context - Request metadata (IP, user agent, sanitized headers).
   */
  onRefreshTokenReuseDetected?(
    details: {
      /** The account whose token family was revoked. */
      userId: string
      /** The revoked lineage, for correlating with a session listing. */
      familyId: string
    },
    context: HookContext
  ): Promise<void> | void

  /**
   * Called after MFA has been successfully enabled on a user account.
   *
   * Use this hook to send security notifications (via `IEmailProvider`),
   * update audit logs, or propagate the change to downstream systems.
   *
   * @param user - The user who enabled MFA, as the enrolment left it: `mfaEnabled` is `true`
   *   (credential fields omitted).
   * @param context - Request metadata (IP, user agent, sanitized headers).
   */
  afterMfaEnabled?(user: SafeAuthUser, context: HookContext): Promise<void> | void

  /**
   * Called after MFA has been successfully disabled on a user account.
   *
   * Use this hook to send security alerts, update audit logs, or enforce
   * organizational policies that require MFA.
   *
   * @param user - The user whose MFA was disabled, as the removal left it: `mfaEnabled` is
   *   `false` (credential fields omitted). Fired for a user-initiated disable and for an
   *   administrative `resetMfa` alike.
   * @param context - Request metadata (IP, user agent, sanitized headers).
   */
  afterMfaDisabled?(user: SafeAuthUser, context: HookContext): Promise<void> | void

  /**
   * Called after MFA recovery codes have been successfully regenerated.
   *
   * Use this hook to send a security alert reminding the user to store the new
   * codes safely, append an audit-log entry, or propagate the rotation to
   * downstream systems. The plain-text codes themselves are NOT passed to the
   * hook — they are only delivered to the requesting client.
   *
   * @param user - The user whose recovery codes were regenerated
   *   (credential fields omitted).
   * @param context - Request metadata (IP, user agent, sanitized headers).
   */
  afterMfaRecoveryCodesRegenerated?(user: SafeAuthUser, context: HookContext): Promise<void> | void

  /**
   * Called for every dashboard session the library records when `sessions.enabled` is set, from a
   * known device or not. A token rotation records none.
   *
   * Use this hook to trigger new-session security alerts (via
   * `IEmailProvider.sendNewSessionAlert`) or to update device tracking records.
   *
   * @param user - The authenticated user (credential fields omitted).
   * @param sessionInfo - Device, IP, and session hash for the new session.
   * @param context - Request metadata (IP, user agent, sanitized headers).
   */
  onNewSession?(
    user: SafeAuthUser,
    sessionInfo: SessionAlertInfo,
    context: HookContext
  ): Promise<void> | void

  /**
   * Called after the user's email address has been successfully verified.
   *
   * Use this hook to unlock features gated on email verification, send welcome
   * emails, or emit analytics events.
   *
   * @param user - The user whose email was verified (credential fields omitted).
   * @param context - Request metadata (IP, user agent, sanitized headers).
   */
  afterEmailVerified?(user: SafeAuthUser, context: HookContext): Promise<void> | void

  /**
   * Called after the user has successfully completed a password reset.
   *
   * Use this hook to send confirmation emails or update audit logs.
   *
   * @param user - The user who reset their password (credential fields omitted).
   * @param context - Request metadata (IP, user agent, sanitized headers).
   */
  afterPasswordReset?(user: SafeAuthUser, context: HookContext): Promise<void> | void

  /**
   * Called after the caller changed their own display name through `PATCH me`.
   *
   * Not awaited and not called when the submitted name equals the stored one. Use it to record who
   * changed what.
   *
   * @param user - The account with its new name (credential fields omitted).
   * @param previous - What the account held before the change.
   * @param context - Request metadata (IP, user agent, sanitized headers).
   */
  afterProfileUpdated?(
    user: SafeAuthUser,
    previous: { name: string },
    context: HookContext
  ): Promise<void> | void

  /**
   * Called when a user attempts to log in via OAuth and a profile has been
   * retrieved from the provider.
   *
   * Use this hook to decide whether to create a new account, link the OAuth
   * identity to an existing account, or reject the login (e.g. domain allowlists).
   *
   * @param profile - Normalized OAuth profile from the provider.
   * @param existingUser - The user already linked to this provider identity (credential
   *   fields omitted), found by provider id within the flow's tenant; `null` when this identity
   *   is not linked to anyone. The redirect flow never looks it up by email. A native ID-token
   *   sign-in without a link offers the account owning the token's address only when the provider
   *   verified it. When that account never verified the address itself, the sign-in is refused
   *   with `auth.oauth_failed` and this hook is not called. `context.oauthLogin.linkedBySubject`
   *   says which it is. Choosing `'create'` for an
   *   address another account already owns is refused with `auth.oauth_email_mismatch`. Choosing
   *   `'link'` for an account that already holds another provider identity is refused with
   *   `auth.oauth_failed`, and its old link is kept.
   * @param context - Request metadata (IP, user agent, sanitized headers), and `oauthLogin`: how
   *   the account was found and whether the token carried an `email` claim. A native token without
   *   one has `profile.email === ''`, and is never given to this hook without a subject link.
   * @returns An {@link OAuthLoginResult} controlling the account resolution strategy.
   */
  onOAuthLogin?(
    profile: OAuthProfile,
    existingUser: SafeAuthUser | null,
    context: HookContext
  ): Promise<OAuthLoginResult> | OAuthLoginResult

  /**
   * Called after an invited user has successfully accepted their invitation and
   * completed account setup.
   *
   * Use this hook to update tenant membership records, notify the inviter, or
   * emit onboarding analytics events.
   *
   * @param user - The user who accepted the invitation (credential fields omitted).
   * @param context - Request metadata (IP, user agent, sanitized headers).
   */
  afterInvitationAccepted?(user: SafeAuthUser, context: HookContext): Promise<void> | void

  /**
   * Called when the session manager evicts an existing session to make room for
   * a new one (the oldest, when the session limit is reached).
   *
   * Use this hook to alert the affected user, emit a security audit event, or
   * track potential unauthorized access (an attacker establishing a new session
   * will silently evict a legitimate one).
   *
   * @param userId - The internal ID of the user whose session was evicted.
   * @param evictedSessionHash - The SHA-256 hash of the evicted refresh token.
   *   This is the same value stored in Redis — never the raw token.
   * @param context - Request metadata (IP, user agent, sanitized headers).
   */
  onSessionEvicted?(
    userId: string,
    evictedSessionHash: string,
    context: HookContext
  ): Promise<void> | void
  /**
   * Called after every revocation of refresh sessions, on both identity planes, whatever caused it.
   * The other hooks of the same moments, such as `afterLogout` or `onSessionEvicted`, still fire.
   * Ending one session ends its whole sign-in, so `sessionIds` can name more than one session; a
   * logout names the others in a second event.
   *
   * Runs after the store has deleted the sessions, and is not awaited: a rejection or a throw is
   * logged and changes nothing. It also runs when the sessions were deleted and a later write of
   * the same operation was refused, so the operation can report a failure after the event. Treat it
   * as idempotent: a retried operation can report the same account again.
   *
   * @param event - Whose sessions, on which plane, why, and which ones when known.
   */
  onSessionsRevoked?(event: SessionsRevokedEvent): Promise<void> | void

  /**
   * Called once for every request guarded by a service API key, refusals included.
   *
   * The audit trail for machine callers: who (the key's label), what (method and route
   * pattern) and how it ended. Fires for an admitted request, for every refused credential, for
   * a key missing a scope, and for a route that declares no scopes at all.
   *
   * By default the call is fired without being awaited and a failure is only logged. With
   * `apiKeys.auditMode: 'required'` it is awaited and a failure DENIES the request, for hosts
   * whose audit row is a record they must have.
   *
   * The event never carries the presented key or its secret. `reason` is for the operator: the
   * caller is always given the same answer for a bad credential.
   *
   * @param event - What was asked, by whom, and how it ended.
   * @param context - Request metadata (IP, user agent, sanitized headers).
   */
  onApiKeyRequest?(event: ApiKeyAccessEvent, context: HookContext): Promise<void> | void

  /**
   * Called after `ApiKeyService` wrote a key: issued, rotated or revoked.
   *
   * Never awaited: a rejection or a throw is logged and changes neither the result nor the write.
   * `ApiKeyService` is called by the host, so a host that must have its audit row before it
   * answers writes that row at its own call site, where it can fail the request; this hook is
   * for the rows that may be lost. The event carries no secret, digest or plaintext key.
   *
   * One event per state change written: `issue` emits `issued`; `rotate` emits `rotated` for the
   * new key and, when the overlap is 0 so that the old key is revoked, `revoked` for the old one;
   * `revoke` emits `revoked`. A rotation with an overlap above 0 only moves the old key's expiry,
   * so it emits nothing for the old key.
   *
   * @param event - What was written, by whom (`actor`, as the host gave it) and when.
   * @param context - Always `undefined`: the service runs outside a request.
   */
  onApiKeyLifecycle?(event: ApiKeyLifecycleEvent, context?: HookContext): Promise<void> | void

  /** Audits an administrative write (see {@link AdminAuditEvent}); awaited before it. Absent: those writes are refused. */
  onAdminAction?(event: AdminAuditEvent, context?: HookContext): Promise<void> | void

  /**
   * Called before a workspace is created, and able to refuse it (a plan, a quota, an approval).
   *
   * Runs before the workspace is written, after the per-user limit except on the signup below; the
   * create route checks `workspaces.allowCreate` first, an invitation acceptance does not. A refusal answers
   * `403 auth.forbidden`; `reason` is returned to the caller, so keep it free of anything
   * sensitive. A hook that throws refuses the creation too.
   *
   * On an invitation signup that creates a workspace (by password or through an OAuth provider)
   * the call comes before the account exists, so that a refusal leaves no account behind: `context.accountPending` is `true`
   * and `user` is provisional, with an empty `id`, `role` and `status`. Test the flag rather than
   * looking the user up by id.
   *
   * @param user - The identity creating the workspace.
   * @param data - What it asked for: the trimmed name.
   * @param context - Request metadata (IP, user agent, sanitized headers).
   * @returns Whether to proceed.
   */
  beforeWorkspaceCreate?(
    user: SafeAuthUser,
    data: { name: string },
    context: HookContext
  ): Promise<BeforeWorkspaceCreateResult> | BeforeWorkspaceCreateResult

  /**
   * Called with an audit event: after a workspace or membership change has committed, after an
   * invitation was sent, resent, revoked or accepted, and for a refused access or a workspace switch.
   *
   * Informational and best-effort: it never delays or fails the operation, and it can be lost, for
   * instance if the process dies before the call. The repository gets no audit row for `member.invited`,
   * `invitation.resent`, `invitation.revoked`, `access.denied` or `workspace.switched`, and gets
   * one for `invitation.accepted` only when `IMembershipRepository.create` added the membership.
   *
   * @param event - What changed, and who did it.
   * @param context - Request metadata (IP, user agent, sanitized headers).
   */
  onWorkspaceEvent?(event: WorkspaceAuditEvent, context: HookContext): Promise<void> | void

  /**
   * Called before an account is deleted, and able to refuse it (an unpaid invoice, a legal hold).
   *
   * Runs after the caller has re-proved who they are and before anything is changed, so a refusal
   * leaves the account, its memberships and its sessions as they were. A refusal answers
   * `403 auth.forbidden`; `reason` is returned to the caller, so keep it free of anything
   * sensitive. A hook that throws refuses the deletion too.
   *
   * @param user - The account about to be deleted.
   * @param context - Request metadata (IP, user agent, sanitized headers).
   * @returns Whether to proceed.
   */
  beforeAccountDeletion?(
    user: SafeAuthUser,
    context: HookContext
  ): Promise<BeforeAccountDeletionResult> | BeforeAccountDeletionResult

  /**
   * Called once an account has been deleted: its memberships removed, its sessions revoked, the
   * library's own records of it cleared and the repository row gone. The place to erase what the
   * host keeps about the account elsewhere.
   *
   * Not awaited, and never rolls the deletion back: by the time it runs the identity no longer
   * exists, so a throw or a rejection is logged as `AUTH_HOOK_FAILED` and the caller is still
   * answered as deleted. A host that must not lose this step records the snapshot durably before
   * doing slow work with it. After an administrative removal whose directory threw, it may run twice
   * for one account, so the handler must be idempotent.
   *
   * @param account - Who was deleted: the id, the tenant and the address, copied before the row went.
   * @param context - Request metadata (IP, user agent, sanitized headers).
   */
  afterAccountDeletion?(account: DeletedAccount, context: HookContext): Promise<void> | void

  /**
   * Called once an address change has moved: requested, replaced by a newer request, mailed again,
   * cancelled, or confirmed. The place for a host to write its audit row.
   *
   * Not awaited, and it never changes an outcome: it runs after the change is committed, so a throw
   * or a rejection is logged as `AUTH_HOOK_FAILED` and the caller is still answered as before.
   * Nothing fires for a request that changed nothing (a cancel with nothing pending, a refused
   * resend). `event.newEmail` is the full address the change names, the host's own audit row needs it.
   *
   * @param event - What happened, to which account, and to which address.
   * @param context - Request metadata (IP, user agent, sanitized headers).
   */
  onEmailChangeLifecycle?(
    event: EmailChangeLifecycleEvent,
    context: HookContext
  ): Promise<void> | void
}

/** What {@link IAuthHooks.onEmailChangeLifecycle} is told. */
export interface EmailChangeLifecycleEvent {
  /** `requested`, or `replaced` when it superseded a pending change; `resent`; `cancelled`; `confirmed`. */
  type: 'requested' | 'replaced' | 'resent' | 'cancelled' | 'confirmed'
  /** The account. */
  userId: string
  /** The account's tenant. */
  tenantId: string
  /** The address the change moves the account to, in full. */
  newEmail: string
  /** The address the account left; set for `confirmed` only. */
  previousEmail: string | null
  /** When the token stops working, ISO 8601; `null` for `cancelled` and `confirmed`. */
  expiresAt: string | null
  /** Why it was cancelled; set for `cancelled` only. `address_taken` is a drop the library made, not the owner. */
  reason?: 'user' | 'address_taken'
}

/** Return value of the {@link IAuthHooks.beforeAccountDeletion} hook. */
export interface BeforeAccountDeletionResult {
  /** When `false`, the account is not deleted and `reason` is returned to the caller. */
  allowed: boolean
  /** Human-readable explanation surfaced when `allowed` is `false`; keep it non-sensitive. */
  reason?: string
}

/** What {@link IAuthHooks.afterAccountDeletion} is told about the account that was deleted. */
export interface DeletedAccount {
  /** The deleted account's id. */
  id: string
  /** The tenant it belonged to. */
  tenantId: string
  /** Its address, which a hard delete has now freed for a new registration. */
  email: string
}

/** Return value of the {@link IAuthHooks.beforeWorkspaceCreate} hook. */
export interface BeforeWorkspaceCreateResult {
  /** When `false`, the workspace is not created and `reason` is returned to the caller. */
  allowed: boolean
  /** Human-readable explanation surfaced when `allowed` is `false`; keep it non-sensitive. */
  reason?: string
}

/** Why a service-key request was refused. Absent on an admitted request. */
export type ApiKeyDenyReason =
  | 'missing'
  | 'malformed'
  | 'unknown'
  | 'wrong_secret'
  | 'revoked'
  | 'expired'
  | 'scope_insufficient'
  | 'route_undeclared'
  | 'store_error'
  | 'tenant_mismatch'

/** One write to a service key, with its owner (`null` for an installation-level key). See {@link IAuthHooks.onApiKeyLifecycle}. */
export interface ApiKeyLifecycleEvent {
  /** What was written. */
  type: 'issued' | 'rotated' | 'revoked'
  /** The row id of the key the event is about. */
  keyId: string
  /** The key's label. */
  label: string
  /** The key's scopes. */
  scopes: readonly string[]
  /** The opaque identifier the host passed as `actor`, or `null` when it passed none. */
  actor: string | null
  /** The key this one replaced, for `rotated`; `null` otherwise. */
  rotatedFromId: string | null
  /** The key's expiry as an ISO-8601 UTC instant, or `null` when it does not expire. */
  expiresAt: string | null
  tenantId: string | null
  workspaceId: string | null
}

/** One audited service-key request. See {@link IAuthHooks.onApiKeyRequest}. */
export interface ApiKeyAccessEvent {
  /** Whether the request was admitted. */
  outcome: 'allowed' | 'denied'
  /** Why it was refused; `null` when admitted. */
  reason: ApiKeyDenyReason | null
  /** The row id of the key when the presented key named an existing row (the half that is not secret), else `null`. */
  keyId: string | null
  /** The label of the identified key, or `null` when none was. */
  label: string | null
  tenantId: string | null
  /** HTTP method. */
  method: string
  /** The route PATTERN (`/videos/:id`), never the concrete URL, so path identifiers stay out of the audit log; empty when none matched. */
  route: string
  /** The scopes the route requires ALL of. Empty when the route declares none. */
  requiredScopes: readonly string[]
  /** The scopes the route accepts ANY of. Empty when the route declares no any-of set. */
  anyOfScopes: readonly string[]
  /** Client address as the host's trusted-proxy configuration resolves it. */
  ip: string
}
