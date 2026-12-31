/**
 * HTTP route paths exposed by the @bymax-one/nest-auth server controllers.
 *
 * All paths are relative to the configured `routePrefix` (default
 * `'auth'`). The defaults below assume the prefix-less paths so that
 * client code can compose a full URL as
 * `${baseUrl}/${routePrefix}/${AUTH_ROUTES.dashboard.login}`.
 *
 * @remarks
 * These constants exist so server routes and client request URLs stay
 * in sync. Mirrors the `@Controller`/`@Post`/`@Get` declarations in
 * `src/server/controllers/*.ts`. Update both sides together if a route
 * is renamed.
 */

/**
 * Dashboard (tenant user) authentication routes.
 *
 * Mounted at the top of the auth route prefix
 * (`src/server/controllers/auth.controller.ts`).
 */
import { trimSlashes } from '../utils/trim-slashes'

export const AUTH_DASHBOARD_ROUTES = {
  /** POST — register a new local (email + password) user. */
  register: 'register',
  /** POST — exchange credentials for an access token (or MFA challenge). */
  login: 'login',
  /** POST — revoke the current access and refresh tokens. */
  logout: 'logout',
  /** POST — rotate a valid refresh token for a fresh access token. */
  refresh: 'refresh',
  /** GET — return the currently authenticated user. */
  me: 'me',
  /** POST — mint a single-use ticket for a WebSocket upgrade. */
  wsTicket: 'ws-ticket',
  /** POST — submit the email-verification token returned by the verification email. */
  verifyEmail: 'verify-email',
  /** POST — request a fresh email-verification token. */
  resendVerification: 'resend-verification',
  /** GET — public description of what this server offers; cacheable, with an `ETag`. */
  capabilities: 'capabilities',
  /** GET — whether a tenant owns a host (`?host=`); public, rate-limited, off unless enabled. */
  tenantProbe: 'tenants/probe'
} as const

/**
 * MFA (TOTP) routes.
 *
 * Mounted under `mfa/` (`src/server/controllers/mfa.controller.ts`).
 */
export const AUTH_MFA_ROUTES = {
  /** POST — begin TOTP enrollment and return the secret + provisioning URI. */
  setup: 'mfa/setup',
  /** POST — confirm TOTP enrollment by submitting the first valid code. */
  verifyEnable: 'mfa/verify-enable',
  /** POST — exchange an MFA temp token + OTP for a full access token. */
  challenge: 'mfa/challenge',
  /** POST — disable MFA after re-authenticating with a fresh OTP. */
  disable: 'mfa/disable',
  /** POST — replace the recovery codes, re-authenticating with a fresh OTP. */
  recoveryCodes: 'mfa/recovery-codes'
} as const

/**
 * Password reset routes.
 *
 * Mounted under `password/`
 * (`src/server/controllers/password-reset.controller.ts`).
 */
export const AUTH_PASSWORD_ROUTES = {
  /** POST — request a password reset (email lookup is anti-enumeration). */
  forgotPassword: 'password/forgot-password',
  /** POST — submit a new password using the reset token. */
  resetPassword: 'password/reset-password',
  /**
   * POST — change the password of the signed-in user, verifying the current one.
   *
   * The only route in this family behind the JWT guard: the rest are reached by a
   * caller who has no session, which is what a reset is for.
   */
  changePassword: 'password/change',
  /**
   * POST — store the first password of a signed-in account that has none (one created through a
   * provider), after a recent real sign-in. Refused with 409 once the account has a password.
   */
  setPassword: 'password/set',
  /** POST — verify the reset OTP (when `passwordReset.method = 'otp'`). */
  verifyOtp: 'password/verify-otp',
  /** POST — request a fresh OTP after the previous one expired. */
  resendOtp: 'password/resend-otp'
} as const

/**
 * Platform administrator routes.
 *
 * Mounted under `platform/`
 * (`src/server/controllers/platform-auth.controller.ts`).
 */
export const AUTH_PLATFORM_ROUTES = {
  /** POST — mint a single-use ticket for a platform administrator's WebSocket upgrade. */
  wsTicket: 'platform/ws-ticket',
  /** POST — exchange platform admin credentials for an access token. */
  login: 'platform/login',
  /** POST — exchange an MFA temp token + OTP for a platform access token. */
  mfaChallenge: 'platform/mfa/challenge',
  /** GET — return the currently authenticated platform administrator. */
  me: 'platform/me',
  /** POST — revoke the platform access and refresh tokens. */
  logout: 'platform/logout',
  /** POST — rotate a platform refresh token for a fresh access token. */
  refresh: 'platform/refresh',
  /** DELETE — revoke every active session for the current platform admin. */
  revokeAllSessions: 'platform/sessions'
} as const

