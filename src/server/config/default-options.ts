/**
 * Default configuration values for @bymax-one/nest-auth.
 *
 * These defaults are merged with the consumer-supplied options by `resolveOptions()`.
 * All values here are secure production defaults — changing them requires understanding
 * the security implications documented in the JSDoc of each field in
 * `BymaxAuthModuleOptions`.
 *
 * @layer Config
 */

/**
 * Default values for every optional configuration group.
 *
 * Grouped identically to `BymaxAuthModuleOptions` so that `resolveOptions()` can
 * do a shallow per-group spread: `{ ...DEFAULT_OPTIONS.jwt, ...userOptions.jwt }`.
 *
 * @remarks
 * Do NOT use `JSON.parse(JSON.stringify(...))` to clone this object — function-valued
 * properties (`maxSessionsResolver`, `tenantIdResolver`, `resolveDomains`) would be
 * lost. Always spread or shallow-copy per group.
 */
export const DEFAULT_OPTIONS = {
  jwt: {
    accessExpiresIn: '15m',
    // accessCookieMaxAgeMs must be kept consistent with accessExpiresIn (900 s = 900_000 ms).
    // If you shorten accessExpiresIn, reduce accessCookieMaxAgeMs by the same ratio to avoid
    // browser cookies outliving the JWT exp claim.
    accessCookieMaxAgeMs: 900_000,
    refreshExpiresInDays: 7,
    // 30 days, because NIST SP 800-63B-4 §3 makes a definite reauthentication timeout a SHALL
    // and puts it at no more than 30 days for AAL1. `refreshExpiresInDays` bounds one token,
    // not the login: a client rotating every 15 minutes renews it forever, so without a cap a
    // refresh token stolen once converts into permanent access — reuse detection only fires if
    // the legitimate client also replays, which it never will once the victim has stopped using
    // that device. Set to 0 to disable. Held equal to rust-auth's default.
    absoluteSessionLifetimeDays: 30,
    algorithm: 'HS256' as const,
    // Security trade-off: 30 s grace window allows token rotation under slow mobile networks.
    // It also extends the replay window for a stolen refresh token by 30 s beyond expiry.
    // Do not increase this value without a documented justification.
    refreshGraceWindowSeconds: 30
  },

  password: {
    // 15, because NIST SP 800-63B-4 §3.1.1.1 requires 15 characters for a password used as a
    // SINGLE factor and permits 8 only when it is part of multi-factor authentication. MFA here
    // is opt-in per user, so the default deployment is single-factor and 15 is the number that
    // applies. A deployment that makes MFA mandatory can lower this to 8, which is the floor the
    // DTOs enforce structurally. The KDF cost sets the price of one guess; this sets how many
    // guesses there are, and only the second is what an offline attacker actually runs out of.
    minLength: 15,
    costFactor: 131_072,
    blockSize: 8,
    parallelization: 1,
    // Empty: the default checker ships its own bases, and this is where a deployment adds the
    // context-specific words ASVS v5 §6.2.11 asks for — its product, company and domain names,
    // which no general corpus contains and which its users reach for first.
    blocklist: [] as readonly string[]
  },

  tokenDelivery: 'cookie' as const,

  cookies: {
    accessTokenName: 'access_token',
    refreshTokenName: 'refresh_token',
    sessionSignalName: 'has_session',
    refreshCookiePath: '/auth',
    // Default scopes the OAuth-MFA temp cookie to the lib's own `/auth/mfa`
    // tree. Consumers using `app.setGlobalPrefix(...)` MUST override this
    // explicitly (e.g. `'/api/auth/mfa'`) — the lib cannot observe the
    // global prefix at module construction time, and a mismatched path
    // makes the browser silently drop the cookie per RFC 6265 prefix-match.
    mfaTempCookiePath: '/auth/mfa',
    // 'lax' matches Chromium's default for cookies that omit SameSite. It
    // delivers auth cookies on top-level cross-site GET navigations — the
    // case that makes OAuth redirects (Google → callback → dashboard) work
    // without dropping the freshly-issued session on the first hop. Consumers
    // that want the stricter posture can override via `cookies.sameSite`.
    sameSite: 'lax' as const,

    // Empty by default: under the default `sameSite: 'lax'` the browser never sends the
    // session cookie cross-site, so there is no cross-origin caller to authorize. A
    // deployment that opts into `sameSite: 'none'` has to name its origins.
    trustedOrigins: [] as string[]
  },

  rateLimit: {
    // On by default: the numbers existed before this and did nothing unless the host wired a
    // throttler, which is the kind of default that reads as protection and is not.
    enabled: true,
    // Off: the answer is per application, through the external-limiter port.
    writeExternalMarker: false
    // No default for `clientIpSource`, deliberately — see `validateClientIpSource`. Neither
    // value is safe in the wrong deployment shape and neither failure is visible at runtime,
    // so the deployment states it and a deployment that has not thought about it fails at
    // startup.
  },
  mfa: {
    recoveryCodeCount: 8,
    totpWindow: 1
  },

  sessions: {
    enabled: false,
    defaultMaxSessions: 5
  },

  bruteForce: {
    // 5 attempts per 15-minute window aligns with the IP-level throttle default (5/min).
    // Raising this above 5 meaningfully increases the credential brute-force window.
    maxAttempts: 5,
    windowSeconds: 900
  },

  passwordReset: {
    method: 'token' as const,
    // 600 s (10 min) aligns with OWASP guidance for time-sensitive credential
    // recovery tokens. Consumers who need a longer window (e.g. invitation-style
    // onboarding) can raise this to up to 1800 s (30 min); values beyond that
    // meaningfully widen the window for stolen-email replay.
    tokenTtlSeconds: 600,
    otpTtlSeconds: 600,
    otpLength: 6
  },

  emailVerification: {
    // Default true — secure by default. Applications that allow unverified addresses
    // must opt out explicitly via emailVerification.required: false.
    required: true,
    otpTtlSeconds: 600
  },

  platform: {
    enabled: false,
    // Bearer delivery is the default; cookie delivery is opt-in.
    tokenDelivery: 'bearer' as const,
    mfa: 'optional' as const,
    checkStatus: true,
    // Empty by default; cookie mode refuses to boot with it empty.
    trustedOrigins: [] as string[],
    cookies: {
      accessTokenName: 'platform_access_token',
      refreshTokenName: 'platform_refresh_token',
      accessCookiePath: '/',
      // The two paths below are the defaults for the default route prefix; the resolver rebuilds
      // them from `routePrefix` when the host changes it and sets no path of its own.
      refreshCookiePath: '/auth/platform',
      mfaTempCookiePath: '/auth/platform/mfa'
    }
  },

  emailChange: {
    // 1 h — long enough for someone who just asked for the change to reach their new mailbox,
    // short enough that a link pointing at the account's recovery credential is not sitting
    // around for a day. Rate limiting bounds how many can be alive at once.
    tokenTtlSeconds: 3_600
  },
  invitations: {
    enabled: false,
    // 48 h (172_800 s) — limits the window during which a forwarded or leaked invitation
    // link can be accepted by an unintended recipient. Do not increase beyond 7 days.
    tokenTtlSeconds: 172_800
  },

  apiKeys: {
    enabled: false,
    // Placeholders: validation requires a real pepper and vocabulary before `enabled` can be
    // true, so these values are never used to hash or admit anything.
    pepper: '',
    scopes: [],
    header: 'x-api-key',
    prefix: 'bak',
    lastUsedFlushSeconds: 60,
    auditMode: 'best-effort',
    installationScopes: [],
    maxActivePerTenant: null
  },

  controllers: {
    // auth and passwordReset are opt-out (enabled by default).
    // All other controllers are opt-in (disabled by default) — they require
    // explicit feature configuration before they can be safely enabled.
    // These defaults only affect the resolved options object exposed via
    // BYMAX_AUTH_OPTIONS; the module's feature flags are read from
    // AuthModuleAsyncOptions.controllers directly, not from resolved options.
    auth: true,
    mfa: false,
    passwordReset: true,
    sessions: false,
    platform: false,
    oauth: false,
    invitations: false,
    emailChange: false,
    workspaces: false,
    workspaceInvitations: false,
    accountDeletion: false,
    profile: false,
    capabilities: false,
    tenantProbe: false
  },

  blockedStatuses: ['BANNED', 'INACTIVE', 'SUSPENDED'],

  redisNamespace: 'auth',

  routePrefix: 'auth',

  // Security trade-off: a 60 s cache TTL means a banned/suspended user can continue
  // making authenticated requests for up to 60 s after a status change in the database.
  // Lowering this value reduces revocation latency but increases Redis read pressure.
  userStatusCacheTtlSeconds: 60,

  openapi: { errorBodies: 'nested' as const }
} as const
