/**
 * `createSilentRefreshHandler` — factory for the GET
 * `/api/auth/silent-refresh` route handler.
 *
 * The proxy sends the browser here when it detects a missing or
 * expired access token but a surviving `has_session` cookie. The
 * handler forwards the incoming cookies to the upstream NestJS
 * `POST /auth/refresh` endpoint and, on success, redirects the
 * browser back to the original destination with the refreshed
 * `Set-Cookie` headers attached. When the upstream refuses the refresh
 * it redirects to the configured `loginPath` with `reason=expired` and clears the three
 * auth cookies so the proxy's next pass sees a fully logged-out
 * state. When the upstream could not answer (a failed request, 429 or 5xx) the session is
 * left as it is.
 *
 * Critical concerns handled here:
 *
 *   - **Open-redirect defence.** The `redirect` query parameter is
 *     attacker-controlled (it arrives from a URL the browser was
 *     pointed at). The handler rejects values that do not start with
 *     `/`, that begin with `//` (protocol-relative URLs), or that
 *     embed CR/LF/NUL/backslash; it then resolves the value against
 *     the request's origin and rejects anything whose origin drifts.
 *     Everything suspicious falls back to `loginPath`.
 *   - **`Set-Cookie` deduplication.** Multi-domain white-label
 *     deployments may receive multiple `Set-Cookie` headers for the
 *     same cookie name. `dedupeSetCookieHeaders` collapses them by
 *     `(name, domain)` — last writer wins.
 *   - **Legacy runtime support.** `getSetCookieHeaders` transparently
 *     falls back to parsing a single comma-joined `Set-Cookie`
 *     header on Node < 18.14.
 *   - **CDN cache poisoning.** Every redirect, and the page served
 *     with `serializeTabRefresh`, set `Cache-Control: no-store, no-cache`;
 *     the static script sets `no-cache`. Intermediate caches
 *     cannot replay a stale answer.
 *   - **Empty refresh response.** A 2xx response with no `Set-Cookie`
 *     header is treated as a failure; otherwise the proxy would
 *     redirect back into an identical refresh attempt, producing a
 *     silent retry loop.
 *
 * Consumer obligations documented in the factory JSDoc below:
 *
 *   - **Rate limiting.** A redirect makes one upstream `POST` per
 *     inbound `GET`; a page served with `serializeTabRefresh` makes
 *     none itself. Apply route-level rate limiting in the consumer
 *     app to prevent DoS amplification. With the option on, a limit
 *     on this route counts the page, the script and the plain request
 *     of one navigation separately.
 *   - **Host-header trust.** No longer an obligation for this
 *     handler's redirects: the `Location` it emits is relative, so
 *     the browser resolves it against the URL it actually requested
 *     and a forged `Host` has no destination to choose. The request
 *     origin is still derived from `Host`, but only to REJECT a
 *     cross-origin `?redirect=` — a comparison, not a destination,
 *     where the worst a forged value buys is admitting a path that
 *     lands on the real app anyway.
 *   - **`apiBase`.** Always points to your OWN NestJS backend — all
 *     incoming cookies are forwarded there.
 *
 * Edge-Runtime-safe: uses only `fetch`, `URL`, and the standard
 * Headers API.
 */

import type { NextRequest, NextResponse } from 'next/server.js'

import { AUTH_PROXY_ROUTES } from '@bymax-one/nest-auth/shared'

import {
  assertValidApiBase,
  assertValidUpstreamPath,
  buildRefreshUrl
} from './helpers/buildRefreshUrl'
import { dedupeSetCookieHeaders, getSetCookieHeaders } from './helpers/dedupeSetCookieHeaders'
import {
  canLeaveSessionIntact,
  leavesSessionIntact,
  readLibraryErrorCode
} from './helpers/refreshRefusal'
import {
  assertSafeCookieDomain,
  assertSafeCookieName,
  assertSafeCookiePath,
  isCrossSiteRequest,
  isSafeSameOriginPath,
  serializeClearCookie
} from './helpers/routeHandlerUtils'
import { REFRESH_ATTEMPT_PARAM, SPENT_REFRESH_ATTEMPTS } from './internal/constants'
import { redirectToPath, withQueryParam } from './internal/redirectToPath'
import { makeLockedPage } from './internal/refreshLockPage'

