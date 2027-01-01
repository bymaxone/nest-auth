/**
 * Compares the error codes an end-to-end run put on the wire with the codes
 * `conformance/openapi-operation-errors.json` declares for each operation.
 *
 * Layer: e2e support, called by `test/jest.wire-errors.teardown.ts` once every suite has finished.
 *
 * Two failures, in both directions:
 * - a code an operation answered that its entry does not declare: the document under-describes
 *   the operation, and a generated client has no branch for that answer;
 * - a code an operation declares that no suite produced, when every suite ran: either the entry is
 *   stale or no test reaches the path, and each such pair needs a reason in {@link NOT_EXERCISED}.
 */

/** `METHOD /path` to status to the codes declared there, as the artifact writes it. */
export type DeclaredErrors = Readonly<Record<string, Readonly<Record<string, readonly string[]>>>>

/** One recorded answer: the route Express matched and the code it carried. */
export interface ObservedError {
  readonly method: string
  readonly route: string
  readonly status: number
  readonly code: string
  readonly suite: string
}

/**
 * The prefixes the suites mount the library under. Every suite mounts it at the root except
 * `session-current.e2e-spec.ts`, which sets the global prefix `auth`.
 */
const MOUNT_PREFIXES = ['', '/auth'] as const

/**
 * Suites whose answers are not the library's own, with the reason. Their answers are not compared.
 */
export const FOREIGN_SUITES: Readonly<Record<string, string>> = {
  'exception-filter.e2e-spec.ts':
    'plants host exceptions in the repositories, so its codes are whatever the host threw'
}

/**
 * Whether a recorded code is outside what the fragment declares per operation: a server error,
 * which every operation can answer and the document describes once, or `auth.internal`, the
 * filter's answer for an exception that is not this library's, at whatever status it carried.
 * A server error an operation declares for itself is not outside it, and is compared.
 */
function undeclaredByDesign(error: ObservedError, declared: DeclaredErrors): boolean {
  if (error.code === 'auth.internal') return true
  if (error.status < 500) return false
  const operation = operationOf(error, declared)
  const codes = operation === undefined ? undefined : declared[operation]?.[String(error.status)]
  return codes?.includes(error.code) !== true
}

/**
 * Declared pairs no suite produces, keyed `METHOD /path STATUS code` or, for a reason that holds
 * on every operation, `* STATUS code`. Each value says why the pair is still declared.
 *
 * The first group holds on every operation: a check shared by many routes and driven on some of
 * them. The second lists, per code, the operations no suite reaches it on; it is a list of gaps in
 * the end-to-end suites, kept visible here and not a claim that the answer cannot happen.
 */
const EVERY_OPERATION: Readonly<Record<string, string>> = {
  '* 429 auth.too_many_requests':
    'the throttle guard is shared; `rate-limit.e2e-spec.ts` drives it on one route, not on each',
  '* 403 auth.pending_approval':
    'the account-status check is shared by every authenticated route; the suites drive it on some routes, not on each',
  '* 403 auth.account_suspended':
    'the account-status check is shared by every authenticated route; the suites drive it on some routes, not on each',
  '* 403 auth.account_inactive':
    'the account-status check is shared by every authenticated route; the suites drive it on some routes, not on each',
  '* 403 auth.account_banned':
    'the account-status check is shared by every authenticated route; the suites drive it on some routes, not on each',
  '* 403 auth.account_pending_deletion':
    'the account-state check is shared by the sign-in paths and every route behind `UserStatusGuard`; no end-to-end suite sets a deletion date on a user, so only the unit specs drive it',
  '* 403 auth.email_not_verified':
    'the verification check is shared by every route that requires it; the suites drive it on some routes, not on each',
  '* 429 auth.account_locked':
    'raised by the brute-force lock, which only `real-redis/string-replies.e2e-spec.ts` reaches, and that suite is outside this run'
}

