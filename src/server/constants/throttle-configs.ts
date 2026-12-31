/**
 * @fileoverview Rate limiting configurations for @bymax-one/nest-auth endpoints.
 *
 * Exported as named throttler configurations compatible with the
 * `@Throttle()` decorator from `@nestjs/throttler`.
 *
 * @remarks
 * A route that declares an entry with `@AuthRateLimit` is limited by `AuthRateLimitGuard` over
 * Redis, with no host wiring; the same entry under `@Throttle` takes effect only where the host
 * configures `ThrottlerModule`.
 *
 * "Per IP" below means per client address as `rateLimit.clientIpSource` resolves it: the socket
 * peer under `'peer'`, where every client behind a proxy shares the proxy's bucket, and `req.ip`
 * under `'trusted-proxy'`. An IPv6 address is counted per /64. A limit a service applies per
 * account, such as the hourly cap per inviter (`workspace-invitation-limits.ts`), is not here.
 *
 * This layer provides IP-based rate limiting. Email-based brute-force protection
 * (tracking failed login attempts per email) is always active independently via
 * `BruteForceService` and does not depend on `ThrottlerModule`.
 *
 * @example
 * ```typescript
 * // Host application setup
 * ThrottlerModule.forRoot([{ ttl: 60_000, limit: 100 }])
 *
 * // In a controller
 * @Throttle(AUTH_THROTTLE_CONFIGS.login)
 * @Post('login')
 * async login(@Body() dto: LoginDto) { ... }
 * ```
 *
 * @layer Constants
 */
