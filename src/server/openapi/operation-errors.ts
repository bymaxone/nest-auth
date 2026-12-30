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
import { STATUS_CODES } from 'node:http'

import type { ResolvedOptions } from '../config/resolved-options'
import { AUTH_ERROR_STATUS } from '../errors/auth-error-codes'
import type { AuthErrorCode } from '../errors/auth-error-codes'
import type { RegisteredControllers } from './auth-openapi-fragment'

/** The OpenAPI extension holding the `error.code` values a response can carry. */
export const ERROR_CODES_EXTENSION = 'x-bymax-error-codes'

/** The response header a refusal that names a wait carries. */
const RETRY_AFTER_HEADER = 'Retry-After'

/**
 * `Retry-After` as the document declares it: optional, because only a refusal that names a wait
 * sets it (the throttle guard always does; `resend` does for its interval and its ceiling), and a
 * status can also carry codes that name none.
 */
const RETRY_AFTER_DECLARATION: Readonly<Record<string, unknown>> = {
  [RETRY_AFTER_HEADER]: {
    description:
      'Whole seconds to wait before retrying. Sent when the refusal names a wait; a refusal at ' +
      'this status that names none omits it.',
    schema: { type: 'integer', minimum: 1 }
  }
}

/** The status the encoding guard answers, which is not the status of the code it carries. */
const UNSUPPORTED_MEDIA_TYPE = 415

/**
 * A source of error codes that a guard or pipe shares across operations, named once here rather
 * than repeated on every row. Each name stands for route metadata the conformance spec reads back:
 * a row that names one the route does not carry, or omits one it does, fails that spec.
 */
export type ErrorLayer =
  /** `TrustedOriginGuard`, on a method that is not safe: `auth.untrusted_origin`. */
  | 'origin'
  /** `RequestEncodingGuard`, on a method with a body whose route checks it: `415 auth.validation`. */
  | 'encoding'
  /** The validation pipe, on a handler that takes a DTO: `400 auth.validation`. */
  | 'dto'
  /** `AuthRateLimitGuard`, on a throttled handler, when `rateLimit.enabled`. */
  | 'throttle'
  /** `JwtAuthGuard`. */
  | 'jwt'
  /** `JwtPlatformGuard`. */
  | 'platformJwt'
  /** `UserStatusGuard`. */
  | 'accountStatus'
  /** `WorkspaceGuard`. */
  | 'workspace'

/** One row of {@link OPERATION_ERRORS}: the shared layers first, then the handler's own codes. */
export type ErrorSource = ErrorLayer | AuthErrorCode

/**
 * The codes each layer contributes at their catalogue status. `encoding` lists none here because
 * its code is answered at `415`, not at the catalogue status; {@link errorResponses} adds it.
 */
const LAYER_CODES: Readonly<Record<ErrorLayer, readonly AuthErrorCode[]>> = {
  origin: ['auth.untrusted_origin'],
  encoding: [],
  dto: ['auth.validation'],
  throttle: ['auth.too_many_requests'],
  jwt: ['auth.token_invalid'],
  // The guard reads the administrator's stored status on every request (`platform.checkStatus`) and
  // refuses an enrolled session that has not cleared its challenge. The enrolment-only refusal is
  // listed on the routes that do not carry `@AllowMfaEnrollment()`, not here.
  platformJwt: [
    'auth.token_invalid',
    'auth.platform_auth_required',
    'auth.mfa_required',
    'auth.account_banned',
    'auth.account_suspended',
    'auth.pending_approval',
    'auth.account_inactive'
  ],
  accountStatus: [
    'auth.token_invalid',
    'auth.email_not_verified',
    'auth.account_pending_deletion',
    'auth.account_banned',
    'auth.account_suspended',
    'auth.pending_approval',
    'auth.account_inactive'
  ],
  workspace: [
    'auth.validation',
    'auth.workspace_not_found',
    'auth.workspace_pending_deletion',
    'auth.workspace_suspended',
    'auth.insufficient_workspace_role'
  ]
}

/** Whether a row entry names a layer rather than a code. */
export function isLayer(source: ErrorSource): source is ErrorLayer {
  return Object.hasOwn(LAYER_CODES, source)
}

/** The body the error responses declare: see `BymaxAuthModuleOptions.openapi.errorBodies`. */
export type ErrorBodies = ResolvedOptions['openapi']['errorBodies']