/**
 * The operations that read the tenant from the request and are driven through the module by
 * `src/server/controllers/tenant-gate-inventory.spec.ts`, outside this run. The seven routes that
 * bind the tenant to a stored record are not listed: `tenant-gate-record-bound.e2e-spec.ts` drives
 * them here, so a route of that group that loses its drive fails the run.
 */
const TENANT_FROM_REQUEST: readonly string[] = [
  'GET /oauth/:provider',
  'GET /oauth/:provider/callback',
  'GET /oauth/handoff',
  'POST /account/delete/cancel',
  'POST /login',
  'POST /oauth/:provider/nonce',
  'POST /oauth/:provider/token',
  'POST /password/forgot-password',
  'POST /password/resend-otp',
  'POST /password/reset-password',
  'POST /password/verify-otp',
  'POST /register',
  'POST /resend-verification',
  'POST /verify-email'
]

/** The operations, per `STATUS code`, that no suite reaches the code on. */
const UNREACHED: Readonly<Record<string, readonly string[]>> = {
  '401 auth.platform_auth_required': [
    'DELETE /platform/sessions',
    'POST /platform/mfa/disable',
    'POST /platform/mfa/recovery-codes',
    'POST /platform/mfa/verify-enable'
  ],
  '400 auth.validation': [
    'DELETE /workspaces/:workspaceId/members/:userId',
    'GET /sessions',
    'GET /workspaces/:workspaceId/invitations',
    'PATCH /workspaces/:workspaceId',
    'POST /email/change/confirm',
    'POST /invitations',
    'POST /invitations/accept',
    'POST /invitations/revoke',
    'POST /mfa/disable',
    'POST /mfa/recovery-codes',
    'POST /mfa/setup',
    'POST /mfa/verify-enable',
    'POST /password/change',
    'POST /password/forgot-password',
    'POST /password/resend-otp',
    'POST /platform/mfa/disable',
    'POST /platform/mfa/recovery-codes',
    'POST /platform/mfa/setup',
    'POST /platform/mfa/verify-enable',
    'POST /resend-verification',
    'POST /workspaces/:workspaceId/invitations/resend',
    'POST /workspaces/:workspaceId/invitations/revoke',
    'POST /workspaces/:workspaceId/leave',
    'POST /workspaces/:workspaceId/restore',
    'POST /workspaces/:workspaceId/schedule-deletion',
    'POST /workspaces/:workspaceId/switch',
    'POST /workspaces/invitations/accept'
  ],
  '403 auth.insufficient_workspace_role': [
    'DELETE /workspaces/:workspaceId/members/:userId',
    'GET /workspaces/:workspaceId/access',
    'GET /workspaces/:workspaceId/invitations',
    'GET /workspaces/:workspaceId/members',
    'POST /workspaces/:workspaceId/invitations/resend',
    'POST /workspaces/:workspaceId/invitations/revoke',
    'POST /workspaces/:workspaceId/leave',
    'POST /workspaces/:workspaceId/restore',
    'POST /workspaces/:workspaceId/switch'
  ],
  '403 auth.workspace_suspended': [
    'DELETE /workspaces/:workspaceId/members/:userId',
    'GET /workspaces/:workspaceId/invitations',
    'PATCH /workspaces/:workspaceId',
    'PATCH /workspaces/:workspaceId/members/:userId',
    'POST /workspaces/:workspaceId/invitations',
    'POST /workspaces/:workspaceId/invitations/resend',
    'POST /workspaces/:workspaceId/invitations/revoke',
    'POST /workspaces/:workspaceId/leave',
    'POST /workspaces/:workspaceId/restore',
    'POST /workspaces/:workspaceId/schedule-deletion',
    'POST /workspaces/:workspaceId/switch',
    'POST /workspaces/:workspaceId/transfer-ownership'
  ],
  '409 auth.workspace_pending_deletion': [
    // The audit read admits a workspace scheduled for deletion (`@AllowPendingWorkspace`), so it
    // never answers this; the declaration comes from the workspace guard family it shares.
    'GET /workspaces/:workspaceId/audit',
    'DELETE /workspaces/:workspaceId/members/:userId',
    'GET /workspaces/:workspaceId/invitations',
    'GET /workspaces/:workspaceId/members',
    'PATCH /workspaces/:workspaceId',
    'PATCH /workspaces/:workspaceId/members/:userId',
    'POST /workspaces/:workspaceId/invitations',
    'POST /workspaces/:workspaceId/invitations/resend',
    'POST /workspaces/:workspaceId/invitations/revoke',
    'POST /workspaces/:workspaceId/leave',
    'POST /workspaces/:workspaceId/restore',
    'POST /workspaces/:workspaceId/schedule-deletion',
    'POST /workspaces/:workspaceId/switch',
    'POST /workspaces/:workspaceId/transfer-ownership'
  ],
  '400 auth.invalid_invitation_token': [
    'GET /oauth/:provider',
    'GET /oauth/:provider/callback',
    'POST /workspaces/invitations/accept-signup'
  ],
  '403 auth.forbidden': [
    'GET /oauth/:provider/callback',
    'POST /register',
    'POST /workspaces',
    'POST /workspaces/invitations/accept',
    'POST /workspaces/invitations/accept-signup'
  ],
  '403 auth.workspace_limit_reached': [
    'GET /oauth/:provider/callback',
    'POST /workspaces',
    'POST /workspaces/invitations/accept',
    'POST /workspaces/invitations/accept-signup'
  ],
  '404 auth.workspace_not_found': [
    'GET /workspaces/:workspaceId/invitations',
    'POST /workspaces/:workspaceId/invitations/resend',
    'POST /workspaces/:workspaceId/invitations/revoke',
    'POST /workspaces/:workspaceId/leave',
    'POST /workspaces/:workspaceId/transfer-ownership'
  ],
  '409 auth.email_already_exists': [
    'POST /email/change',
    'POST /email/change/confirm',
    'POST /invitations/accept'
  ],
  '400 auth.password_compromised': [
    'POST /invitations/accept',
    'POST /password/change',
    'POST /password/reset-password',
    'POST /register',
    'POST /workspaces/invitations/accept-signup'
  ],
  '403 auth.insufficient_role': ['POST /invitations/revoke'],
  '400 auth.mfa_not_enabled': [
    'POST /account/delete/cancel',
    'POST /mfa/challenge',
    'POST /platform/mfa/challenge',
    'POST /platform/mfa/disable'
  ],
  '401 auth.token_invalid': [
    'POST /account/delete/cancel',
    'POST /mfa/challenge',
    'POST /platform/mfa/challenge',
    'POST /platform/refresh'
  ],
  '409 auth.mfa_state_conflict': [
    'POST /account/delete/cancel',
    'POST /mfa/challenge',
    'POST /mfa/disable',
    'POST /mfa/recovery-codes',
    'POST /mfa/setup',
    'POST /mfa/verify-enable',
    'POST /platform/mfa/challenge',
    'POST /platform/mfa/disable',
    'POST /platform/mfa/recovery-codes',
    'POST /platform/mfa/setup',
    'POST /platform/mfa/verify-enable'
  ],
  '400 auth.mfa_setup_required': [
    'POST /mfa/setup',
    'POST /mfa/verify-enable',
    'POST /platform/mfa/setup',
    'POST /platform/mfa/verify-enable'
  ],
  '409 auth.mfa_already_enabled': [
    'POST /mfa/setup',
    'POST /mfa/verify-enable',
    'POST /platform/mfa/setup',
    'POST /platform/mfa/verify-enable'
  ],
  '401 auth.mfa_invalid_code': [
    'POST /mfa/verify-enable',
    'POST /platform/mfa/challenge',
    'POST /platform/mfa/disable',
    'POST /platform/mfa/recovery-codes',
    'POST /platform/mfa/verify-enable'
  ],
  '400 auth.password_reset_token_invalid': ['POST /password/verify-otp'],
  '403 auth.reauthentication_required': [
    'POST /email/change',
    'POST /platform/mfa/setup',
    'POST /workspaces/:workspaceId/transfer-ownership'
  ],
  '409 auth.last_owner': ['POST /workspaces/:workspaceId/transfer-ownership'],
  '409 auth.workspace_status_conflict': [
    'POST /account/delete',
    'POST /workspaces/:workspaceId/restore',
    'POST /workspaces/:workspaceId/schedule-deletion'
  ],
  '403 auth.mfa_required': ['POST /ws-ticket']
}

