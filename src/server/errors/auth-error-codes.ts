/**
 * Error codes and message mappings for the @bymax-one/nest-auth module.
 *
 * All codes follow the `auth.<domain>_<action>` naming convention.
 * Codes are string literals (no numeric codes) to remain meaningful in logs
 * and API responses without a code lookup table.
 *
 * @remarks
 * Security principles enforced by these codes:
 * - Credential errors always use `INVALID_CREDENTIALS` to prevent user enumeration.
 * - Token structural errors always use `TOKEN_INVALID` to prevent leaking whether
 *   a token was well-formed vs expired vs revoked.
 * - `TOKEN_EXPIRED` and `TOKEN_REVOKED` are defined but should only appear in
 *   internal logic paths (e.g. access-token blacklist check, refresh-token lookup).
 *   Public-facing guards must use `TOKEN_INVALID` to prevent oracle information leakage.
 * - Anti-enumeration endpoints (verify-email, forgot-password) return 200 regardless
 *   of whether the email exists; a code/token error is returned only when the code
 *   itself is submitted.
 *
 * @layer Error
 */

/**
 * Canonical error codes thrown by `AuthException` throughout the module.
 *
 * Use these constants (not raw string literals) to benefit from type-level
 * autocomplete and to ensure consistency when catching or testing errors.
 */
