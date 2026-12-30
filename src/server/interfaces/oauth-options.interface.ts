/**
 * @fileoverview The `oauth` group of the module options: provider configuration and the redirects
 * that follow a callback.
 *
 * @layer Interface
 */

/**
 * The central OAuth callback: one host receives every provider's redirect, and the browser is handed to the host it
 * started on, which opens the session there.
 *
 * Needs `tokenDelivery` `'cookie'` or `'both'`, a `callbackUrl` with the same host on every provider, and redirect
 * addresses that are paths (one leading `/`) when they are set.
 */
export interface OAuthCentralCallbackOptions {
  /** Turns the mode on. Defaults to `false`. */
  enabled?: boolean
  /**
   * The hosts a sign-in may start on and be handed back to: an exact host with an optional port, or one leading
   * wildcard label (`*.example.com` matches exactly one label: not `example.com`, not `a.b.example.com`).
   * Ports are compared as the origin has them, and the scheme is the one the server redirects to (from
   * `req.protocol`, which follows `trust proxy`): `a.example.com:443` also allows `a.example.com` over https, and
   * an entry without a port allows only the scheme's default port.
   *
   * A wildcard over a single-label host (`*.com`) is refused at boot, except `*.localhost`. A wildcard is safe
   * only over a domain whose every subdomain you control: over a shared suffix such as `co.uk` or `vercel.app`
   * it admits other people's hosts, and the code cannot tell without a list of suffixes.
   *
   * Every allowed host, listed or admitted by {@link isAllowedHost}, can start a flow through this backend and so
   * knows its `oauth_state` value: the cookie check at the handoff stops other browsers, not the host that
   * started the flow. Allow only hosts whose traffic reaches your own deployment and nobody else's server (a
   * custom domain only while its DNS points to you), and in a multi-tenant app set a `tenantIdResolver` that reads
   * the host, which confines a flow to the tenant of the host it started on. With a `registryTenantResolver`, a
   * domain a tenant lists in the registry is admitted too, on the default port of the scheme only, so list it
   * there only while its DNS points to your deployment.
   */
  allowedHosts?: readonly string[]
  /**
   * Decides a host `allowedHosts` does not hold. Called with the normalised host and port as written (`host[:port]`)
   * and only after the list missed; a throw, a rejection or a value other than `true` is a refusal, and the
   * refusal is logged without the host or the error. When it is given, its answer is final: the registry is not asked
   * about a host it refuses. A host it admits has the same reach as a listed one: see {@link allowedHosts}.
   */
  isAllowedHost?: (host: string) => boolean | Promise<boolean>
  /** How long a handoff code lives, in seconds: an integer from 10 to 120. Defaults to 60. */
  handoffTtlSeconds?: number
  /**
   * The whole public path of the handoff route on the originating hosts, which the browser is sent to with the
   * one-time code. It must be a path with one leading `/`, no `//` anywhere in it (the router answers `404` to an
   * empty segment), no query and no fragment, and end in `/oauth/handoff`.
   * Defaults to `/<routePrefix>/oauth/handoff`, which is right only when the app mounts the library at exactly
   * `/<routePrefix>`.
   *
   * The library never applies `routePrefix`: the host mounts the controllers, and the library cannot see where.
   * With `app.setGlobalPrefix('api')` alone the path is `'/api/oauth/handoff'`; `'/api/auth/oauth/handoff'` is for a
   * mount at `api/auth`. Boot refuses the cases it can see: with this unset, a provider `callbackUrl` whose path
   * contains `//`, or ends in `/oauth/<provider>/callback` with a mount before it that is not exactly
   * `/<routePrefix>`. Nothing is derived from the `callbackUrl`, because a proxy may mount the central host
   * differently from the originating hosts.
   */
  handoffPath?: string
}

