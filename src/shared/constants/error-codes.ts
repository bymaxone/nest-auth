/**
 * Stable machine-readable error codes returned by the
 * @bymax-one/nest-auth server, mirrored here for the shared subpath.
 *
 * Re-declared (not re-exported from `../../server`) so that this entry
 * point stays free of any server-side runtime imports — the shared
 * subpath must remain importable in browser and edge runtimes.
 *
 * @remarks
 * These literals MUST stay byte-for-byte identical to
 * `AUTH_ERROR_CODES` in `src/server/errors/auth-error-codes.ts`. Any
 * change there must be reflected here, or the client will branch on the
 * wrong code at runtime.
 */
export const AUTH_ERROR_CODES = {
  // Credentials and account state
  INVALID_CREDENTIALS: 'auth.invalid_credentials',
  ACCOUNT_LOCKED: 'auth.account_locked',
  ACCOUNT_INACTIVE: 'auth.account_inactive',
  ACCOUNT_SUSPENDED: 'auth.account_suspended',
  ACCOUNT_BANNED: 'auth.account_banned',
  ACCOUNT_PENDING_DELETION: 'auth.account_pending_deletion',
  PENDING_APPROVAL: 'auth.pending_approval',

  // Tokens and sessions
  /** Internal-only: expiry. Never on the wire — collapsed onto TOKEN_INVALID, to deny an oracle
   *  separating a token that WAS valid from one that never was. */
  TOKEN_EXPIRED: 'auth.token_expired',
  /** Internal-only: logout or epoch bump. Never on the wire — see TOKEN_EXPIRED. */
  TOKEN_REVOKED: 'auth.token_revoked',
  /** What a client receives for EVERY unusable credential: expired, revoked, malformed, absent. */
  TOKEN_INVALID: 'auth.token_invalid',
  /** Internal-only: the request carried no credential. Never on the wire — see TOKEN_INVALID. */
  TOKEN_MISSING: 'auth.token_missing',

  REFRESH_TOKEN_INVALID: 'auth.refresh_token_invalid',
  SESSION_NOT_FOUND: 'auth.session_not_found',

  // Registration and email
  EMAIL_ALREADY_EXISTS: 'auth.email_already_exists',
  EMAIL_NOT_VERIFIED: 'auth.email_not_verified',
  EMAIL_CHANGE_TOKEN_INVALID: 'auth.email_change_token_invalid',
  EMAIL_CHANGE_NOT_PENDING: 'auth.email_change_not_pending',

  // MFA
  MFA_REQUIRED: 'auth.mfa_required',
  MFA_ENROLLMENT_REQUIRED: 'auth.mfa_enrollment_required',
  MFA_INVALID_CODE: 'auth.mfa_invalid_code',
  MFA_ALREADY_ENABLED: 'auth.mfa_already_enabled',
  MFA_NOT_ENABLED: 'auth.mfa_not_enabled',
  MFA_SETUP_REQUIRED: 'auth.mfa_setup_required',
  MFA_TEMP_TOKEN_INVALID: 'auth.mfa_temp_token_invalid',
  MFA_STATE_CONFLICT: 'auth.mfa_state_conflict',

  // Password

  /** The password appears in a known-breach corpus. */
  PASSWORD_COMPROMISED: 'auth.password_compromised',
  PASSWORD_RESET_TOKEN_INVALID: 'auth.password_reset_token_invalid',

  // OTP (email verification, password reset via OTP)

  /**
   * The only code an OTP failure reaches a client with. A wrong code, a record that is not in
   * Redis, and an exhausted attempt ceiling are deliberately indistinguishable: `forgot-password`
   * answers the same whether or not the address exists, but only writes an OTP record when it
   * does, so telling them apart made that uniform answer definitive after one extra request.
   */
  OTP_INVALID: 'auth.otp_invalid',

  /** Internal-only: the OTP record was absent. Never on the wire — see {@link OTP_INVALID}. */
  OTP_EXPIRED: 'auth.otp_expired',

  /** Internal-only: the attempt ceiling was hit. Never on the wire — see {@link OTP_INVALID}. */
  OTP_MAX_ATTEMPTS: 'auth.otp_max_attempts',

  // Authorization
  INSUFFICIENT_ROLE: 'auth.insufficient_role',
  FORBIDDEN: 'auth.forbidden',

  /**
   * The request body or query failed DTO validation. Per-field failures serialize into
   * `error.details` as `[{ field, message }]`.
   */
  VALIDATION: 'auth.validation',

  /**
   * The caller reached a request limit, or an invitation write lost to a concurrent one. Only the
   * per-route limit, counted per client address, carries `Retry-After`.
   */
  TOO_MANY_REQUESTS: 'auth.too_many_requests',

  /**
   * A state-changing request carrying the session cookie came from an origin the deployment
   * does not trust.
   */
  UNTRUSTED_ORIGIN: 'auth.untrusted_origin',

  /**
   * A change to how the account authenticates was attempted without a recent authentication.
   * The client should send the user back through sign-in and retry.
   */
  REAUTHENTICATION_REQUIRED: 'auth.reauthentication_required',
  /**
   * The account already has a password, so a first one cannot be set; change it instead. Also
   * the answer to the loser of two concurrent first-password writes.
   */
  PASSWORD_ALREADY_SET: 'auth.password_already_set',

  // Invitations
  INVALID_INVITATION_TOKEN: 'auth.invalid_invitation_token',

  // OAuth
  OAUTH_FAILED: 'auth.oauth_failed',
  OAUTH_ORIGIN_NOT_ALLOWED: 'auth.oauth_origin_not_allowed',
  OAUTH_EMAIL_MISMATCH: 'auth.oauth_email_mismatch',

  // Platform admin
  PLATFORM_AUTH_REQUIRED: 'auth.platform_auth_required',

  // Service API keys (machine callers)
  API_KEY_INVALID: 'auth.api_key_invalid',
  API_KEY_SCOPE_INSUFFICIENT: 'auth.api_key_scope_insufficient',
  API_KEY_NOT_FOUND: 'auth.api_key_not_found',
  AUDIT_UNAVAILABLE: 'auth.audit_unavailable',
  AUDIT_FAILED: 'auth.audit_failed',
  API_KEY_LIMIT_REACHED: 'auth.api_key_limit_reached',

  // Workspaces
  WORKSPACE_REQUIRED: 'auth.workspace_required',
  WORKSPACE_NOT_FOUND: 'auth.workspace_not_found',
  INSUFFICIENT_WORKSPACE_ROLE: 'auth.insufficient_workspace_role',
  LAST_OWNER: 'auth.last_owner',
  ALREADY_MEMBER: 'auth.already_member',
  INVITATION_EMAIL_MISMATCH: 'auth.invitation_email_mismatch',
  REGISTRATION_CLOSED: 'auth.registration_closed',
  WORKSPACE_LIMIT_REACHED: 'auth.workspace_limit_reached',
  WORKSPACE_PENDING_DELETION: 'auth.workspace_pending_deletion',
  WORKSPACE_SUSPENDED: 'auth.workspace_suspended',
  WORKSPACE_STATUS_CONFLICT: 'auth.workspace_status_conflict',

  /**
   * An unexpected internal failure. Raised only by the server's optional `AuthExceptionFilter`,
   * which gives unhandled failures the same envelope everything else answers with.
   */
  INTERNAL: 'auth.internal',

  /**
   * A store the request depends on, Redis, did not answer in time or could not be reached, so
   * the request was refused and nothing was admitted. A client may retry later.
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
 * String literal union of every `AUTH_ERROR_CODES` value.
 *
 * Use this type to constrain client-side error-code matchers (switch
 * statements, lookup tables) so that an unrecognized code is caught at
 * compile time.
 */
export type AuthErrorCode = (typeof AUTH_ERROR_CODES)[keyof typeof AUTH_ERROR_CODES]

/**
 * HTTP status each error code answers with, mirrored from the server declaration.
 *
 * Duplicated rather than imported for the same reason {@link AUTH_ERROR_CODES} is: this subpath
 * must compile in a browser, and the server entry carries the NestJS peer dependencies. The
 * drift-guard spec beside this file is the only place the two declarations meet.
 *
 * It lives here because the three uses the README invites — a typed client, an API document, a
 * test asserting against the mapping — are exactly the ones that must not pull the server entry.
 * It shipped only from there, next to a paragraph correctly saying `AUTH_ERROR_CODES` comes from
 * `/shared`, so the adjacency invited the assumption that this did too.
 *
 * These are WIRE statuses: an internal-only code carries the status of the public code it
 * collapses onto, not one of its own.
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