/** The response objects of one operation, keyed by status. */
export type ErrorResponses = Readonly<Record<string, Readonly<Record<string, unknown>>>>

/**
 * Builds the error responses of one operation.
 *
 * @param sources - The operation's row of {@link OPERATION_ERRORS}.
 * @param rateLimited - Whether the deployment enabled `rateLimit`; `throttle` adds nothing without it.
 * @param bodies - `'nested'` declares the envelope's schema as each response's `content`; `'none'`
 *   declares no `content`.
 * @returns One response per status, each listing its codes sorted.
 */
export function errorResponses(
  sources: readonly ErrorSource[],
  rateLimited: boolean,
  bodies: ErrorBodies
): ErrorResponses {
  const byStatus = new Map<number, Set<AuthErrorCode>>()
  const add = (status: number, code: AuthErrorCode): void => {
    const codes = byStatus.get(status) ?? new Set<AuthErrorCode>()
    byStatus.set(status, codes.add(code))
  }
  for (const source of sources) {
    if (source === 'encoding') add(UNSUPPORTED_MEDIA_TYPE, 'auth.validation')
    else if (source === 'throttle' && !rateLimited) continue
    else
      for (const code of isLayer(source) ? LAYER_CODES[source] : [source])
        add(AUTH_ERROR_STATUS[code], code)
  }
  const responses: Record<string, Readonly<Record<string, unknown>>> = {}
  for (const [status, set] of byStatus) {
    const codes = [...set].sort()
    responses[String(status)] = {
      // Every status in the catalogue has a reason phrase; `operation-errors.spec.ts` asserts it.
      description: `${String(STATUS_CODES[status])}: ${codes.join(', ')}`,
      [ERROR_CODES_EXTENSION]: codes,
      ...(set.has('auth.too_many_requests') && { headers: RETRY_AFTER_DECLARATION }),
      ...(bodies === 'nested' && {
        content: { 'application/json': { schema: envelopeSchema(codes) } }
      })
    }
  }
  return responses
}

/**
 * The schema of the body an error answers with, its `code` restricted to `codes`.
 *
 * @param codes - The codes one status of one operation can carry.
 * @returns An inline schema of the `{ error: { code, message, details } }` envelope.
 */
export function envelopeSchema(codes: readonly AuthErrorCode[]): Readonly<Record<string, unknown>> {
  return {
    type: 'object',
    required: ['error'],
    properties: {
      error: {
        type: 'object',
        required: ['code', 'message', 'details'],
        properties: {
          code: { type: 'string', enum: codes },
          message: { type: 'string' },
          // `null` for most codes; the validation pipe puts the failing fields here.
          details: { nullable: true }
        }
      }
    }
  }
}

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
    'AuthController.verifyEmail': ['origin', 'encoding', 'dto', 'throttle', 'auth.otp_invalid'],
    'AuthController.resendVerification': ['origin', 'encoding', 'dto', 'throttle']
  },
  passwordReset: {
    'PasswordResetController.forgotPassword': ['origin', 'encoding', 'dto', 'throttle'],
    'PasswordResetController.resetPassword': [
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
      'origin',
      'encoding',
      'dto',
      'throttle',
      'auth.otp_invalid',
      'auth.password_reset_token_invalid'
    ],
    'PasswordResetController.resendOtp': ['origin', 'encoding', 'dto', 'throttle']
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
      'auth.email_already_exists'
    ],
    'EmailChangeController.confirmChange': [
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
      'dto',
      'throttle',
      'auth.oauth_failed',
      'auth.oauth_origin_not_allowed',
      'auth.invalid_invitation_token'
    ],
    'OAuthController.callback': [
      'dto',
      'throttle',
      'auth.oauth_failed',
      'auth.registration_closed',
      'auth.oauth_email_mismatch',
      ...USER_BLOCKED,
      ...WORKSPACE_ACCEPT
    ],
    'OAuthController.handoff': ['dto', 'throttle', 'auth.oauth_failed'],
    'OAuthController.nonce': ['origin', 'encoding', 'dto', 'throttle', 'auth.oauth_failed'],
    'OAuthController.token': [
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
      'origin',
      'encoding',
      'dto',
      'throttle',
      'auth.invalid_invitation_token'
    ],
    'WorkspaceInvitationController.accept': [
      'origin',
      'encoding',
      'dto',
      'throttle',
      'jwt',
      'accountStatus',
      ...WORKSPACE_ACCEPT
    ],
    'WorkspaceInvitationController.acceptSignup': [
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