/**
 * Declared pairs no suite puts on the wire, each with its reason. A key is `<method> <route>
 * <status> <code>`, or `* <status> <code>` for every operation. A listed pair is not reported as
 * never observed.
 */
export const NOT_EXERCISED: Readonly<Record<string, string>> = {
  ...EVERY_OPERATION,
  ...Object.fromEntries(
    Object.entries(UNREACHED).flatMap(([pair, operations]) =>
      operations.map((operation) => [
        `${operation} ${pair}`,
        'no suite sends a request that produces it on this route'
      ])
    )
  ),
  ...Object.fromEntries(
    ['403 auth.tenant_suspended', '404 auth.tenant_not_found'].flatMap((pair) =>
      TENANT_FROM_REQUEST.map((operation) => [
        `${operation} ${pair}`,
        'the tenant gate is driven on this route by `src/server/controllers/tenant-gate-inventory.spec.ts`, through the module but outside this run'
      ])
    )
  )
}

/** The operation key a recorded route names, or `undefined` for a route the library does not mount. */
function operationOf(error: ObservedError, declared: DeclaredErrors): string | undefined {
  for (const prefix of MOUNT_PREFIXES) {
    if (!error.route.startsWith(prefix)) continue
    const key = `${error.method} ${error.route.slice(prefix.length)}`
    if (Object.hasOwn(declared, key)) return key
  }
  return undefined
}