/** The ID-token audiences, shared by both forms of {@link OAuthOptions.google}. */
interface GoogleIdTokenAudiences {
  /**
   * The client IDs whose Google ID tokens `POST oauth/google/token` accepts: the `aud` of every token must be one
   * of them (an exact match, and every audience of a token with several). Typically the iOS and Android client
   * IDs of the app, and the web client ID when the app requests a server audience. Without it the native route
   * answers `401 auth.oauth_failed` for Google.
   *
   * @example
   * ```typescript
   * idTokenAudiences: ['1234-ios.apps.googleusercontent.com', '1234-android.apps.googleusercontent.com']
   * ```
   */
  idTokenAudiences?: string[]
}

/** Google with the browser redirect flow: all three credentials, and the ID-token audiences when native apps sign in too. */
interface GoogleRedirectOptions extends GoogleIdTokenAudiences {
  /** Google OAuth client ID from Google Cloud Console. */
  clientId: string
  /**
   * Google OAuth client secret from Google Cloud Console.
   * @remarks Never log this value. Treat with the same care as `jwt.secret`.
   * The consuming `resolveOptions()` implementation must redact this field
   * before any diagnostic logging.
   */
  clientSecret: string
  /** Absolute URL for the OAuth callback (must match Google Console configuration). */
  callbackUrl: string
  /**
   * OAuth scopes to request from Google.
   * Defaults to `['openid', 'email', 'profile']` when not specified.
   *
   * @example
   * ```typescript
   * scope: ['openid', 'email', 'profile', 'https://www.googleapis.com/auth/calendar.readonly']
   * ```
   */
  scope?: string[]
}

/** Google by ID token alone: no redirect credentials, so no redirect flow, and no scope to request. */
interface GoogleIdTokenOnlyOptions extends Required<GoogleIdTokenAudiences> {
  clientId?: never
  clientSecret?: never
  callbackUrl?: never
  scope?: never
}

/** Options for OAuth sign-in. See {@link BymaxAuthModuleOptions.oauth}. */
export interface OAuthOptions {
  /**
   * The central callback mode: every provider redirects to one host, which hands the browser to the host the
   * sign-in started on. Off unless `centralCallback.enabled` is `true`.
   */
  centralCallback?: OAuthCentralCallbackOptions

  /**
   * URL the browser is redirected to after a successful OAuth callback.
   *
   * When set, the OAuth callback endpoint issues a `302` to this URL after
   * delivering tokens (cookies are still set via the same response). When
   * omitted, the callback returns a JSON body — appropriate for API/SPA
   * consumers that XHR/fetch the callback URL, but it leaves browser users
   * staring at a JSON page. Set this for any consumer where the OAuth flow
   * is initiated by a full-page browser navigation.
   *
   * Requires `tokenDelivery: 'cookie'` or `'both'` — bearer-only delivery is
   * incompatible with a redirect because the access token would be discarded
   * in the redirect response body. The module throws at startup if the
   * combination is misconfigured.
   *
   * In production (`options.environment === 'production'`, the default), the URL must use HTTPS or
   * be a relative path (starts with `/`) — same posture as `callbackUrl`.
   *
   * @throws {Error} When the value fails validation at module initialisation.
   *
   * @example
   * ```typescript
   * successRedirectUrl: 'https://app.example.com/dashboard'
   * // or, for same-origin deployments:
   * successRedirectUrl: '/dashboard'
   * ```
   */
  successRedirectUrl?: string

