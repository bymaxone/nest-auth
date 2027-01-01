/**
 * @fileoverview The error responses each operation this library mounts can answer, as OpenAPI
 * response objects carrying the `error.code` values in `x-bymax-error-codes`.
 *
 * Each response object has a `description` and the extension. With `openapi.errorBodies: 'nested'`
 * (the default) it also has an `application/json` body: the `{ error: { code, message, details } }`
 * envelope that `AuthExceptionFilter` writes, and that Nest's own handler writes unchanged for every
 * exception this library throws, with `code` restricted to the codes listed. With `'none'` it has
 * no `content` key. A status that the consumer's own scan already describes with a
 * body keeps the scanned description; `openapi-error-responses.e2e-spec.ts` asserts that the
 * library's own controllers describe none of the statuses contributed here.
 *
 * Server errors (5xx) are not listed per operation. Every operation can answer them, and a
 * per-operation list would be the same entry fifty-seven times.
 *
 * @layer OpenAPI
 */
import type { AuthErrorCode } from '../errors/auth-error-codes'
import type { RegisteredControllers } from './auth-openapi-fragment'
import type { ErrorSource } from './operation-error-responses'

export {
  ERROR_CODES_EXTENSION,
  envelopeSchema,
  errorResponses,
  isLayer,
  tenantExposureOf
} from './operation-error-responses'
/** The shapes of the error bodies a route declares. */
export type {
  ErrorBodies,
  ErrorLayer,
  ErrorResponses,
  ErrorSource,
  TenantExposure
} from './operation-error-responses'

/**
 * The codes a blocked account answers with, wherever the library checks the account's status. Which
 * of them a deployment can produce depends on `blockedStatuses`.
 */
const BLOCKED: readonly AuthErrorCode[] = [
  'auth.account_banned',
  'auth.account_suspended',
  'auth.pending_approval',
  'auth.account_inactive'
]

/**
 * The codes a blocked user account answers with: {@link BLOCKED} plus the refusal of an account
 * whose deletion is scheduled. Platform admins have no scheduled deletion, so the platform routes
 * keep {@link BLOCKED}.
 */
const USER_BLOCKED: readonly AuthErrorCode[] = [...BLOCKED, 'auth.account_pending_deletion']

/** The codes of a step-up re-authentication (`ReauthenticationService`). */
const REAUTH: readonly AuthErrorCode[] = [
  'auth.reauthentication_required',
  'auth.account_locked',
  'auth.invalid_credentials'
]

/** The codes the MFA record and secret checks answer on the platform plane. */
const MFA_RECORD: readonly AuthErrorCode[] = [
  'auth.token_invalid',
  ...BLOCKED,
  'auth.mfa_state_conflict'
]

/** The same checks on the user plane, where an account pending deletion is refused as well. */
const USER_MFA_RECORD: readonly AuthErrorCode[] = [
  'auth.token_invalid',
  ...USER_BLOCKED,
  'auth.mfa_state_conflict'
]

/** The codes of disabling MFA or regenerating recovery codes, given the plane's record codes. */
const mfaManagement = (record: readonly AuthErrorCode[]): readonly AuthErrorCode[] => [
  ...record,
  'auth.mfa_not_enabled',
  'auth.account_locked',
  'auth.mfa_invalid_code'
]

/** The codes of an MFA challenge, given the plane's record codes. */
const mfaChallenge = (record: readonly AuthErrorCode[]): readonly AuthErrorCode[] => [
  ...record,
  'auth.mfa_temp_token_invalid',
  'auth.account_locked',
  'auth.mfa_not_enabled',
  'auth.mfa_invalid_code'
]

/** The codes of accepting a workspace invitation, whichever route accepts it. */
const WORKSPACE_ACCEPT: readonly AuthErrorCode[] = [
  'auth.invalid_invitation_token',
  'auth.invitation_email_mismatch',
  'auth.email_not_verified',
  'auth.forbidden',
  'auth.workspace_limit_reached'
]