export const AUTH_ERROR_CODES = {
  // ---------------------------------------------------------------------------
  // Credentials and account state
  // ---------------------------------------------------------------------------

  /** Login with incorrect email or password. Message is generic to prevent enumeration. */
  INVALID_CREDENTIALS: 'auth.invalid_credentials',

  /** Email-level brute-force lockout exceeded `maxAttempts` within `windowSeconds`. */
  ACCOUNT_LOCKED: 'auth.account_locked',

  /** User account status is INACTIVE. */
  ACCOUNT_INACTIVE: 'auth.account_inactive',

  /** User account status is SUSPENDED. */
  ACCOUNT_SUSPENDED: 'auth.account_suspended',

  /** User account status is BANNED. */
  ACCOUNT_BANNED: 'auth.account_banned',

  /** The account has a scheduled deletion and may not act until it is cancelled or carried out. */
  ACCOUNT_PENDING_DELETION: 'auth.account_pending_deletion',

  /** User account is pending manual approval. */
  PENDING_APPROVAL: 'auth.pending_approval',

  // ---------------------------------------------------------------------------
  // Tokens and sessions
  // ---------------------------------------------------------------------------

  /**
   * Access JWT has expired (after `accessExpiresIn`).
   * @remarks Use only in internal token-parsing logic — do NOT expose this code
   * in public-facing guard responses to prevent timing and oracle attacks.
   */
  TOKEN_EXPIRED: 'auth.token_expired',

  /**
   * Access JWT is in the Redis revocation blacklist (post-logout).
   * @remarks Same restriction as TOKEN_EXPIRED — internal use only.
   */
  TOKEN_REVOKED: 'auth.token_revoked',

  /** JWT is malformed, has an invalid signature, or the referenced user does not exist. */
  TOKEN_INVALID: 'auth.token_invalid',

  /**
   * Internal-only: the request carried no credential at all. Never reaches a client —
   * surfaced as {@link AUTH_ERROR_CODES.TOKEN_INVALID}, so a caller cannot tell "you sent
   * nothing" from "you sent something unusable". Kept for logs and for the shared error
   * catalog, which rust-auth holds identical.
   */
  TOKEN_MISSING: 'auth.token_missing',

  /** Refresh token not found in Redis — expired or revoked. */
  REFRESH_TOKEN_INVALID: 'auth.refresh_token_invalid',

  /** Attempted to revoke a session that does not exist or does not belong to the user. */
  SESSION_NOT_FOUND: 'auth.session_not_found',

  // ---------------------------------------------------------------------------
  // Registration and email
  // ---------------------------------------------------------------------------

  /** Attempted to register an email that already exists in the same tenant. */
  EMAIL_ALREADY_EXISTS: 'auth.email_already_exists',

  /** Login attempted when `emailVerification.required` is true and email is unverified. */
  EMAIL_NOT_VERIFIED: 'auth.email_not_verified',

  /**
   * The address-change token is unknown, expired, already used, or no longer bound to the
   * password it was minted against.
   *
   * One code for all four, deliberately: the holder of a bad link learns only that it does
   * not work, which is all they can act on. Telling them *why* would say whether an address
   * change is pending for the account — and a change request that an attacker planted is
   * exactly the thing they would want confirmed.
   */
  EMAIL_CHANGE_TOKEN_INVALID: 'auth.email_change_token_invalid',
  /** `resend` found no address change pending for the account (none, expired, or no longer confirmable). */
  EMAIL_CHANGE_NOT_PENDING: 'auth.email_change_not_pending',

  // ---------------------------------------------------------------------------
  // MFA
  // ---------------------------------------------------------------------------

  /** Endpoint requires MFA verification but the JWT does not have `mfaVerified: true`. */
  MFA_REQUIRED: 'auth.mfa_required',

  /**
   * The platform requires a second factor (`platform.mfa: 'required'`) and this administrator
   * has not enrolled. Only the routes that enrol answer it with access.
   */
  MFA_ENROLLMENT_REQUIRED: 'auth.mfa_enrollment_required',

  /** Submitted TOTP 6-digit code is incorrect. */
  MFA_INVALID_CODE: 'auth.mfa_invalid_code',

  /** MFA setup attempted when MFA is already enabled. */
  MFA_ALREADY_ENABLED: 'auth.mfa_already_enabled',

  /** MFA disable or challenge attempted when MFA is not enabled. */
  MFA_NOT_ENABLED: 'auth.mfa_not_enabled',

  /** TOTP verification attempted before MFA setup was completed. */
  MFA_SETUP_REQUIRED: 'auth.mfa_setup_required',

  /** MFA temporary token (5-minute JWT) is invalid or expired. */
  MFA_TEMP_TOKEN_INVALID: 'auth.mfa_temp_token_invalid',

  /**
   * Another MFA state change for the same account is already in flight.
   *
   * Every MFA transition is a read-modify-write over one repository record that carries
   * `mfaEnabled`, the secret and the recovery codes together, and the write replaces all three
   * wholesale. Interleaved, two of them silently undo each other: a challenge that read the
   * codes before a `regenerate` and spliced after it restores the whole old set the user had
   * just replaced, and a challenge that splices after a `disable` completes puts `mfaEnabled`
   * back with the pre-disable secret. Refusing the second caller is how the library serializes
   * them. Retryable — the losing caller may simply try again.
   */
  MFA_STATE_CONFLICT: 'auth.mfa_state_conflict',

  // ---------------------------------------------------------------------------
  // Password
  // ---------------------------------------------------------------------------

  /**
   * The password appears in a known-breach corpus, or on the offline common-password screen.
   * It may satisfy every length and complexity rule and still be one an attacker tries first,
   * which is why the policy checks live in the request DTO and this does not.
   */
  PASSWORD_COMPROMISED: 'auth.password_compromised',

  /** Password reset token not found in Redis. */
  PASSWORD_RESET_TOKEN_INVALID: 'auth.password_reset_token_invalid',

  // ---------------------------------------------------------------------------
  // OTP (email verification, password reset via OTP)
  // ---------------------------------------------------------------------------

  /**
   * An OTP verification failed. The **only** code an OTP failure ever answers with: a wrong
   * code, a record that is not in Redis, and an exhausted attempt ceiling are deliberately
   * indistinguishable, and take the same time.
   *
   * Telling them apart defeated the anti-enumeration in front of them. `forgot-password`
   * answers the same whether or not the address exists, but only writes an OTP record when it
   * does — so one wrong code afterwards used to say which it had been.
   */
  OTP_INVALID: 'auth.otp_invalid',

  /**
   * Internal-only: the OTP record was not in Redis. Never reaches a client — surfaced as
   * {@link AUTH_ERROR_CODES.OTP_INVALID}, the same treatment {@link
   * AUTH_ERROR_CODES.TOKEN_EXPIRED} gets. Kept for logs and for the shared error catalog,
   * which rust-auth holds identical.
   */
  OTP_EXPIRED: 'auth.otp_expired',

  /**
   * Internal-only: OTP verification hit the five-attempt ceiling. Never reaches a client —
   * surfaced as {@link AUTH_ERROR_CODES.OTP_INVALID}, because only a record that exists can
   * reach a ceiling, which is the same disclosure by a slower route.
   */
  OTP_MAX_ATTEMPTS: 'auth.otp_max_attempts',

  // ---------------------------------------------------------------------------
  // Authorization
  // ---------------------------------------------------------------------------

  /** User's role does not satisfy the hierarchy required by the endpoint. */
  INSUFFICIENT_ROLE: 'auth.insufficient_role',

  /** Generic access-denied fallback when no more specific code applies. */
  FORBIDDEN: 'auth.forbidden',

  /**
   * The request body or query failed DTO validation. Per-field failures serialize into
   * `error.details` as `[{ field, message }]`. Raised by the module's validation pipe so a
   * malformed request answers in the same envelope as every other error rather than in the
   * framework's default shape — the same code and the same details rust-auth emits.
   */
  VALIDATION: 'auth.validation',

  /**
   * The caller reached a request limit, or an invitation write lost to a concurrent one. Only the
   * per-route limit of `@AuthRateLimit`, counted per client address, sets `Retry-After`, to the
   * window length. A refusal raised by an invitation service sets none: the hourly cap per
   * inviter, the resend cooldown and count, the pending cap of a workspace, and a write or revoke
   * that lost to a concurrent change of the same invitation.
   * Distinct from `ACCOUNT_LOCKED`, which is the per-identity brute-force lockout.
   */
  TOO_MANY_REQUESTS: 'auth.too_many_requests',

  /**
   * A state-changing request carrying the session cookie came from an origin the deployment
   * does not trust. Raised by `TrustedOriginGuard` — see `cookies.trustedOrigins`.
   */
  UNTRUSTED_ORIGIN: 'auth.untrusted_origin',

  /**
   * A change to how the account authenticates was attempted without a recent authentication.
   *
   * Raised when enrolling MFA on an account that has no local password to re-prove — one
   * provisioned purely through OAuth. Those accounts have nothing this library can verify
   * inline, so the proof is temporal instead: the caller must have completed a real
   * authentication within the last few minutes. The client should send the user back through
   * sign-in and retry, which is why this is its own code rather than `INVALID_CREDENTIALS`.
   */
  REAUTHENTICATION_REQUIRED: 'auth.reauthentication_required',

  /**
   * `POST password/set` was called for an account that already stores a password. The route only
   * creates a first password; the caller changes an existing one through `password/change`. It is
   * also the answer to the loser of two concurrent first-password writes, and nothing was written.
   */
  PASSWORD_ALREADY_SET: 'auth.password_already_set',

  // ---------------------------------------------------------------------------
  // Invitations
  // ---------------------------------------------------------------------------

  /** Invitation token not found in Redis — invalid or expired. */
  INVALID_INVITATION_TOKEN: 'auth.invalid_invitation_token',

  // ---------------------------------------------------------------------------
  // OAuth
  // ---------------------------------------------------------------------------

  /** Generic OAuth failure — provider rejected the request or returned an error. */
  OAUTH_FAILED: 'auth.oauth_failed',

  /** An OAuth sign-in was started from a host the central callback does not allow. */
  OAUTH_ORIGIN_NOT_ALLOWED: 'auth.oauth_origin_not_allowed',

  /** OAuth provider returned an email that does not match the expected address. */
  OAUTH_EMAIL_MISMATCH: 'auth.oauth_email_mismatch',

  // ---------------------------------------------------------------------------
  // Platform admin
  // ---------------------------------------------------------------------------

  /** Platform-admin endpoint accessed with a dashboard JWT instead of a platform JWT. */
  PLATFORM_AUTH_REQUIRED: 'auth.platform_auth_required',

  // ---------------------------------------------------------------------------
  // Service API keys
  // ---------------------------------------------------------------------------

  /**
   * The presented service key is not accepted.
   *
   * One code for every way a credential can fail — absent, malformed, unknown, wrong secret,
   * revoked, expired — so the answer tells a caller nothing about which of them it was. The
   * reason is recorded in the audit hook, where only the operator reads it.
   */
  API_KEY_INVALID: 'auth.api_key_invalid',

  /**
   * The service key is valid but does not hold every scope the route declares.
   *
   * Safe to name because the caller has already proved the key. The body does not list the
   * scopes, so it is no map of what other routes require.
   */
  API_KEY_SCOPE_INSUFFICIENT: 'auth.api_key_scope_insufficient',

  /** A key operation named an id that does not exist. Raised by revoke and rotate only. */
  API_KEY_NOT_FOUND: 'auth.api_key_not_found',

  /**
   * An administrative write was refused because the host registered no `onAdminAction` hook, so nothing
   * would record it. The library fails closed: an action it cannot audit does not run.
   */
  AUDIT_UNAVAILABLE: 'auth.audit_unavailable',

  /**
   * An administrative write was refused because the `requested` audit event could not be recorded: the
   * hook threw or did not answer in time. The action did not run.
   */
  AUDIT_FAILED: 'auth.audit_failed',

  /**
   * Issuing the key would take a tenant past `apiKeys.maxActivePerTenant`. Raised by issue only:
   * rotating a key replaces one and is never refused by the cap.
   */
  API_KEY_LIMIT_REACHED: 'auth.api_key_limit_reached',

  // ---------------------------------------------------------------------------
  // Workspaces
  // ---------------------------------------------------------------------------

  /** The request named no target workspace. */
  WORKSPACE_REQUIRED: 'auth.workspace_required',

  /** The workspace does not exist, is not active, or the caller is not an active member. The three cases are indistinguishable on purpose, so the answer reveals nothing about which workspaces exist. */
  WORKSPACE_NOT_FOUND: 'auth.workspace_not_found',

  /** The caller is a member, but the role is below what the route requires. */
  INSUFFICIENT_WORKSPACE_ROLE: 'auth.insufficient_workspace_role',

  /** The change would leave the workspace with no active owner. */
  LAST_OWNER: 'auth.last_owner',

  /** An invitation or add named someone who already belongs to the workspace. */
  ALREADY_MEMBER: 'auth.already_member',

  /** The signed-in account does not match the invited address. */
  INVITATION_EMAIL_MISMATCH: 'auth.invitation_email_mismatch',

  /** The registration mode refused a sign-up that carried no valid invitation. */
  REGISTRATION_CLOSED: 'auth.registration_closed',

  /**
   * The account already owns the most workspaces `workspaces.maxWorkspacesPerUser` allows,
   * counting any that are pending deletion until they are finalized or restored.
   */
  WORKSPACE_LIMIT_REACHED: 'auth.workspace_limit_reached',

  /**
   * Answered to every active member of a workspace scheduled for deletion, with the instant it
   * becomes final in `error.details.deletionScheduledFor`. Anyone who is not an active member gets
   * `auth.workspace_not_found`.
   */
  WORKSPACE_PENDING_DELETION: 'auth.workspace_pending_deletion',

  /**
   * Answered to every active member of a workspace the host suspended. Anyone who is not an active
   * member gets `auth.workspace_not_found`.
   */
  WORKSPACE_SUSPENDED: 'auth.workspace_suspended',

  /**
   * A workspace is not in the status an action starts from: an operator suspending or
   * reactivating one that is pending deletion or deleted, or a change that lost a race with
   * another (an owner scheduling or restoring while an operator suspends the workspace). An owner
   * who reads the workspace as suspended before the write gets `403 auth.workspace_suspended` from
   * the guard instead; the 409 is the lost race. Nothing was written.
   */
  WORKSPACE_STATUS_CONFLICT: 'auth.workspace_status_conflict',

  /**
   * An unexpected internal failure. The cause is logged and never serialized.
   *
   * Raised only by {@link AuthExceptionFilter}, which a host registers to give unhandled
   * failures the same `{ error: { code, message, details } }` envelope everything else
   * answers with. Without the filter the framework's own 500 shape stands, which is the
   * behaviour this library had before it existed.
   */
  INTERNAL: 'auth.internal',

  /**
   * A store this request depends on, Redis, did not answer in time or could not be reached, so
   * the request was refused and nothing was admitted. Retrying later may succeed; nothing here
   * knows when, so the answer carries no `Retry-After`.
   *
   * Raised by the library's Redis wrapper, not only by {@link AuthExceptionFilter}: it is a typed
   * exception, so any host filter that renders an `HttpException` answers it as a 503. The ioredis
   * error rides on the exception as `cause` and is never serialized.
   */
  SERVICE_UNAVAILABLE: 'auth.service_unavailable',
  FEATURE_NOT_CONFIGURED: 'auth.feature_not_configured',

  /**
   * An administrative call named an account that does not exist in that tenant. An id of another
   * tenant answers the same, so the code reveals nothing about accounts outside the caller's scope.
   */
  USER_NOT_FOUND: 'auth.user_not_found',

  /**
   * An administrative write would leave the tenant without an active holder of its protected role.
   * The repository decides it inside the write, so two concurrent writes cannot both succeed.
   */
  LAST_ADMIN: 'auth.last_admin',
  /**
   * An administrative status write found the account in a status the host owns, such as a ban or a
   * pending approval, which a suspension or a reactivation does not overwrite.
   */
  ACCOUNT_STATE_CONFLICT: 'auth.account_state_conflict',
  /**
   * The tenant is not registered, or an operator method named an id the registry does not hold. A
   * gate over the registry refuses an unregistered tenant with this code.
   */
  TENANT_NOT_FOUND: 'auth.tenant_not_found',
  /**
   * The tenant is registered but `suspended` or `pending_deletion`; `details.status` says which. A gate
   * must refuse without rotating or revoking any credential, so a resumed tenant's sessions work again.
   */
  TENANT_SUSPENDED: 'auth.tenant_suspended',
  /** A tenant write collided on `id`, `hostLabel` or a domain; `details.field` names it. */
  TENANT_CONFLICT: 'auth.tenant_conflict',
  /** The tenant registry could not be read or written, so the request was refused. A client may retry later. */
  TENANT_REGISTRY_UNAVAILABLE: 'auth.tenant_registry_unavailable'
} as const