  /**
   * URL the browser is redirected to when an OAuth callback completes for
   * an MFA-enabled user — BEFORE any session tokens are issued.
   *
   * Resolves a critical UX gap for the OAuth + MFA combination: today, an
   * MFA-enabled user who signs in via OAuth would receive session cookies
   * with `mfaVerified: false`, which the global `MfaRequiredGuard` rejects
   * on every subsequent request — leaving the user locked out with no
   * surfaced path forward. With this option set, the lib instead plants a
   * short-lived `mfa_temp_token` HttpOnly cookie (Path scoped to the MFA
   * challenge endpoint, 5-minute TTL matching the underlying JWT) and
   * redirects the browser to the
   * configured URL where the consumer collects the TOTP/recovery code and
   * POSTs to `/auth/mfa/challenge` to complete the flow.
   *
   * When omitted, the callback returns a JSON body
   * `{ mfaRequired: true, mfaTempToken }` instead — appropriate for SPA
   * consumers that drive the redirect client-side.
   *
   * Same security posture as `successRedirectUrl`: must be a non-empty
   * string, and in production it must use HTTPS or be a same-origin path
   * (`/...`). Independent of `tokenDelivery` because the MFA temp token
   * always travels via the dedicated cookie/JSON channel — bearer mode is
   * accepted here.
   *
   * @example
   * ```typescript
   * mfaRedirectUrl: 'https://app.example.com/auth/mfa-challenge'
   * // or, for same-origin deployments:
   * mfaRedirectUrl: '/auth/mfa-challenge'
   * ```
   */
  mfaRedirectUrl?: string

  /**
   * URL the browser is redirected to when an OAuth callback fails with an
   * `AuthException` (e.g. invalid state, plugin error, hook rejected).
   *
   * Symmetric polish for `successRedirectUrl`: today, an OAuth failure
   * propagates as a raw JSON 401/500 response, which leaves browser users
   * looking at machine-readable output instead of a friendly error page.
   * When set, the controller redirects to the configured URL and appends
   * `?error=<code>` (e.g. `?error=oauth_failed`) so the destination page
   * can branch on the failure reason. Existing query parameters on the URL
   * are preserved (uses the `URL` constructor).
   *
   * Only `AuthException` errors trigger the redirect — unexpected
   * exceptions (programmer errors, infrastructure failures) propagate so
   * they are surfaced to monitoring instead of silently swallowed.
   *
   * Same security posture as `successRedirectUrl`: must be a non-empty
   * string, and in production it must use HTTPS or be a same-origin path.
   *
   * @example
   * ```typescript
   * errorRedirectUrl: 'https://app.example.com/auth/error'
   * // or, for same-origin deployments:
   * errorRedirectUrl: '/auth/error'
   * ```
   */
  errorRedirectUrl?: string

  /**
   * Google sign-in. Either the browser redirect flow (all three of `clientId`, `clientSecret` and
   * `callbackUrl`, with `idTokenAudiences` optional besides them) or the ID-token route alone (`idTokenAudiences`
   * with none of the three keys in the block). An unused credential is left out, never passed as `undefined`.
   * One or two of the three credentials, or a group with neither the credentials nor audiences, stops the boot.
   * Without the credentials `GET oauth/google` and its callback answer as they do for any provider that is not configured.
   */
  google?: GoogleRedirectOptions | GoogleIdTokenOnlyOptions

  /**
   * Sign in with Apple, by ID token only: `POST oauth/apple/token` verifies the identity token a native app got
   * from Apple. There is no redirect flow for Apple.
   */
  apple?: {
    /**
     * The audiences accepted: the app's bundle ID, and the Services ID when a web client also signs in. Required,
     * at least one.
     */
    audiences: string[]
  }

  /**
   * The oldest ID token `POST oauth/:provider/token` accepts, measured from its `iat`, in seconds. A token older
   * than this is refused even while its `exp` is in the future, which narrows the window in which a leaked token
   * can be replayed (the library keeps no record of the tokens it accepted). Clock skew of 60 seconds is tolerated
   * on `exp`, `nbf` and `iat`. An integer from 60 to 3600; defaults to 600 (10 minutes).
   */
  idTokenMaxAgeSeconds?: number

  /**
   * Who chooses the nonce of a native sign-in. `'server'` (the default): the app asks
   * `POST oauth/:provider/nonce` for a one-time nonce, hashes it into the request to the provider as the SDK
   * requires, and the sign-in is accepted only with a nonce the server issued for that provider and tenant and has
   * not yet seen. `'client'`: the app chooses its own nonce and the library only compares it with the token's claim,
   * which leaves a replay of a captured token and nonce inside `idTokenMaxAgeSeconds` accepted.
   */
  idTokenNonce?: 'server' | 'client'
}