/** Default cookie path used when clearing the refresh-token cookie on failure. */
const DEFAULT_REFRESH_COOKIE_PATH = '/api/auth'

/**
 * Configuration contract for {@link createSilentRefreshHandler}.
 */
export interface SilentRefreshHandlerConfig {
  /**
   * Absolute base URL of the upstream NestJS API (e.g.,
   * `https://api.example.com`). Must NOT include a trailing slash.
   *
   * SECURITY — all cookies on the incoming request are forwarded to
   * this URL. Ensure `apiBase` always points to your OWN NestJS
   * backend; never set it to a third-party host.
   */
  readonly apiBase: string

  /**
   * Pathname of the login page. Used as the fallback destination on
   * refresh failure and on open-redirect rejection. MUST be a
   * same-origin path starting with `/` (not `//`) and MUST NOT
   * contain CR, LF, NUL, or backslash characters.
   */
  readonly loginPath: string

  /**
   * Pathname of the refresh endpoint on the upstream API. Defaults
   * to `/auth/refresh`.
   */
  readonly refreshPath?: string

  /**
   * Cookie names the handler clears when the upstream refuses the refresh. These must
   * match the upstream NestJS auth module's configuration. On
   * a refusal the handler clears:
   *   - `access` at path `/`
   *   - `refresh` at `refreshCookiePath` (default `/api/auth`; see the field's note — it
   *     must match the scope the upstream module planted the cookie with)
   *   - `hasSession` at path `/`
   */
  readonly cookieNames: {
    readonly access: string
    readonly refresh: string
    readonly hasSession: string
  }

  /**
   * Path attribute for the refresh-cookie clear. Defaults to `/api/auth`.
   *
   * **This is not the server's default**, which is `/auth`. It is the value the *proxy*
   * topology needs: the browser addresses the Next.js route, so the cookie must be scoped to
   * the Next.js path, which means the upstream module has to be configured with
   * `cookies.refreshCookiePath: '/api/auth'` to plant it there in the first place — the proxy
   * forwards `Set-Cookie` verbatim and never rewrites `Path`. A deployment that leaves the
   * server on `/auth` must set this to `/auth` too: a browser matches a deletion on name,
   * domain and path, so a mismatch means the clear silently does nothing and the refresh
   * cookie outlives the logout (the session itself is revoked server-side either way).
   */
  readonly refreshCookiePath?: string

  /**
   * The cookie `Domain` the NestJS server planted the session with, when
   * `cookies.resolveDomains` is configured there. Leave unset for the
   * host-only default.
   *
   * A browser matches a deletion on **name, domain AND path** (RFC 6265 §5.3),
   * so a clear that omits `Domain` cannot remove a cookie that carries one — it
   * plants a new host-only cookie and the originals survive.
   */
  readonly cookieDomain?: string