/** The file name of a suite path. */
function baseName(suite: string): string {
  return suite.slice(suite.lastIndexOf('/') + 1)
}

/**
 * Lists every disagreement between the run and the declaration.
 *
 * @param declared - The artifact's operations.
 * @param observed - Every recorded answer of the run.
 * @param complete - Whether every end-to-end suite ran; only then can a declared pair be called
 *   unexercised.
 * @returns One line per disagreement; empty when the two agree.
 */
export function compareWireErrors(
  declared: DeclaredErrors,
  observed: readonly ObservedError[],
  complete: boolean
): string[] {
  const problems: string[] = []
  const seen = new Set<string>()
  for (const error of observed) {
    if (Object.hasOwn(FOREIGN_SUITES, baseName(error.suite)) || undeclaredByDesign(error, declared))
      continue
    const operation = operationOf(error, declared)
    if (operation === undefined) continue
    const pair = `${operation} ${error.status} ${error.code}`
    seen.add(pair)
    const codes = declared[operation]?.[String(error.status)] ?? []
    if (!codes.includes(error.code))
      problems.push(
        `observed ${pair} (${baseName(error.suite)}); declared at ${error.status}: ` +
          `[${codes.join(', ')}]`
      )
  }
  if (!complete) return problems
  for (const [operation, statuses] of Object.entries(declared)) {
    for (const [status, codes] of Object.entries(statuses)) {
      for (const code of codes) {
        const pair = `${operation} ${status} ${code}`
        if (seen.has(pair) || Object.hasOwn(NOT_EXERCISED, pair)) continue
        if (Object.hasOwn(NOT_EXERCISED, `* ${status} ${code}`)) continue
        problems.push(`declared ${pair}; observed: never, and no reason in NOT_EXERCISED`)
      }
    }
  }
  return problems
}