/**
 * Platform administrator MFA routes (`controllers.platform: true`).
 *
 * Mounted under `platform/mfa/`
 * (`src/server/controllers/platform-mfa.controller.ts`). A separate family because the
 * controller is separate, NOT because the switch is: `controllers.platform: true` mounts
 * `PlatformAuthController` and `PlatformMfaController` together, and there is no
 * `controllers.platformMfa` option to turn one on without the other. The platform plane requires
 * MFA of its administrators, so a deployment that could mount the login surface without the
 * enrollment surface would be one where an operator can be required to present a second factor
 * they have no endpoint to set up.
 *
 * The challenge is NOT here — it belongs to the login flow on `PlatformAuthController`, which is
 * why it sits with the routes that issue credentials rather than with the ones that manage them.
 */
export const AUTH_PLATFORM_MFA_ROUTES = {
  /** POST — begin TOTP enrollment for a platform administrator. */
  setup: 'platform/mfa/setup',
  /** POST — confirm enrollment by submitting the first valid code. */
  verifyEnable: 'platform/mfa/verify-enable',
  /** POST — disable MFA after re-authenticating with a fresh OTP. */
  disable: 'platform/mfa/disable',
  /** POST — replace the recovery codes, re-authenticating with a fresh OTP. */
  recoveryCodes: 'platform/mfa/recovery-codes'
} as const

/**
 * Session management routes (`controllers.sessions: true`).
 *
 * Mounted under `sessions/`
 * (`src/server/controllers/session.controller.ts`).
 */
export const AUTH_SESSION_ROUTES = {
  /** GET — list every active session for the current user. */
  list: 'sessions',
  /**
   * POST — revoke every session belonging to the current user except the one
   * making the call.
   *
   * POST rather than DELETE because the refresh token that names the current
   * session travels in the body under `tokenDelivery: 'bearer'`, and OpenAPI 3.0.3
   * defers to RFC 7231: a payload on DELETE has no defined semantics, so a
   * generated client drops it.
   */
  revokeAll: 'sessions/revoke-all',
  /**
   * DELETE — revoke a single session by id. The `:id` placeholder must be
   * substituted with the session identifier before the request is issued.
   */
  revokeOne: 'sessions/:id'
} as const

/**
 * Address-change routes (`controllers.emailChange: true`).
 *
 * Mounted under `email/` (`src/server/controllers/email-change.controller.ts`).
 */
export const AUTH_EMAIL_CHANGE_ROUTES = {
  /** POST — request a change; mails a token to the new address. */
  request: 'email/change',
  /** POST — confirm the change with that token. */
  confirm: 'email/change/confirm',
  /** GET — the change this account has pending, or `null`; the same path as `request`, another verb. */
  pending: 'email/change',
  /** DELETE — withdraw the pending change; `204` whether or not one was pending. */
  cancel: 'email/change',
  /** POST — mail a fresh link for the pending change. */
  resend: 'email/change/resend'
} as const

/**
 * Account routes (`controllers.accountDeletion: true`).
 *
 * Mounted under `account/` (`src/server/controllers/account-deletion.controller.ts`).
 */
export const AUTH_ACCOUNT_ROUTES = {
  /**
   * POST — delete the caller's own account, re-proving the caller.
   *
   * POST rather than DELETE because the password travels in the body, and a payload on DELETE has
   * no defined semantics (RFC 9110), so an intermediary or a generated client may drop it.
   */
  delete: 'account/delete',
  /**
   * POST — withdraw a scheduled deletion, proving the account with its address, password and, for
   * an account with a second factor, its code. Public: a scheduled account holds no session.
   */
  cancelDeletion: 'account/delete/cancel',
  /** GET — what a deletion would meet: whether one is pending and the workspaces that block it. */
  status: 'account/deletion'
} as const

/**
 * Invitation routes (`controllers.invitations: true`).
 *
 * Mounted under `invitations/`
 * (`src/server/controllers/invitation.controller.ts`).
 */
export const AUTH_INVITATION_ROUTES = {
  /** POST — create a new invitation (admin-only). */
  create: 'invitations',
  /** POST — accept an invitation token and register the recipient. */
  accept: 'invitations/accept',
  /** POST — withdraw a pending invitation before it is accepted (admin-only). */
  revoke: 'invitations/revoke'
} as const

/**
 * OAuth routes (`controllers.oauth` with a provider configured).
 *
 * Mounted under `oauth/` (`src/server/oauth/oauth.controller.ts`). Each carries a
 * `:provider` segment that must be substituted before the request is issued. The
 * redirect flow serves the registered plugins (`'google'` ships with the library);
 * the ID-token route serves `'google'` and `'apple'` when configured for ID tokens.
 */