  /**
   * Answer a top-level browser navigation with a small page that refreshes under the same Web
   * Lock the client takes, instead of redirecting at once. Off by default; with it off every
   * response is the plain redirect.
   *
   * Turn it on when the app uses the Next.js adapter: browsers that restore several tabs at once
   * send each of them here with no page script running, so nothing orders their refreshes: the server
   * accepts one more presentation of a consumed token inside its grace window, and the third and
   * later ones are read as a replay. With the page, the tabs queue on one lock and each sends the
   * cookie the previous one received. While the tab that holds the lock is still undecided, one
   * waiting tab presents the same cookie once more inside the grace window, so a lost answer does
   * not leave the queue behind it until the window has run out.
   *
   * Requires the host's `Content-Security-Policy` to allow scripts from `'self'` (the script is
   * served by this same route, as `?script=refresh-lock`) and the client refresh route to be
   * mounted at {@link clientRefreshPath}, and `connect-src` to allow `'self'`, because the page
   * calls `fetch`. A request that is not a document navigation, a browser without Web Locks and a
   * blocked script end at the plain redirect. So does a refresh that is refused or fails, once,
   * unless the extra presentation of another tab succeeds first: the tab then goes to the
   * destination. The page's 60-second deadline applies only when the script does not run. The extra presentation
   * can lose a session the plain lock would have kept, when the server holds the first request
   * longer than the grace window before rotating it; see the README.
   */
  readonly serializeTabRefresh?: {
    /**
     * The `jwt.refreshGraceWindowSeconds` the NestJS server runs with (integer, 0 to 300; the
     * server's default is 30), required: construction throws for anything else. The page uses it
     * to decide when one waiting tab may present the cookie a second time, inside the window;
     * below 3 seconds, or with no usable `localStorage`, it never does.
     */
    readonly graceWindowSeconds: number
  }

  /**
   * Path of the client refresh route, the endpoint whose lock the client takes. Only read when
   * {@link serializeTabRefresh} is on. Defaults to `/api/auth/client-refresh`. It MUST equal the
   * `refreshEndpoint` the browser client is configured with, or the page and the client take
   * different locks and do not exclude each other.
   */
  readonly clientRefreshPath?: string
}

/**
 * Type of the Next.js App Router GET handler returned by the
 * factory. Exported for convenience in tests.
 */
export type SilentRefreshHandler = (request: NextRequest) => Promise<NextResponse>

/**
 * Create a GET handler for `/api/auth/silent-refresh`.
 *
 * The returned handler:
 *   0. Redirects a caller whose `Sec-Fetch-Site` is not `same-origin` or `none` to
 *      `loginPath?reason=expired` with no refresh and no `Set-Cookie`.
 *   1. Resolves a safe `redirect` destination (see open-redirect
 *      defence above).
 *   2. Forwards the incoming cookies to the upstream refresh endpoint.
 *   3. On 2xx with a non-empty `Set-Cookie` payload: emits a 307 to
 *      the destination and propagates the deduplicated cookies.
 *   4. On a failed request or an upstream 429 or 5xx, which say nothing about the session:
 *      keeps every cookie. A destination that carries the retry counter is redirected to
 *      with the counter spent (307); any other goes to `loginPath?reason=expired`.
 *   5. On any other non-2xx, an opaque redirect, or a 2xx with no cookies: emits a
 *      307 to `loginPath?reason=expired` with all three auth cookies
 *      cleared (`Max-Age=0`).
 *
 * @remarks
 * RATE LIMITING — this factory does not rate-limit. Every invocation
 * makes an outbound `POST` to `apiBase`. Apply rate limiting at the
 * Next.js middleware or CDN layer in the consumer app to prevent
 * DoS amplification against the upstream service.
 *
 * @remarks
 * HOST-HEADER TRUST — the handler emits a RELATIVE `Location`, so a
 * forged `Host` cannot choose where the browser goes: the browser
 * resolves the header against the URL it actually requested. The
 * request origin is still read, but only to REJECT a cross-origin
 * `?redirect=`, which is a comparison rather than a destination —
 * the worst a forged `Host` buys there is admitting a path that then
 * lands on the real app anyway. See `redirectToPath`.
 *
 * @throws {Error} When `loginPath` is not a same-origin pathname.
 */