/**
 * String literal union of all valid `AuthException` error codes.
 *
 * Use this type to enforce that only recognized codes are passed to
 * `AuthException` and related APIs.
 */
export type AuthErrorCode = (typeof AUTH_ERROR_CODES)[keyof typeof AUTH_ERROR_CODES]

/**
 * HTTP status answered for each error code.
 *
 * The status is a property of the CODE, not of the call site: `AuthException` derives it from
 * this table and takes no status argument. That is deliberate, and it is the fix for a real
 * defect — the constructor used to default to `401`, so omitting the argument was neither a
 * type error nor a lint error but a plausible-looking wrong answer. Thirteen codes drifted
 * that way, and five answered *different* statuses at different throw sites (`auth.account_locked`
 * was `429` on login and `401` on the MFA and password-reset lockouts, so a client backing off
 * on `429` did not back off on the others).
 *
 * Pinned by `conformance/wire-contract.json` (`errorCatalog.statuses`) and asserted against it
 * by `conformance.spec.ts`, because rust-auth answers the same codes for the same deployment:
 * a client switching on `error.code` and `response.status` must see one contract whichever
 * implementation is behind it. Changing a value here is a breaking change to that contract —
 * make it in both repos in the same change.
 *
 * @remarks
 * These are WIRE statuses. An internal-only code carries the status of the public code it
 * collapses onto rather than one of its own — `auth.otp_max_attempts` is 401 because it reaches
 * a caller as `auth.otp_invalid`, and a 429 would hand back through the status line exactly what
 * the collapse removes from the body: only a record that exists can reach an attempt ceiling, so
 * a 429 says the address was registered.
 */