export const AUTH_OAUTH_ROUTES = {
  /** GET — the origin host redeems the one-time code a central callback handed it (central callback only). */
  handoff: 'oauth/handoff',
  /** GET — redirect the browser to the provider's consent screen. */
  initiate: 'oauth/:provider',
  /** GET — the provider redirects back here with the authorization code. */
  callback: 'oauth/:provider/callback',
  /** POST — a native client signs in with the ID token its provider's SDK handed it. */
  token: 'oauth/:provider/token',
  /** POST — issues the one-time nonce a native sign-in carries, bound to the provider and the tenant. */
  nonce: 'oauth/:provider/nonce'
} as const

/**
 * Workspace routes (`controllers.workspaces: true`).
 *
 * Mounted under `workspaces/` (`src/server/controllers/workspace.controller.ts`). The
 * `:workspaceId` placeholder must be substituted before the request is issued; the workspace a
 * request acts in is always this path segment, never the body or a header.
 */
export const AUTH_WORKSPACE_ROUTES = {
  /**
   * GET — the caller's own active memberships and the workspace they last switched to. POST on the
   * same path creates a workspace.
   */
  list: 'workspaces',
  /** GET — the workspace and the caller's role in it. */
  access: 'workspaces/:workspaceId/access',
  /** POST — record the workspace as the caller's last active one. */
  switch: 'workspaces/:workspaceId/switch',
  /** GET — the members of the workspace. */
  members: 'workspaces/:workspaceId/members',
  /** GET — the workspace's audit trail (`workspaces.permissions.viewAudit`, a workspace audit repository). */
  audit: 'workspaces/:workspaceId/audit',
  /** PATCH — rename the workspace. */
  rename: 'workspaces/:workspaceId',
  /**
   * POST — schedule the workspace for deletion, re-proving the caller.
   *
   * POST rather than DELETE because the password travels in the body, and a payload on DELETE has
   * no defined semantics (RFC 9110), so an intermediary or a generated client may drop it.
   */
  scheduleDeletion: 'workspaces/:workspaceId/schedule-deletion',
  /** POST — undo a scheduled deletion within its grace period. */
  restore: 'workspaces/:workspaceId/restore',
  /**
   * PATCH — change a member's role. DELETE on the same path removes the member, with no body.
   */
  member: 'workspaces/:workspaceId/members/:userId',
  /** POST — leave the workspace. */
  leave: 'workspaces/:workspaceId/leave',
  /** POST — hand ownership to another member, re-proving the caller. */
  transferOwnership: 'workspaces/:workspaceId/transfer-ownership',
  /**
   * POST — invite an address to the workspace (`controllers.workspaceInvitations: true`). GET on the
   * same path lists the pending invitations.
   */
  invitations: 'workspaces/:workspaceId/invitations',
  /** POST — send a pending invitation again under a new token. */
  resendInvitation: 'workspaces/:workspaceId/invitations/resend',
  /** POST — withdraw a pending invitation. */
  revokeInvitation: 'workspaces/:workspaceId/invitations/revoke',
  /** POST — what a token is for, without signing in. Public. */
  previewInvitation: 'workspaces/invitations/preview',
  /** POST — accept an invitation as the signed-in account it was addressed to. */
  acceptInvitation: 'workspaces/invitations/accept',
  /** POST — accept an invitation by creating the account it was addressed to. Public. */
  acceptInvitationSignup: 'workspaces/invitations/accept-signup'
} as const

/**
 * Aggregated route map grouped by domain.
 *
 * Provides a single import point for client code that needs to reach
 * multiple route families.
 */
export const AUTH_ROUTES = {
  dashboard: AUTH_DASHBOARD_ROUTES,
  mfa: AUTH_MFA_ROUTES,
  password: AUTH_PASSWORD_ROUTES,
  platform: AUTH_PLATFORM_ROUTES,
  platformMfa: AUTH_PLATFORM_MFA_ROUTES,
  sessions: AUTH_SESSION_ROUTES,
  invitations: AUTH_INVITATION_ROUTES,
  emailChange: AUTH_EMAIL_CHANGE_ROUTES,
  account: AUTH_ACCOUNT_ROUTES,
  oauth: AUTH_OAUTH_ROUTES,
  workspaces: AUTH_WORKSPACE_ROUTES
} as const

/**
 * Default Next.js proxy endpoints used by `createAuthClient` and the
 * Next.js helper handlers in the `nextjs` subpath.
 *
 * These are the front-channel proxy routes a Next.js application is
 * expected to expose under `app/api/auth/*`. They translate browser
 * requests into upstream NestJS calls while keeping cookies HttpOnly.
 */
export const AUTH_PROXY_ROUTES = {
  /** POST — same-domain refresh entry point (server-to-server). */
  clientRefresh: '/api/auth/client-refresh',
  /** GET — invisible refresh used by the proxy to reissue tokens. */
  silentRefresh: '/api/auth/silent-refresh',
  /** POST — Next.js logout proxy (clears cookies + revokes server-side). */
  logout: '/api/auth/logout'
} as const