export const AUTH_THROTTLE_CONFIGS = {
  /** POST /auth/login — 5 requests per minute per IP. Protects against brute-force by IP. */
  login: { default: { limit: 5, ttl: 60_000 } },

  /** POST /auth/register — 10 requests per hour per IP. Protects against mass account creation. */
  register: { default: { limit: 10, ttl: 3_600_000 } },

  /** POST /auth/refresh — 10 requests per minute per IP. */
  refresh: { default: { limit: 10, ttl: 60_000 } },

  /**
   * POST /auth/logout — 20 requests per minute per IP.
   *
   * The route is public: it has to be, or a user whose 15-minute access token expired could
   * not sign out and the refresh session would live out its full week on a device they had
   * just abandoned. Public and unlimited is a different thing, though — each call costs a
   * SHA-256 and several Redis round trips, and nothing about the caller is known. The ceiling
   * is deliberately loose: a browser with several tabs can legitimately fire a handful at
   * once, and being rate-limited out of signing out would be its own security problem.
   */
  logout: { default: { limit: 20, ttl: 60_000 } },

  /**
   * POST /auth/ws-ticket — 20 requests per minute per IP.
   *
   * Authenticated, but every call writes a fresh single-use ticket key to Redis, so an
   * authenticated caller could otherwise mint them without bound. A reconnecting client needs
   * only one per socket; 20 covers a flapping connection without covering a loop.
   */
  wsTicket: { default: { limit: 20, ttl: 60_000 } },

  /** POST /auth/password/forgot-password — 3 requests per 5 minutes per IP. */
  forgotPassword: { default: { limit: 3, ttl: 300_000 } },

  /** POST /auth/password/reset-password — 3 requests per 5 minutes per IP. */
  resetPassword: { default: { limit: 3, ttl: 300_000 } },

  /**
   * POST /auth/password/change — 5 requests per minute per IP.
   *
   * Authenticated, so the caller is already known — but each call spends a scrypt verification
   * of the current password plus a scrypt derivation of the new one, which is the most
   * expensive pair of operations in the library. The ceiling is the same as `login`'s for the
   * same reason: it is a password-guessing surface, just one that needs a live session first.
   */
  changePassword: { default: { limit: 5, ttl: 60_000 } },

  /**
   * POST /auth/password/set — 5 requests per minute per IP.
   *
   * Each call spends a scrypt derivation, and the account has no password to guess, so the
   * ceiling only bounds the cost; it matches `changePassword`.
   */
  setPassword: { default: { limit: 5, ttl: 60_000 } },

  /**
   * POST /auth/password/verify-otp — 3 requests per 5 minutes per IP.
   * More restrictive than the internal 5-attempt-per-OTP application limit,
   * providing an earlier IP-level block before the app-level lockout triggers.
   */
  verifyOtp: { default: { limit: 3, ttl: 300_000 } },

  /** POST /auth/mfa/setup — 5 requests per minute per IP. */
  mfaSetup: { default: { limit: 5, ttl: 60_000 } },

  /** POST /auth/mfa/verify-enable — 5 requests per minute per IP. */
  mfaVerifyEnable: { default: { limit: 5, ttl: 60_000 } },

  /**
   * POST /auth/mfa/challenge — 5 requests per minute per IP.
   *
   * Aligned with `login` and `platformLogin` (5/60s). The per-user brute-force
   * counter in `BruteForceService` is the primary defence; the IP throttle provides
   * a complementary layer against distributed single-account attacks. Using 10/min
   * (the previous value) would give an attacker twice the headroom per IP window.
   */
  mfaChallenge: { default: { limit: 5, ttl: 60_000 } },

  /** POST /auth/mfa/disable — 3 requests per 5 minutes per IP. */
  mfaDisable: { default: { limit: 3, ttl: 300_000 } },

  /** POST /auth/platform/login — 5 requests per minute per IP. */
  platformLogin: { default: { limit: 5, ttl: 60_000 } },

  /** POST /auth/verify-email — 5 requests per minute per IP. */
  verifyEmail: { default: { limit: 5, ttl: 60_000 } },

  /** POST /auth/resend-verification — 3 requests per 5 minutes per IP. */
  resendVerification: { default: { limit: 3, ttl: 300_000 } },

  /** POST /auth/password/resend-otp — 3 requests per 5 minutes per IP. */
  resendPasswordOtp: { default: { limit: 3, ttl: 300_000 } },

  /** POST /auth/invitations — 10 requests per hour per IP. Prevents email abuse and invitation flooding. */
  invitationCreate: { default: { limit: 10, ttl: 3_600_000 } },

  /** POST /auth/invitations/accept — 5 requests per minute per IP. */
  invitationAccept: { default: { limit: 5, ttl: 60_000 } },

  /** POST /auth/invitations/revoke — 10 requests per hour per IP, matching the mint. */
  invitationRevoke: { default: { limit: 10, ttl: 3_600_000 } },

  /**
   * POST /auth/email/change — 3 requests per 5 minutes per IP.
   *
   * Matches the reset-email limits: the request sends mail to an address the caller supplies,
   * so an unbounded one is a way to make the deployment send mail on demand.
   */
  emailChangeRequest: { default: { limit: 3, ttl: 300_000 } },

  /** POST /auth/email/change/confirm — 5 requests per minute per IP. */
  emailChangeConfirm: { default: { limit: 5, ttl: 60_000 } },

  /**
   * POST /auth/account/delete — 3 requests per 5 minutes per IP.
   *
   * The route re-proves the password, so it is a guessing door like the other re-proof routes;
   * an owner deletes an account once.
   */
  accountDeletion: { default: { limit: 3, ttl: 300_000 } },

  /**
   * POST /auth/account/delete/cancel — 5 requests per minute per IP.
   *
   * The route is public and checks a password, so it is a guessing door like sign-in and carries
   * the same limit; the account's own lockout counts on top of it.
   */
  accountDeletionCancel: { default: { limit: 5, ttl: 60_000 } },

  /** GET /auth/account/deletion — 30 requests per minute per IP. A read an account screen makes on mount. */
  accountDeletionStatus: { default: { limit: 30, ttl: 60_000 } },

  /** GET /auth/email/change — 30 requests per minute per IP. A read an account screen makes on mount. */
  emailChangePending: { default: { limit: 30, ttl: 60_000 } },

  /** DELETE /auth/email/change — 10 requests per minute per IP. Withdrawing a pending change is rare and removes access. */
  emailChangeCancel: { default: { limit: 10, ttl: 60_000 } },

  /** PATCH /auth/me — 10 requests per minute per IP. A rename is rare and writes the account row. */
  profileUpdate: { default: { limit: 10, ttl: 60_000 } },

  /** GET /auth/capabilities — 60 requests per minute per IP. A cacheable read of one fixed value. */
  capabilities: { default: { limit: 60, ttl: 60_000 } },

  /** GET /auth/tenants/probe — 20 requests per minute per IP. Each miss in the cache asks the registry. */
  tenantProbe: { default: { limit: 20, ttl: 60_000 } },

  /** GET /auth/sessions — 30 requests per minute per IP. */
  listSessions: { default: { limit: 30, ttl: 60_000 } },

  /** DELETE /auth/sessions/:id — 10 requests per minute per IP. */
  revokeSession: { default: { limit: 10, ttl: 60_000 } },

  /** POST /auth/sessions/revoke-all — 5 requests per minute per IP. */
  revokeAllSessions: { default: { limit: 5, ttl: 60_000 } },

  /**
   * GET /auth/oauth/:provider — 10 requests per minute per IP.
   *
   * Each successful OAuth flow requires one initiate + one callback (= two requests).
   * Capping initiate at 10 ensures the effective login-round-trips-per-minute stays at
   * ≤ 5 — matching the `login` and `platformLogin` limits for consistent brute-force
   * protection across all login paths.
   */
  oauthInitiate: { default: { limit: 10, ttl: 60_000 } },

  /**
   * GET /auth/oauth/:provider/callback — 10 requests per minute per IP.
   * Matches `oauthInitiate` to prevent callback-only flooding attacks.
   */
  oauthCallback: { default: { limit: 10, ttl: 60_000 } },

  /**
   * GET /auth/oauth/handoff — 10 requests per minute per IP. Each request redeems one single-use code, and a
   * browser makes one per sign-in, so the limit leaves room for a retry while capping a guess of codes.
   */
  oauthHandoff: { default: { limit: 10, ttl: 60_000 } },

  /**
   * POST /auth/oauth/:provider/token — 5 requests per minute per IP. One request is a whole native
   * sign-in, so it carries the `login` limit, and each one may cost a signature check.
   */
  oauthIdToken: { default: { limit: 5, ttl: 60_000 } },
  oauthIdTokenNonce: { default: { limit: 10, ttl: 60_000 } },

  /** GET /workspaces — 30 requests per minute per IP. A workspace switcher reads it on load. */
  workspaceList: { default: { limit: 30, ttl: 60_000 } },

  /** GET /workspaces/:workspaceId/access — 60 requests per minute per IP. SSR calls it per page. */
  workspaceAccess: { default: { limit: 60, ttl: 60_000 } },

  /** POST /workspaces/:workspaceId/switch — 20 requests per minute per IP. */
  workspaceSwitch: { default: { limit: 20, ttl: 60_000 } },

  /** GET /workspaces/:workspaceId/members — 30 requests per minute per IP. */
  workspaceMembers: { default: { limit: 30, ttl: 60_000 } },

  /** GET /workspaces/:workspaceId/audit — 30 requests per minute per IP. */
  workspaceAudit: { default: { limit: 30, ttl: 60_000 } },

  /** POST /workspaces — 10 requests per hour per IP. Each one can create a workspace and its owner. */
  workspaceCreate: { default: { limit: 10, ttl: 3_600_000 } },

  /** PATCH /workspaces/:workspaceId — 20 requests per minute per IP. */
  workspaceRename: { default: { limit: 20, ttl: 60_000 } },

  /**
   * POST /workspaces/:workspaceId/schedule-deletion — 5 requests per 5 minutes per IP. The route
   * checks a password, so it is limited like the other routes that do.
   */
  workspaceScheduleDeletion: { default: { limit: 5, ttl: 300_000 } },

  /** POST /workspaces/:workspaceId/restore — 5 requests per 5 minutes per IP. */
  workspaceRestore: { default: { limit: 5, ttl: 300_000 } },

  /** PATCH /workspaces/:workspaceId/members/:userId — 20 requests per minute per IP. */
  workspaceChangeRole: { default: { limit: 20, ttl: 60_000 } },

  /** DELETE /workspaces/:workspaceId/members/:userId — 20 requests per minute per IP. */
  workspaceRemoveMember: { default: { limit: 20, ttl: 60_000 } },

  /** POST /workspaces/:workspaceId/leave — 10 requests per minute per IP. */
  workspaceLeave: { default: { limit: 10, ttl: 60_000 } },

  /**
   * POST /workspaces/:workspaceId/transfer-ownership — 3 requests per 5 minutes per IP. The route
   * checks a password, and a hand-over is rare.
   */
  workspaceTransferOwnership: { default: { limit: 3, ttl: 300_000 } },

  /** POST /workspaces/:workspaceId/invitations — 30 requests per hour per IP. Each one mails a token. */
  workspaceInvite: { default: { limit: 30, ttl: 3_600_000 } },

  /** GET /workspaces/:workspaceId/invitations — 30 requests per minute per IP. */
  workspaceInvitations: { default: { limit: 30, ttl: 60_000 } },

  /** POST /workspaces/:workspaceId/invitations/resend — 10 requests per 5 minutes per IP. */
  workspaceInvitationResend: { default: { limit: 10, ttl: 300_000 } },

  /** POST /workspaces/:workspaceId/invitations/revoke — 20 requests per minute per IP. */
  workspaceInvitationRevoke: { default: { limit: 20, ttl: 60_000 } },

  /** POST /workspaces/invitations/preview — 20 requests per minute per IP. Public, so it is metered tightly. */
  workspaceInvitationPreview: { default: { limit: 20, ttl: 60_000 } },

  /** POST /workspaces/invitations/accept — 10 requests per minute per IP. */
  workspaceInvitationAccept: { default: { limit: 10, ttl: 60_000 } },

  /**
   * POST /workspaces/invitations/accept-signup — 5 requests per minute per IP. Public, and each
   * request can drive a password key derivation and a breach lookup.
   */
  workspaceInvitationAcceptSignup: { default: { limit: 5, ttl: 60_000 } }
} as const