export const AUTH_ERROR_STATUS: Readonly<Record<AuthErrorCode, number>> = {
  'auth.invalid_credentials': 401,
  'auth.account_locked': 429,
  'auth.account_inactive': 403,
  'auth.account_suspended': 403,
  'auth.account_banned': 403,
  'auth.account_pending_deletion': 403,
  'auth.pending_approval': 403,
  'auth.token_expired': 401,
  'auth.token_revoked': 401,
  'auth.token_invalid': 401,
  'auth.token_missing': 401,
  'auth.refresh_token_invalid': 401,
  'auth.session_not_found': 404,
  'auth.email_already_exists': 409,
  'auth.email_not_verified': 403,
  'auth.email_change_token_invalid': 400,
  'auth.email_change_not_pending': 404,
  'auth.mfa_required': 403,
  'auth.mfa_enrollment_required': 403,
  'auth.mfa_invalid_code': 401,
  'auth.mfa_already_enabled': 409,
  'auth.mfa_not_enabled': 400,
  'auth.mfa_setup_required': 400,
  'auth.mfa_temp_token_invalid': 401,
  'auth.mfa_state_conflict': 409,
  'auth.password_compromised': 400,
  'auth.password_reset_token_invalid': 400,
  'auth.otp_invalid': 401,
  'auth.otp_expired': 401,
  'auth.otp_max_attempts': 401,
  'auth.insufficient_role': 403,
  'auth.forbidden': 403,
  'auth.validation': 400,
  'auth.too_many_requests': 429,
  'auth.untrusted_origin': 403,
  'auth.reauthentication_required': 403,
  'auth.password_already_set': 409,
  'auth.invalid_invitation_token': 400,
  'auth.oauth_failed': 401,
  'auth.oauth_origin_not_allowed': 400,
  'auth.oauth_email_mismatch': 409,
  'auth.platform_auth_required': 401,
  'auth.api_key_invalid': 401,
  'auth.api_key_scope_insufficient': 403,
  'auth.api_key_not_found': 404,
  'auth.audit_unavailable': 503,
  'auth.audit_failed': 503,
  'auth.api_key_limit_reached': 409,
  'auth.workspace_required': 400,
  'auth.workspace_not_found': 404,
  'auth.insufficient_workspace_role': 403,
  'auth.last_owner': 409,
  'auth.already_member': 409,
  'auth.invitation_email_mismatch': 403,
  'auth.registration_closed': 403,
  'auth.workspace_limit_reached': 403,
  'auth.workspace_pending_deletion': 409,
  'auth.workspace_suspended': 403,
  'auth.workspace_status_conflict': 409,
  'auth.internal': 500,
  'auth.service_unavailable': 503,
  'auth.feature_not_configured': 501,
  'auth.user_not_found': 404,
  'auth.last_admin': 409,
  'auth.account_state_conflict': 409,
  'auth.tenant_not_found': 404,
  'auth.tenant_suspended': 403,
  'auth.tenant_conflict': 409,
  'auth.tenant_registry_unavailable': 503
}