/**
 * Controller-relative path fragments where a refresh can NEVER help, whatever the 401 says: the
 * token endpoints (recursion), the credential-issuing ones (no session yet), and the platform
 * surface (another plane — a dashboard refresh cannot fix a platform token).
 *
 * NOT how a credential failure is recognised: `createAuthFetch` reads the error code first, and
 * only `auth.token_invalid` means "expired". That also covers routes a path list never could —
 * `password/change` is JWT-guarded, so an expired token and a wrong password 401 from one path.
 *
 * The dashboard MFA endpoints are deliberately absent for that reason: they are JWT-guarded, so
 * skipping them would refuse to refresh a session that only needed refreshing.
 *
 * Used by {@link buildAuthRefreshSkipSuffixes} with the consumer's `routePrefix`.
 */
const AUTH_REFRESH_SKIP_CONTROLLER_PATHS = [
  // Dashboard auth-issuing endpoints
  'register',
  'login',
  'refresh',
  'logout',
  'verify-email',
  'resend-verification',
  // Password reset endpoints
  'password/forgot-password',
  'password/reset-password',
  'password/verify-otp',
  'password/resend-otp',
  // The MFA challenge issues the session — there is none to refresh. Its siblings
  // (`mfa/setup`, `mfa/verify-enable`, `mfa/disable`) are NOT here: they are JWT-guarded, so a
  // 401 there can be a genuine expiry, and their credential failures are recognised by code.
  'mfa/challenge',
  // Invitation acceptance issues tokens
  'invitations/accept',
  // A refresh would replay a handoff code that the first request already spent.
  'oauth/handoff',
  // The address-change confirmation is public: the holder is proving control of a mailbox,
  // not of a session.
  'email/change/confirm',
  // A scheduled account holds no session, so a refresh cannot help it: the call proves the account itself.
  'account/delete/cancel',
  // The platform surface, ALL of it. Every protected route here is JWT-PLATFORM-guarded, so an
  // expired platform token answers `auth.token_invalid` — the code the client reads as "expired"
  // — and a dashboard refresh cannot fix another plane's credential. Listing only some of them
  // left the rest launching a refresh that spends the budget and can call `onSessionExpired` for
  // a dashboard session that is perfectly healthy.
  'platform/login',
  'platform/refresh',
  'platform/logout',
  'platform/me',
  'platform/sessions',
  'platform/ws-ticket',
  'platform/mfa/challenge',
  'platform/mfa/setup',
  'platform/mfa/verify-enable',
  'platform/mfa/disable',
  'platform/mfa/recovery-codes'
] as const

/**
 * Next.js proxy refresh entry points. Never prefixed by the NestJS
 * `routePrefix` — these are browser-facing Next.js routes that wrap
 * the upstream auth server. Must always be skipped to avoid recursive
 * refresh loops.
 */
const AUTH_REFRESH_SKIP_PROXY_PATHS = [
  '/api/auth/client-refresh',
  '/api/auth/silent-refresh'
] as const

/**
 * Build the pathname-suffix skip list that `createAuthFetch` uses to
 * decide whether a 401 from a given URL should trigger a refresh.
 *
 * Parameterized by `routePrefix` so that deployments using a non-default
 * mount point (e.g. `'authentication'`, `'api/v1/auth'`) get a skip list
 * that actually matches their URLs. The suffixes combine the prefix
 * with every known auth-issuing controller path plus the proxy refresh
 * endpoints (which never carry the server prefix).
 *
 * @param routePrefix - The NestJS `routePrefix` in effect for the
 *   consumer's deployment. Leading/trailing slashes are normalized.
 *   Default is `'auth'` when omitted.
 */
export function buildAuthRefreshSkipSuffixes(routePrefix: string = 'auth'): readonly string[] {
  const normalized = trimSlashes(routePrefix)
  const prefix = normalized.length > 0 ? `/${normalized}` : ''
  return [
    ...AUTH_REFRESH_SKIP_CONTROLLER_PATHS.map((path) => `${prefix}/${path}`),
    ...AUTH_REFRESH_SKIP_PROXY_PATHS
  ]
}

/**
 * Default pathname-suffix skip list for the canonical `'auth'` prefix.
 *
 * A convenience for the overwhelmingly common case — the default `routePrefix: 'auth'` —
 * so a consumer on it does not have to call the builder to get the same array. Any other
 * prefix must call {@link buildAuthRefreshSkipSuffixes} or pass `routePrefix` to
 * `createAuthFetch` / `createAuthClient`: this list would silently skip the wrong paths.
 */
export const AUTH_REFRESH_SKIP_PATH_SUFFIXES = buildAuthRefreshSkipSuffixes()
