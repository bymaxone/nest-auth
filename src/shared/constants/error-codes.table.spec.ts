/**
 * @fileoverview Pins every code of the shared `AUTH_ERROR_CODES`, as one object.
 *
 * The client switches on these strings; the server table is pinned beside its own copy, and this one is pinned on its own. The table is declared `as const`, and Stryker's instrumenter skips every expression under an
 * `as` cast, so the mutation gate generates no mutants for its values; this spec is what holds them.
 * It states the whole value, so a changed, dropped or added entry appears as a diff here and goes
 * through review.
 *
 * @layer Test
 */

import { AUTH_ERROR_CODES } from './error-codes'

/** The reviewed value. Edit it and `AUTH_ERROR_CODES` together, in one change. */
const EXPECTED_ERROR_CODES = {
  INVALID_CREDENTIALS: 'auth.invalid_credentials',
  ACCOUNT_LOCKED: 'auth.account_locked',
  ACCOUNT_INACTIVE: 'auth.account_inactive',
  ACCOUNT_SUSPENDED: 'auth.account_suspended',
  ACCOUNT_BANNED: 'auth.account_banned',
  ACCOUNT_PENDING_DELETION: 'auth.account_pending_deletion',
  PENDING_APPROVAL: 'auth.pending_approval',
  TOKEN_EXPIRED: 'auth.token_expired',
  TOKEN_REVOKED: 'auth.token_revoked',
  TOKEN_INVALID: 'auth.token_invalid',
  TOKEN_MISSING: 'auth.token_missing',
  REFRESH_TOKEN_INVALID: 'auth.refresh_token_invalid',
  SESSION_NOT_FOUND: 'auth.session_not_found',
  EMAIL_ALREADY_EXISTS: 'auth.email_already_exists',
  EMAIL_NOT_VERIFIED: 'auth.email_not_verified',
  EMAIL_CHANGE_TOKEN_INVALID: 'auth.email_change_token_invalid',
  EMAIL_CHANGE_NOT_PENDING: 'auth.email_change_not_pending',
  MFA_REQUIRED: 'auth.mfa_required',
  MFA_ENROLLMENT_REQUIRED: 'auth.mfa_enrollment_required',
  MFA_INVALID_CODE: 'auth.mfa_invalid_code',
  MFA_ALREADY_ENABLED: 'auth.mfa_already_enabled',
  MFA_NOT_ENABLED: 'auth.mfa_not_enabled',
  MFA_SETUP_REQUIRED: 'auth.mfa_setup_required',
  MFA_TEMP_TOKEN_INVALID: 'auth.mfa_temp_token_invalid',
  MFA_STATE_CONFLICT: 'auth.mfa_state_conflict',
  PASSWORD_COMPROMISED: 'auth.password_compromised',
  PASSWORD_RESET_TOKEN_INVALID: 'auth.password_reset_token_invalid',
  OTP_INVALID: 'auth.otp_invalid',
  OTP_EXPIRED: 'auth.otp_expired',
  OTP_MAX_ATTEMPTS: 'auth.otp_max_attempts',
  INSUFFICIENT_ROLE: 'auth.insufficient_role',
  FORBIDDEN: 'auth.forbidden',
  VALIDATION: 'auth.validation',
  TOO_MANY_REQUESTS: 'auth.too_many_requests',
  UNTRUSTED_ORIGIN: 'auth.untrusted_origin',
  REAUTHENTICATION_REQUIRED: 'auth.reauthentication_required',
  PASSWORD_ALREADY_SET: 'auth.password_already_set',
  INVALID_INVITATION_TOKEN: 'auth.invalid_invitation_token',
  OAUTH_FAILED: 'auth.oauth_failed',
  OAUTH_ORIGIN_NOT_ALLOWED: 'auth.oauth_origin_not_allowed',
  OAUTH_EMAIL_MISMATCH: 'auth.oauth_email_mismatch',
  PLATFORM_AUTH_REQUIRED: 'auth.platform_auth_required',
  API_KEY_INVALID: 'auth.api_key_invalid',
  API_KEY_SCOPE_INSUFFICIENT: 'auth.api_key_scope_insufficient',
  API_KEY_NOT_FOUND: 'auth.api_key_not_found',
  AUDIT_UNAVAILABLE: 'auth.audit_unavailable',
  AUDIT_FAILED: 'auth.audit_failed',
  API_KEY_LIMIT_REACHED: 'auth.api_key_limit_reached',
  WORKSPACE_REQUIRED: 'auth.workspace_required',
  WORKSPACE_NOT_FOUND: 'auth.workspace_not_found',
  INSUFFICIENT_WORKSPACE_ROLE: 'auth.insufficient_workspace_role',
  LAST_OWNER: 'auth.last_owner',
  ALREADY_MEMBER: 'auth.already_member',
  INVITATION_EMAIL_MISMATCH: 'auth.invitation_email_mismatch',
  REGISTRATION_CLOSED: 'auth.registration_closed',
  WORKSPACE_LIMIT_REACHED: 'auth.workspace_limit_reached',
  WORKSPACE_PENDING_DELETION: 'auth.workspace_pending_deletion',
  WORKSPACE_STATUS_CONFLICT: 'auth.workspace_status_conflict',
  WORKSPACE_SUSPENDED: 'auth.workspace_suspended',
  INTERNAL: 'auth.internal',
  SERVICE_UNAVAILABLE: 'auth.service_unavailable',
  FEATURE_NOT_CONFIGURED: 'auth.feature_not_configured',
  USER_NOT_FOUND: 'auth.user_not_found',
  LAST_ADMIN: 'auth.last_admin',
  ACCOUNT_STATE_CONFLICT: 'auth.account_state_conflict',
  TENANT_NOT_FOUND: 'auth.tenant_not_found',
  TENANT_SUSPENDED: 'auth.tenant_suspended',
  TENANT_CONFLICT: 'auth.tenant_conflict',
  TENANT_REGISTRY_UNAVAILABLE: 'auth.tenant_registry_unavailable'
}

describe('error-codes.table', () => {
  it('keeps every value of AUTH_ERROR_CODES', () => {
    expect(AUTH_ERROR_CODES).toStrictEqual(EXPECTED_ERROR_CODES)
  })
})