export function createSilentRefreshHandler(
  config: SilentRefreshHandlerConfig
): SilentRefreshHandler {
  if (!isSafeSameOriginPath(config.loginPath)) {
    throw new Error(
      `createSilentRefreshHandler: loginPath "${config.loginPath}" must be a same-origin pathname starting with "/" (not "//") and must not contain CR/LF/NUL/backslash characters.`
    )
  }
  assertValidApiBase(config.apiBase, 'createSilentRefreshHandler')
  assertValidUpstreamPath(config.refreshPath, 'createSilentRefreshHandler', 'refreshPath')
  assertSafeCookieName(
    config.cookieNames.access,
    'createSilentRefreshHandler',
    'cookieNames.access'
  )
  assertSafeCookieName(
    config.cookieNames.refresh,
    'createSilentRefreshHandler',
    'cookieNames.refresh'
  )
  assertSafeCookieName(
    config.cookieNames.hasSession,
    'createSilentRefreshHandler',
    'cookieNames.hasSession'
  )
  const refreshCookiePath = config.refreshCookiePath ?? DEFAULT_REFRESH_COOKIE_PATH
  assertSafeCookiePath(refreshCookiePath, 'createSilentRefreshHandler', 'refreshCookiePath')
  // Optional, so only validated when supplied — but validated for the same reason the name
  // and the path are: it is interpolated into a `Set-Cookie` header verbatim.
  if (config.cookieDomain !== undefined) {
    assertSafeCookieDomain(config.cookieDomain, 'createSilentRefreshHandler', 'cookieDomain')
  }
  const refreshUrl = buildRefreshUrl(config.apiBase, config.refreshPath)
  const lockedPage = makeLockedPage(config.clientRefreshPath, config.serializeTabRefresh)

  return async function silentRefreshHandler(request: NextRequest): Promise<NextResponse> {
    // Refused before anything else, because every refresh the upstream refuses ends in
    // `buildLogoutRedirect`, which writes three `Max-Age=0` cookies. An attacker's
    // `<img src="/api/auth/silent-refresh">` is a cross-site subresource GET: `Lax` withholds
    // the session cookie, the upstream refresh 401s, and the handler answered with the clears.
    // The refusal is a redirect to the login page with no `Set-Cookie`, so a caller causes no
    // refresh and no cookie write and can extract nothing from it. It is not a bare 403 because
    // a real user reaches this branch too: following a link into the app from another site after
    // the access token expired is a navigation the browser marks cross-site on every hop.
    if (isCrossSiteRequest(request)) {
      return buildLoginRedirect(config)
    }

    const origin = request.nextUrl.origin
    const rawDestination = request.nextUrl.searchParams.get('redirect')
    const destination = resolveSafeDestination(rawDestination, origin, config.loginPath)

    const locked = lockedPage?.respond(request, destination)
    if (locked !== undefined) return locked

    return answerRefresh(config, destination, await forwardRefresh(refreshUrl, request))
  }
}

/** What the upstream refresh endpoint said, reduced to what the handler acts on. */
type RefreshOutcome =
  | { readonly kind: 'ok'; readonly setCookies: readonly string[] }
  | { readonly kind: 'transient' }
  | { readonly kind: 'refused' }

/** The response for what the upstream said: the new cookies, a kept session, or a sign-out. */
function answerRefresh(
  config: SilentRefreshHandlerConfig,
  destination: string,
  outcome: RefreshOutcome
): NextResponse {
  if (outcome.kind === 'refused') return buildLogoutRedirect(config)
  if (outcome.kind === 'transient') return buildTransientRedirect(config, destination)
  return buildSuccessRedirect(destination, outcome.setCookies)
}

/** `true` for an upstream status that says nothing about the session: a throttle or a failure. */
function isTransientRefreshStatus(status: number): boolean {
  return status === 429 || status >= 500
}

/**
 * Forward the incoming cookies to the upstream refresh endpoint.
 *
 * @returns `ok` with the `Set-Cookie` headers of a successful refresh; `transient` when the
 *   request failed or the upstream answered 429 or 5xx, or a 403 or 404 whose body carries a
 *   library code that does not end the session (a tenant refusal, a refused origin), none of which
 *   says whether the session is still valid; `refused` for everything else: an opaque redirect,
 *   any other non-2xx answer (a 403 or 404 without a library code included), and a 2xx with no cookies (the browser would keep the stale access cookie and the
 *   proxy would send it straight back here).
 */