/**
 * Human-readable message for each error code.
 *
 * Looked up automatically by `AuthException` to populate the `message` field
 * in error responses. Messages are in English; they are end-user facing defaults.
 *
 * This object is `Readonly` — do NOT mutate it directly to support other
 * locales. Instead, translate on the `code` in a NestJS exception filter.
 */
export const AUTH_ERROR_MESSAGES: Readonly<Record<AuthErrorCode, string>> = {
  'auth.invalid_credentials': 'Invalid email or password',
  'auth.account_locked': 'Account temporarily locked. Please try again in a few minutes.',
  'auth.account_inactive': 'Account inactive',
  'auth.account_suspended': 'Account suspended',
  'auth.account_banned': 'Account banned',
  'auth.account_pending_deletion': 'Account scheduled for deletion',
  'auth.pending_approval': 'Account pending approval',
  'auth.token_expired': 'Token expired',
  'auth.token_revoked': 'Token revoked',
  'auth.token_invalid': 'Invalid token',
  'auth.refresh_token_invalid': 'Invalid or expired refresh token',
  'auth.session_not_found': 'Session not found',
  'auth.email_already_exists': 'Email already registered',
  'auth.email_not_verified': 'Email not verified',
  'auth.email_change_token_invalid': 'Invalid or expired email change link',
  'auth.email_change_not_pending': 'No email change is pending',
  'auth.mfa_required': 'Two-factor authentication required',
  'auth.mfa_enrollment_required': 'Two-factor authentication must be set up before this action',
  'auth.mfa_invalid_code': 'Invalid MFA code',
  'auth.mfa_already_enabled': 'MFA is already enabled',
  'auth.mfa_not_enabled': 'MFA is not enabled',
  'auth.mfa_setup_required': 'MFA setup required',
  'auth.mfa_temp_token_invalid': 'Invalid or expired temporary MFA token',
  'auth.mfa_state_conflict': 'Another MFA change is in progress. Please try again.',
  'auth.password_compromised':
    'This password has appeared in a data breach. Please choose a different one.',
  'auth.password_reset_token_invalid': 'Invalid password reset token',
  'auth.otp_invalid': 'Invalid OTP code',
  'auth.otp_expired': 'Expired OTP code',
  'auth.otp_max_attempts': 'Maximum number of attempts exceeded',
  'auth.insufficient_role': 'Insufficient permission',
  'auth.forbidden': 'Access denied',
  'auth.validation': 'Validation failed',
  'auth.too_many_requests': 'Too many requests. Please try again shortly.',
  'auth.untrusted_origin': 'Request origin not allowed',
  'auth.reauthentication_required': 'Please sign in again to change your security settings.',
  'auth.password_already_set': 'This account already has a password. Change it instead.',
  'auth.invalid_invitation_token': 'Invalid or expired invitation token',
  'auth.oauth_failed': 'OAuth authentication failed',
  'auth.oauth_origin_not_allowed': 'The origin host is not allowed to start an OAuth sign-in',
  'auth.oauth_email_mismatch': 'OAuth email does not match',
  'auth.token_missing': 'Token missing',
  'auth.platform_auth_required': 'Platform authentication required',
  'auth.api_key_invalid': 'Invalid API key',
  'auth.api_key_scope_insufficient': 'API key lacks the required scope',
  'auth.api_key_not_found': 'API key not found',
  'auth.audit_unavailable': 'Administrative actions are unavailable: no audit hook is configured',
  'auth.audit_failed':
    'The administrative action was not performed because it could not be audited',
  'auth.api_key_limit_reached': 'API key limit reached for this tenant',
  'auth.workspace_required': 'A workspace is required',
  'auth.workspace_not_found': 'Workspace not found',
  'auth.insufficient_workspace_role': 'Insufficient workspace role',
  'auth.last_owner': 'A workspace needs at least one owner',
  'auth.already_member': 'Already a member of this workspace',
  'auth.invitation_email_mismatch': 'This invitation was sent to a different email address',
  'auth.registration_closed': 'Registration is closed',
  'auth.workspace_limit_reached':
    'Workspace limit reached. Workspaces pending deletion count toward the limit.',
  'auth.workspace_pending_deletion': 'Workspace is scheduled for deletion',
  'auth.workspace_suspended': 'Workspace is suspended',
  'auth.workspace_status_conflict': 'The workspace is not in the status this action starts from',
  'auth.internal': 'Internal server error',
  'auth.service_unavailable': 'Service temporarily unavailable',
  'auth.feature_not_configured': 'This feature is not configured on this server',
  'auth.user_not_found': 'User not found',
  'auth.last_admin': 'The last administrator of the tenant cannot be changed this way',
  'auth.account_state_conflict': 'The account is in a state that does not allow this action',
  'auth.tenant_not_found': 'Tenant not found',
  'auth.tenant_suspended': 'Tenant is not active',
  'auth.tenant_conflict': 'The tenant conflicts with an existing one',
  'auth.tenant_registry_unavailable': 'Tenant registry temporarily unavailable'
}
