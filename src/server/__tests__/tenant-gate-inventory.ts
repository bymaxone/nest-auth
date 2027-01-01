/**
 * @fileoverview Every route the library can mount, with how it meets the tenant gate. Read by the
 * inventory spec, which drives the rows, and by the OpenAPI conformance spec, which requires the
 * error table to name the tenant layers on exactly these routes.
 *
 * @layer Test
 */

/**
 * How a route meets the tenant gate.
 *
 * - `A`: the tenant is decided from the request by `resolveTenantId`, which asks the gate.
 * - `B`: the tenant is read from a record or a token the request presents; the row names the site
 *   that reads it, and `wired` says whether the gate is asked there. Its refusal is driven by the
 *   end-to-end spec, not by this file.
 * - `D`: exempt, and the row says why.
 */
export type Bucket = 'A' | 'B' | 'D'

/** One row of the inventory. */
export interface Row {
  readonly bucket: Bucket
  /** Whether the route refuses an unusable tenant in `enforce` mode. */
  readonly wired: boolean
  /** Required for `D`; for the others, the site the gate is asked from. */
  readonly reason: string
}

const AUTHENTICATED =
  'Authenticated: the access token is verified before the handler runs. Under `enforceTenantBinding` ' +
  "the access-token guard compares the token's tenant with the request tenant and then asks the gate; " +
  'without that option it does neither.'
const NO_TENANT = 'Acts on the platform plane, which has no tenant.'

/** Row of a route whose tenant the request names and `resolveTenantId` decides. */
const decided = (site: string): Row => ({ bucket: 'A', wired: true, reason: site })
/** Row of a route whose tenant is read from a record or token, named by the site that reads it. */
const recorded = (site: string): Row => ({ bucket: 'B', wired: true, reason: site })
/** Row of an exempt route. */
export const exempt = (reason: string): Row => ({ bucket: 'D', wired: false, reason })

/** Every route the library can mount, `<METHOD> <path>`, with how it meets the gate. */
export const TENANT_GATE_INVENTORY: Readonly<Record<string, Row>> = {
  'POST /register': decided('AuthService.register'),
  'POST /login': decided('AuthService.login'),
  'POST /verify-email': decided('AuthService.verifyEmail'),
  'POST /resend-verification': decided('AuthService.resendVerificationEmail'),
  'POST /password/forgot-password': decided('PasswordResetService'),
  'POST /password/reset-password': decided('PasswordResetService'),
  'POST /password/verify-otp': decided('PasswordResetService'),
  'POST /password/resend-otp': decided('PasswordResetService'),
  'GET /oauth/:provider': decided('OAuthService.initiateOAuth'),
  'POST /oauth/:provider/nonce': decided('OAuthService.issueIdTokenNonce'),
  'POST /oauth/:provider/token': decided('OAuthService.signInWithIdToken'),
  'GET /oauth/:provider/callback': decided(
    'OAuthService.handleCallback, OAuthService.handleCentralCallback'
  ),
  'GET /oauth/handoff': decided('OAuthService.redeemHandoff'),
  'POST /account/delete/cancel': decided('AccountDeletionCancelService.cancel'),

  'POST /refresh': recorded('the tenant of the refresh session being rotated'),
  'POST /mfa/challenge': recorded('the tenant of the MFA temp token'),
  'POST /invitations/accept': recorded('the tenant of the invitation record'),
  'POST /email/change/confirm': recorded('the tenant of the email-change record'),
  'POST /workspaces/invitations/preview': recorded('the tenant of the workspace invitation'),
  'POST /workspaces/invitations/accept': recorded('the tenant of the workspace invitation'),
  'POST /workspaces/invitations/accept-signup': recorded('the tenant of the workspace invitation'),

  'POST /logout': exempt('Ending a session must keep working for a tenant that was suspended.'),
  'GET /capabilities': exempt('Reports what the module offers and names no tenant.'),
  'GET /tenants/probe': exempt('Answers on purpose for a tenant of any status.'),
  'GET /me': exempt(AUTHENTICATED),
  'PATCH /me': exempt(AUTHENTICATED),
  'POST /ws-ticket': exempt(AUTHENTICATED),
  'POST /account/delete': exempt(AUTHENTICATED),
  'GET /account/deletion': exempt(AUTHENTICATED),
  'GET /email/change': exempt(AUTHENTICATED),
  'POST /email/change': exempt(AUTHENTICATED),
  'DELETE /email/change': exempt(AUTHENTICATED),
  'POST /email/change/resend': exempt(AUTHENTICATED),
  'POST /invitations': exempt(AUTHENTICATED),
  'POST /invitations/revoke': exempt(AUTHENTICATED),
  'POST /mfa/setup': exempt(AUTHENTICATED),
  'POST /mfa/verify-enable': exempt(AUTHENTICATED),
  'POST /mfa/disable': exempt(AUTHENTICATED),
  'POST /mfa/recovery-codes': exempt(AUTHENTICATED),
  'POST /password/change': exempt(AUTHENTICATED),
  'POST /password/set': exempt(AUTHENTICATED),
  'GET /sessions': exempt(AUTHENTICATED),
  'DELETE /sessions/:id': exempt(AUTHENTICATED),
  'POST /sessions/revoke-all': exempt(AUTHENTICATED),
  'GET /workspaces': exempt(AUTHENTICATED),
  'POST /workspaces': exempt(AUTHENTICATED),
  'GET /workspaces/:workspaceId/access': exempt(AUTHENTICATED),
  'POST /workspaces/:workspaceId/switch': exempt(AUTHENTICATED),
  'GET /workspaces/:workspaceId/members': exempt(AUTHENTICATED),
  'GET /workspaces/:workspaceId/audit': exempt(AUTHENTICATED),
  'PATCH /workspaces/:workspaceId': exempt(AUTHENTICATED),
  'POST /workspaces/:workspaceId/schedule-deletion': exempt(AUTHENTICATED),
  'POST /workspaces/:workspaceId/restore': exempt(AUTHENTICATED),
  'PATCH /workspaces/:workspaceId/members/:userId': exempt(AUTHENTICATED),
  'DELETE /workspaces/:workspaceId/members/:userId': exempt(AUTHENTICATED),
  'POST /workspaces/:workspaceId/leave': exempt(AUTHENTICATED),
  'POST /workspaces/:workspaceId/transfer-ownership': exempt(AUTHENTICATED),
  'GET /workspaces/:workspaceId/invitations': exempt(AUTHENTICATED),
  'POST /workspaces/:workspaceId/invitations': exempt(AUTHENTICATED),
  'POST /workspaces/:workspaceId/invitations/resend': exempt(AUTHENTICATED),
  'POST /workspaces/:workspaceId/invitations/revoke': exempt(AUTHENTICATED),
  'POST /platform/login': exempt(NO_TENANT),
  'POST /platform/mfa/challenge': exempt(NO_TENANT),
  'GET /platform/me': exempt(NO_TENANT),
  'POST /platform/ws-ticket': exempt(NO_TENANT),
  'POST /platform/logout': exempt(NO_TENANT),
  'POST /platform/refresh': exempt(NO_TENANT),
  'DELETE /platform/sessions': exempt(NO_TENANT),
  'POST /platform/mfa/setup': exempt(NO_TENANT),
  'POST /platform/mfa/verify-enable': exempt(NO_TENANT),
  'POST /platform/mfa/disable': exempt(NO_TENANT),
  'POST /platform/mfa/recovery-codes': exempt(NO_TENANT)
}