/**
 * The error sources of every operation, keyed like `OPERATIONS` in `auth-openapi-fragment.ts`.
 *
 * Each row lists the layers its route runs, then the codes the handler's own services can throw.
 * `operation-errors.conformance.spec.ts` reads the layers back from the route metadata; the
 * end-to-end run's wire-error teardown fails on a code a route answered that its row does not
 * produce. A code that only some deployments can produce (an option, a hook, `blockedStatuses`) is
 * listed: the document describes what the operation can answer, not what one deployment will.
 *
 * `auth.forbidden` is listed where a host hook (`beforeRegister`, `beforeWorkspaceCreate`) or the
 * `allowCreate` option can refuse. With `oauth.errorRedirectUrl` set, `OAuthController.callback`
 * redirects instead of answering its codes; the row lists what it answers without one.
 */
export const OPERATION_ERRORS: Readonly<
  Record<keyof RegisteredControllers, Readonly<Record<string, readonly ErrorSource[]>>>
> = {
  auth: {
    'AuthController.register': [
      'tenant',
      'tenantHost',
      'origin',
      'encoding',
      'dto',
      'throttle',
      'auth.registration_closed',
      'auth.forbidden',
      'auth.email_already_exists',
      'auth.password_compromised'
    ],
    'AuthController.login': [
      'tenant',
      'tenantHost',
      'origin',
      'encoding',
      'dto',
      'throttle',
      'auth.account_locked',
      'auth.invalid_credentials',
      ...USER_BLOCKED,
      'auth.email_not_verified'
    ],
    'AuthController.logout': ['origin', 'throttle', 'auth.validation'],
    'AuthController.refresh': [
      'tenant',
      'origin',
      'throttle',
      'auth.validation',
      'auth.refresh_token_invalid',
      'auth.token_invalid',
      ...USER_BLOCKED,
      'auth.email_not_verified'
    ],
    'AuthController.me': ['jwt'],
    'AuthController.wsTicket': ['origin', 'throttle', 'jwt', 'accountStatus', 'auth.mfa_required'],
    'AuthController.verifyEmail': [
      'tenant',
      'tenantHost',
      'origin',
      'encoding',
      'dto',
      'throttle',
      'auth.otp_invalid'
    ],
    'AuthController.resendVerification': [
      'tenant',
      'tenantHost',
      'origin',
      'encoding',
      'dto',
      'throttle'
    ]
  },
  passwordReset: {
    'PasswordResetController.forgotPassword': [
      'tenant',
      'tenantHost',
      'origin',
      'encoding',
      'dto',
      'throttle'
    ],
    'PasswordResetController.resetPassword': [
      'tenant',
      'tenantHost',
      'origin',
      'encoding',
      'dto',
      'throttle',
      'auth.password_reset_token_invalid',
      'auth.password_compromised',
      'auth.otp_invalid'
    ],
    'PasswordResetController.changePassword': [
      'origin',
      'encoding',
      'dto',
      'throttle',
      'jwt',
      'accountStatus',
      'auth.invalid_credentials',
      'auth.account_locked',
      'auth.session_not_found',
      'auth.password_compromised'
    ],
    'PasswordResetController.setPassword': [
      'origin',
      'encoding',
      'dto',
      'throttle',
      'jwt',
      'accountStatus',
      'auth.feature_not_configured',
      'auth.password_already_set',
      'auth.reauthentication_required',
      'auth.session_not_found',
      'auth.password_compromised'
    ],
    'PasswordResetController.verifyOtp': [
      'tenant',
      'tenantHost',
      'origin',
      'encoding',
      'dto',
      'throttle',
      'auth.otp_invalid',
      'auth.password_reset_token_invalid'
    ],
    'PasswordResetController.resendOtp': [
      'tenant',
      'tenantHost',
      'origin',
      'encoding',
      'dto',
      'throttle'
    ]
  },
  mfa: {
    'MfaController.setup': [
      'origin',
      'encoding',
      'dto',
      'throttle',
      'jwt',
      'accountStatus',
      'auth.validation',
      ...USER_MFA_RECORD,
      'auth.mfa_already_enabled',
      ...REAUTH,
      'auth.mfa_setup_required'
    ],
    'MfaController.verifyEnable': [
      'origin',
      'encoding',
      'dto',
      'throttle',
      'jwt',
      'accountStatus',
      'auth.validation',
      ...USER_MFA_RECORD,
      'auth.mfa_already_enabled',
      'auth.mfa_setup_required',
      'auth.mfa_invalid_code'
    ],
    'MfaController.challenge': [
      'tenant',
      'origin',
      'encoding',
      'dto',
      'throttle',
      ...mfaChallenge(USER_MFA_RECORD)
    ],
    'MfaController.disable': [
      'origin',
      'encoding',
      'dto',
      'throttle',
      'jwt',
      'accountStatus',
      'auth.validation',
      ...mfaManagement(USER_MFA_RECORD)
    ],
    'MfaController.regenerateRecoveryCodes': [
      'origin',
      'encoding',
      'dto',
      'throttle',
      'jwt',
      'accountStatus',
      'auth.validation',
      ...mfaManagement(USER_MFA_RECORD)
    ]
  },
  sessions: {
    'SessionController.listSessions': ['throttle', 'jwt', 'accountStatus', 'auth.validation'],
    'SessionController.revokeAllSessions': [
      'origin',
      'throttle',
      'jwt',
      'accountStatus',
      'auth.validation',
      'auth.session_not_found'
    ],
    'SessionController.revokeSession': [
      'origin',
      'throttle',
      'jwt',
      'accountStatus',
      'auth.validation',
      'auth.session_not_found'
    ]
  },
  platform: {
    'PlatformAuthController.login': [
      'origin',
      'encoding',
      'dto',
      'throttle',
      'auth.account_locked',
      'auth.invalid_credentials',
      ...BLOCKED
    ],
    'PlatformAuthController.mfaChallenge': [
      'origin',
      'encoding',
      'dto',
      'throttle',
      ...mfaChallenge(MFA_RECORD),
      'auth.platform_auth_required'
    ],
    'PlatformAuthController.me': ['platformJwt'],
    'PlatformAuthController.wsTicket': [
      'origin',
      'throttle',
      'platformJwt',
      'auth.mfa_enrollment_required',
      ...BLOCKED
    ],
    'PlatformAuthController.logout': ['origin', 'throttle', 'auth.validation'],
    'PlatformAuthController.refresh': [
      'origin',
      'throttle',
      'auth.validation',
      'auth.refresh_token_invalid',
      ...BLOCKED,
      'auth.token_invalid'
    ],
    'PlatformAuthController.revokeSessions': [
      'origin',
      'throttle',
      'platformJwt',
      'auth.mfa_enrollment_required'
    ]
  },
  platformMfa: {
    'PlatformMfaController.setup': [
      'origin',
      'encoding',
      'dto',
      'throttle',
      'platformJwt',
      ...MFA_RECORD,
      'auth.mfa_already_enabled',
      ...REAUTH,
      'auth.mfa_setup_required'
    ],
    'PlatformMfaController.verifyEnable': [
      'origin',
      'encoding',
      'dto',
      'throttle',
      'platformJwt',
      ...MFA_RECORD,
      'auth.mfa_already_enabled',
      'auth.mfa_setup_required',
      'auth.mfa_invalid_code'
    ],
    'PlatformMfaController.disable': [
      'origin',
      'encoding',
      'dto',
      'throttle',
      'platformJwt',
      'auth.mfa_enrollment_required',
      'auth.forbidden',
      ...mfaManagement(MFA_RECORD)
    ],
    'PlatformMfaController.regenerateRecoveryCodes': [
      'origin',
      'encoding',
      'dto',
      'throttle',
      'platformJwt',
      'auth.mfa_enrollment_required',
      ...mfaManagement(MFA_RECORD)
    ]
  },
  invitations: {
    'InvitationController.invite': [
      'origin',
      'encoding',
      'dto',
      'throttle',
      'jwt',
      'accountStatus',
      'auth.insufficient_role'
    ],
    'InvitationController.revoke': [
      'origin',
      'encoding',
      'dto',
      'throttle',
      'jwt',
      'accountStatus',
      'auth.insufficient_role',
      'auth.too_many_requests'
    ],
    'InvitationController.accept': [
      'tenant',
      'origin',
      'encoding',
      'dto',
      'throttle',
      'auth.password_compromised',
      'auth.invalid_invitation_token',
      'auth.email_already_exists'
    ]
  },
  accountDeletion: {
    'AccountDeletionController.deleteAccount': [
      'origin',
      'encoding',
      'dto',
      'throttle',
      'jwt',
      'accountStatus',
      'auth.invalid_credentials',
      'auth.account_locked',
      'auth.reauthentication_required',
      'auth.forbidden',
      'auth.last_owner',
      'auth.account_state_conflict',
      'auth.token_invalid',
      'auth.workspace_suspended',
      'auth.workspace_not_found',
      'auth.workspace_pending_deletion',
      'auth.workspace_status_conflict',
      'auth.insufficient_workspace_role'
    ],
    'AccountDeletionController.readStatus': ['throttle', 'jwt', 'accountStatus'],
    'AccountDeletionController.cancelDeletion': [
      'tenant',
      'tenantHost',
      'origin',
      'encoding',
      'dto',
      'throttle',
      'auth.invalid_credentials',
      'auth.account_locked',
      'auth.mfa_required',
      'auth.mfa_invalid_code',
      'auth.mfa_not_enabled',
      'auth.token_invalid',
      'auth.account_state_conflict',
      'auth.mfa_state_conflict',
      ...BLOCKED
    ]
  },
  profile: {
    'ProfileController.update': ['origin', 'encoding', 'dto', 'throttle', 'jwt', 'accountStatus']
  },
  capabilities: {
    'CapabilitiesController.describe': ['throttle']
  },
  tenantProbe: {
    'TenantProbeController.probe': ['throttle', 'auth.tenant_registry_unavailable']
  },
  emailChange: {
    'EmailChangeController.requestChange': [
      'origin',
      'encoding',
      'dto',
      'throttle',
      'jwt',
      'accountStatus',
      'auth.invalid_credentials',
      'auth.account_locked',
      'auth.reauthentication_required',
      'auth.email_already_exists'
    ],
    'EmailChangeController.confirmChange': [
      'tenant',
      'origin',
      'encoding',
      'dto',
      'throttle',
      'auth.email_change_token_invalid',
      ...USER_BLOCKED,
      'auth.email_already_exists'
    ],
    'EmailChangeController.cancelChange': ['origin', 'throttle', 'jwt', 'accountStatus'],
    'EmailChangeController.resendChange': [
      'origin',
      'encoding',
      'throttle',
      'jwt',
      'accountStatus',
      'auth.email_change_not_pending',
      'auth.email_already_exists'
    ],
    'EmailChangePendingController.read': ['throttle', 'jwt', 'accountStatus']
  },
  oauth: {
    'OAuthController.initiate': [
      'tenant',
      'tenantHost',
      'dto',
      'throttle',
      'auth.oauth_failed',
      'auth.oauth_origin_not_allowed',
      'auth.invalid_invitation_token'
    ],
    // No `tenantHost`: the callback's tenant comes from the stored state, not from the request.
    'OAuthController.callback': [
      'tenant',
      'dto',
      'throttle',
      'auth.oauth_failed',
      'auth.registration_closed',
      'auth.oauth_email_mismatch',
      ...USER_BLOCKED,
      ...WORKSPACE_ACCEPT
    ],
    'OAuthController.handoff': ['tenant', 'tenantHost', 'dto', 'throttle', 'auth.oauth_failed'],
    'OAuthController.nonce': [
      'tenant',
      'tenantHost',
      'origin',
      'encoding',
      'dto',
      'throttle',
      'auth.oauth_failed'
    ],
    'OAuthController.token': [
      'tenant',
      'tenantHost',
      'origin',
      'encoding',
      'dto',
      'throttle',
      'auth.oauth_failed',
      'auth.registration_closed',
      'auth.oauth_email_mismatch',
      'auth.email_not_verified',
      ...USER_BLOCKED
    ]
  },
  workspaces: {
    'WorkspaceController.list': ['dto', 'throttle', 'jwt', 'accountStatus'],
    'WorkspaceController.access': ['throttle', 'jwt', 'accountStatus', 'workspace'],
    'WorkspaceController.switchTo': [
      'origin',
      'encoding',
      'throttle',
      'jwt',
      'accountStatus',
      'workspace'
    ],
    'WorkspaceController.members': ['dto', 'throttle', 'jwt', 'accountStatus', 'workspace'],
    'WorkspaceController.create': [
      'origin',
      'encoding',
      'dto',
      'throttle',
      'jwt',
      'accountStatus',
      'auth.forbidden',
      'auth.workspace_limit_reached'
    ],
    'WorkspaceController.rename': [
      'origin',
      'encoding',
      'dto',
      'throttle',
      'jwt',
      'accountStatus',
      'workspace'
    ],
    'WorkspaceController.scheduleDeletion': [
      'origin',
      'encoding',
      'dto',
      'throttle',
      'jwt',
      'accountStatus',
      'workspace',
      'auth.workspace_status_conflict',
      ...REAUTH
    ],
    'WorkspaceController.restore': [
      'origin',
      'encoding',
      'throttle',
      'jwt',
      'accountStatus',
      'workspace',
      'auth.workspace_status_conflict'
    ],
    'WorkspaceController.changeRole': [
      'origin',
      'encoding',
      'dto',
      'throttle',
      'jwt',
      'accountStatus',
      'workspace',
      'auth.last_owner'
    ],
    'WorkspaceController.removeMember': [
      'origin',
      'dto',
      'throttle',
      'jwt',
      'accountStatus',
      'workspace',
      'auth.last_owner'
    ],
    'WorkspaceController.leave': [
      'origin',
      'encoding',
      'throttle',
      'jwt',
      'accountStatus',
      'workspace',
      'auth.last_owner'
    ],
    'WorkspaceController.transferOwnership': [
      'origin',
      'encoding',
      'dto',
      'throttle',
      'jwt',
      'accountStatus',
      'workspace',
      ...REAUTH,
      'auth.last_owner'
    ]
  },
  workspaceInvitations: {
    'WorkspaceInvitationController.invite': [
      'origin',
      'encoding',
      'dto',
      'throttle',
      'jwt',
      'accountStatus',
      'workspace',
      'auth.too_many_requests',
      'auth.already_member'
    ],
    'WorkspaceInvitationController.list': ['dto', 'throttle', 'jwt', 'accountStatus', 'workspace'],
    'WorkspaceInvitationController.resend': [
      'origin',
      'encoding',
      'dto',
      'throttle',
      'jwt',
      'accountStatus',
      'workspace',
      'auth.too_many_requests'
    ],
    'WorkspaceInvitationController.revoke': [
      'origin',
      'encoding',
      'dto',
      'throttle',
      'jwt',
      'accountStatus',
      'workspace',
      'auth.too_many_requests'
    ],
    'WorkspaceInvitationController.preview': [
      'tenant',
      'origin',
      'encoding',
      'dto',
      'throttle',
      'auth.invalid_invitation_token'
    ],
    'WorkspaceInvitationController.accept': [
      'tenant',
      'origin',
      'encoding',
      'dto',
      'throttle',
      'jwt',
      'accountStatus',
      ...WORKSPACE_ACCEPT
    ],
    'WorkspaceInvitationController.acceptSignup': [
      'tenant',
      'origin',
      'encoding',
      'dto',
      'throttle',
      'auth.password_compromised',
      'auth.forbidden',
      'auth.workspace_limit_reached',
      'auth.invalid_invitation_token',
      'auth.email_already_exists'
    ]
  },
  workspaceAudit: {
    'WorkspaceAuditController.list': ['dto', 'throttle', 'jwt', 'accountStatus', 'workspace']
  }
}