async function forwardRefresh(refreshUrl: string, request: NextRequest): Promise<RefreshOutcome> {
  let upstream: Response
  try {
    upstream = await fetch(refreshUrl, {
      method: 'POST',
      headers: {
        cookie: request.headers.get('cookie') ?? '',
        accept: 'application/json'
      },
      // Do not follow redirects automatically — the upstream is expected to answer with the new
      // cookies on 2xx or an auth error on 4xx/5xx; a redirect would indicate misconfiguration and
      // must not be silently followed. Do not change this to `'follow'` without updating the
      // opaque-redirect guard below.
      redirect: 'manual'
    })
  } catch {
    return { kind: 'transient' }
  }
  // `fetch(..., { redirect: 'manual' })` yields an opaque-redirect response with `ok === false`;
  // the explicit check is the load-bearing semantics if `manual` is ever changed to `follow`.
  if (upstream.type === 'opaqueredirect') return { kind: 'refused' }
  if (isTransientRefreshStatus(upstream.status)) return { kind: 'transient' }
  if (!upstream.ok) {
    if (!canLeaveSessionIntact(upstream.status)) return { kind: 'refused' }
    const code = await readLibraryErrorCode(upstream)
    return leavesSessionIntact(upstream.status, code) ? { kind: 'transient' } : { kind: 'refused' }
  }
  const setCookies = getSetCookieHeaders(upstream.headers)
  return setCookies.length === 0 ? { kind: 'refused' } : { kind: 'ok', setCookies }
}

/**
 * Resolve the attacker-controlled `redirect` parameter to a safe
 * same-origin pathname. The function is exported so unit tests can
 * exercise it directly — its correctness is the main defence against
 * open-redirect attacks on this handler.
 *
 * Rules:
 *   1. Missing or empty value → `loginPath`.
 *   2. Does not start with `/` → `loginPath` (would be an absolute
 *      URL or a scheme-relative reference).
 *   3. Starts with `//` → `loginPath` (protocol-relative URL that
 *      would escape the origin).
 *   4. Contains `\\` / `\r` / `\n` / NUL → `loginPath` (defence in
 *      depth against runtime-specific normalisation quirks).
 *   5. After `new URL(candidate, origin)` resolution, the resulting
 *      origin MUST equal the request origin → otherwise `loginPath`.
 *
 * @example
 * ```ts
 * resolveSafeDestination('/dashboard', 'https://app.com', '/login')
 * //  → '/dashboard'
 *
 * resolveSafeDestination('//evil.com', 'https://app.com', '/login')
 * //  → '/login'
 *
 * resolveSafeDestination(null, 'https://app.com', '/login')
 * //  → '/login'
 * ```
 */
export function resolveSafeDestination(
  raw: string | null,
  origin: string,
  loginPath: string
): string {
  if (raw === null) return loginPath
  if (!raw.startsWith('/')) return loginPath
  if (raw.startsWith('//')) return loginPath
  if (/[\\\r\n\0]/.test(raw)) return loginPath

  let resolved: URL
  try {
    resolved = new URL(raw, origin)
  } catch {
    return loginPath
  }

  if (resolved.origin !== origin) return loginPath
  // A dot segment can leave a path that starts with `//` (`/.//evil.example` normalises to
  // `//evil.example`), which a browser reads as a protocol-relative URL.
  if (resolved.pathname.startsWith('//')) return loginPath
  // Return the relative form — `pathname + search + hash`. The handler now emits it through
  // `redirectToPath` and never rebuilds an absolute URL, so this is the shape the `Location`
  // carries verbatim; keeping the origin out of the returned value also means a caller that
  // did rebuild it against some other base could not move it off-origin.
  return `${resolved.pathname}${resolved.search}${resolved.hash}`
}

/**
 * Construct the success redirect response with propagated
 * `Set-Cookie` headers. Cookies are deduplicated by
 * `(name, domain)`; the last writer wins.
 */
function buildSuccessRedirect(destination: string, rawSetCookies: readonly string[]): NextResponse {
  // Relative `Location`, so a forged `Host` has nothing to change. `destination` is already
  // the relative form `resolveSafeDestination` returns. See `redirectToPath`.
  const response = redirectToPath(destination)
  response.headers.set('Cache-Control', 'no-store, no-cache')

  const deduped = dedupeSetCookieHeaders(rawSetCookies)
  for (const cookie of deduped) {
    response.headers.append('set-cookie', cookie)
  }

  return response
}

/**
 * Construct the logout fallback redirect response. Clears the three
 * auth cookies (access, refresh, hasSession) by setting them to
 * empty values with `Max-Age=0` on the appropriate path, then
 * redirects to `loginPath?reason=expired`.
 *
 * The `reason=expired` param is load-bearing: it is the signal that
 * breaks the proxy's anti-redirect-loop guard on public routes
 * (see NEST-174). Without it a user who lost their session could
 * ping-pong between the proxy and this handler forever.
 */
function buildLogoutRedirect(config: SilentRefreshHandlerConfig): NextResponse {
  const response = buildLoginRedirect(config)

  const clearCookies = [
    serializeClearCookie(config.cookieNames.access, '/', config.cookieDomain),
    serializeClearCookie(
      config.cookieNames.refresh,
      config.refreshCookiePath ?? DEFAULT_REFRESH_COOKIE_PATH,
      config.cookieDomain
    ),
    serializeClearCookie(config.cookieNames.hasSession, '/', config.cookieDomain)
  ]
  for (const cookie of clearCookies) {
    response.headers.append('set-cookie', cookie)
  }
  return response
}

/**
 * Construct the exit for a refresh the upstream could not answer, which keeps every cookie.
 *
 * When the destination carries the retry counter, the redirect goes to the same destination with
 * the counter set to {@link SPENT_REFRESH_ATTEMPTS}: the proxy reads that as a spent retry
 * budget and does not come back here: a public page is served, and a protected one goes to
 * `loginPath?reason=expired`. Without a counter the destination would
 * send the browser through the proxy and back to this handler with no limit, so the exit is the
 * login page instead, as a refusal gives, but with the cookies kept.
 */
function buildTransientRedirect(
  config: SilentRefreshHandlerConfig,
  destination: string
): NextResponse {
  const parsed = new URL(destination, 'https://placeholder.invalid')
  if (!parsed.searchParams.has(REFRESH_ATTEMPT_PARAM)) return buildLoginRedirect(config)
  parsed.searchParams.set(REFRESH_ATTEMPT_PARAM, String(SPENT_REFRESH_ATTEMPTS))
  const response = redirectToPath(`${parsed.pathname}${parsed.search}${parsed.hash}`)
  response.headers.set('Cache-Control', 'no-store, no-cache')
  return response
}

/**
 * Construct the redirect to `loginPath?reason=expired` without touching any cookie. Used on its
 * own for a refused cross-site caller, where writing cookies is exactly what must not happen, and
 * as the base of {@link buildLogoutRedirect}.
 */
function buildLoginRedirect(config: SilentRefreshHandlerConfig): NextResponse {
  const response = redirectToPath(withQueryParam(config.loginPath, 'reason', 'expired'))
  response.headers.set('Cache-Control', 'no-store, no-cache')
  return response
}

/**
 * Re-exports the canonical path for the silent-refresh endpoint so
 * consumers who mount this factory can use the same constant the
 * proxy does, keeping the two aligned.
 */
export const SILENT_REFRESH_ROUTE = AUTH_PROXY_ROUTES.silentRefresh
