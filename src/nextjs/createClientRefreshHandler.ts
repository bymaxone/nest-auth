/**
 * `createClientRefreshHandler` — factory for the POST
 * `/api/auth/client-refresh` route handler.
 *
 * While `createSilentRefreshHandler` (NEST-177) is invoked by the
 * proxy during server-side navigation, this handler is the
 * same-origin bridge the browser uses when a client-side `fetch`
 * receives a 401 and wants to refresh its access token without a
 * full-page redirect. Because it is invoked from JavaScript via
 * `fetch(..., { credentials: 'include' })`, the browser sends the
 * auth cookies automatically and the handler simply forwards them
 * to the upstream NestJS `POST /auth/refresh`, translating the
 * response into a bare 200/401 the calling code can branch on.
 *
 * Concretely the handler contract is:
 *
 *   - `fetch('/api/auth/client-refresh', { method: 'POST', credentials: 'include' })`
 *   - 200 OK + new `Set-Cookie` headers on success — the browser
 *     installs the new cookies before the caller retries the
 *     original request.
 *   - 401 Unauthorized with an empty body when the credential was
 *     refused — the caller should transition to logged-out UI.
 *   - 429, 5xx (the upstream status) or 502 (the upstream did not
 *     answer, or its status is above 599) with an empty body when the refresh was not decided —
 *     the caller keeps the session and tries again later.
 *   - 403 or 404 with a body holding only the error code when the upstream
 *     refused for a reason that says nothing about the credential (a
 *     tenant refusal, a refused origin) — the caller keeps the session.
 *   - 403 Forbidden with an empty body for a cross-site request, before the
 *     upstream is called.
 *   - 405 Method Not Allowed for non-POST methods. Keeps the handler
 *     robust against misconfigured Next.js route files that would
 *     otherwise let a `GET <img src>` cross-origin attack forward
 *     cookies to the backend.
 *
 * Every response carries `Cache-Control: no-store, no-cache` so
 * intermediate caches cannot replay old 200s (which would install
 * someone else's cookies on a different user) or 401s (which would
 * break legitimate sign-ins after a CDN flush).
 *
 * CSRF posture: same-origin cookie policy (`SameSite=Lax`/`Strict`)
 * on the upstream NestJS auth module is the primary defence. The
 * method guard here provides a second line against verb-confusion
 * variants. Consumers deploying on a separate domain from the API
 * MUST additionally ensure CORS is configured on the upstream to
 * reject cross-origin browser requests.
 *
 * Edge-Runtime-safe: uses only `fetch`, `Response`, and the Headers
 * API.
 */

import type { NextRequest } from 'next/server.js'

import { AUTH_PROXY_ROUTES } from '@bymax-one/nest-auth/shared'

import { assertValidApiBase, buildRefreshUrl } from './helpers/buildRefreshUrl'
import { dedupeSetCookieHeaders, getSetCookieHeaders } from './helpers/dedupeSetCookieHeaders'
import {
  canLeaveSessionIntact,
  leavesSessionIntact,
  readLibraryErrorCode
} from './helpers/refreshRefusal'
import { isCrossSiteRequest } from './helpers/routeHandlerUtils'

const BAD_GATEWAY_STATUS = 502
const TOO_MANY_REQUESTS_STATUS = 429
const SERVER_ERROR_STATUS = 500
const MAX_HTTP_STATUS = 599

/**
 * Configuration contract for {@link createClientRefreshHandler}.
 */
export interface ClientRefreshHandlerConfig {
  /**
   * Absolute base URL of the upstream NestJS API (e.g.,
   * `https://api.example.com`). Must start with `http://` or
   * `https://`. Trailing slashes are trimmed.
   *
   * SECURITY — all cookies on the incoming request are forwarded to
   * this URL. Ensure `apiBase` always points to your OWN NestJS
   * backend.
   */
  readonly apiBase: string

  /**
   * Pathname of the refresh endpoint on the upstream API. Defaults
   * to `/auth/refresh`.
   */
  readonly refreshPath?: string
}

/**
 * Signature of the POST handler returned by the factory.
 */
export type ClientRefreshHandler = (request: NextRequest) => Promise<Response>

/**
 * Create a POST handler for `/api/auth/client-refresh`.
 *
 * The handler:
 *   1. Rejects any non-POST request with `405 Method Not Allowed`.
 *   2. Forwards incoming cookies to the upstream refresh endpoint.
 *   3. Returns `200` with the refreshed `Set-Cookie` headers on
 *      success. Cookies are deduplicated via
 *      `dedupeSetCookieHeaders` to guard multi-domain white-label
 *      deployments.
 *   4. Passes an upstream `429` or `5xx` on with its status and an empty
 *      body, keeping the upstream `Retry-After` when it sent one, and
 *      answers `502` when the request to the upstream fails or its
 *      status is above `599`, which a `Response` cannot carry. None of
 *      these decided anything about the session, so the client keeps it.
 *   5. Passes a `403` or `404` on with its status and a body holding only
 *      the error code when the upstream body carries a library code that
 *      does not end the session (a tenant refusal, a refused origin): the
 *      client keeps the session. Returns `401` with an empty body for
 *      every other failure (any other `4xx` from the upstream, a `403` or
 *      `404` with no library code or with a session-ending one, a 2xx upstream that failed to emit
 *      cookies, or an upstream 3xx that `fetch` exposed as an opaque
 *      redirect): treated as a refusal. Never leaks
 *      upstream error bodies to the browser.
 *
 * @remarks
 * RATE LIMITING — this factory does not rate-limit. Every invocation
 * makes one outbound `POST` to `apiBase`. Apply rate limiting at the
 * Next.js middleware or CDN layer in the consumer app.
 *
 * @throws {Error} When `apiBase` is not an absolute HTTP(S) URL.
 */
export function createClientRefreshHandler(
  config: ClientRefreshHandlerConfig
): ClientRefreshHandler {
  assertValidApiBase(config.apiBase, 'createClientRefreshHandler')
  const refreshUrl = buildRefreshUrl(config.apiBase, config.refreshPath)

  return async function clientRefreshHandler(request: NextRequest): Promise<Response> {
    if (request.method !== 'POST') {
      return new Response(null, {
        status: 405,
        headers: { Allow: 'POST', 'Cache-Control': 'no-store, no-cache' }
      })
    }

    // The 405 above exists to stop a cross-origin `<img src>` GET from forwarding the session
    // cookie upstream. It only ever covered the GET half: a cross-site form POST is a POST, and
    // reached the upstream and the cookie writes below. Same reasoning, the case it missed.
    if (isCrossSiteRequest(request)) {
      return new Response(null, { status: 403, headers: { 'Cache-Control': 'no-store, no-cache' } })
    }

    let upstream: Response
    try {
      upstream = await fetch(refreshUrl, {
        method: 'POST',
        headers: {
          cookie: request.headers.get('cookie') ?? '',
          accept: 'application/json'
        },
        // Manual — a 3xx from the upstream should never be followed
        // silently. See NEST-177 for the rationale.
        redirect: 'manual'
      })
    } catch {
      return buildUndecidedResponse(BAD_GATEWAY_STATUS)
    }

    const failure = await failureOf(upstream)
    if (failure !== null) return failure

    const rawSetCookies = getSetCookieHeaders(upstream.headers)
    if (rawSetCookies.length === 0) {
      // A 2xx with no cookies cannot succeed — the client would
      // retry with the same stale access token. Treat as 401 so the
      // caller transitions to logged-out UI instead of looping.
      return buildUnauthorisedResponse()
    }

    const responseHeaders = new Headers({ 'Cache-Control': 'no-store, no-cache' })
    for (const cookie of dedupeSetCookieHeaders(rawSetCookies)) {
      responseHeaders.append('set-cookie', cookie)
    }
    return new Response(null, { status: 200, headers: responseHeaders })
  }
}

/**
 * The answer for an upstream that did not succeed, or `null` when it did. A throttle or an outage
 * decided nothing about the session, so its status goes on and the client keeps the user signed
 * in; every other failure is treated as a refusal.
 */
async function failureOf(upstream: Response): Promise<Response | null> {
  if (upstream.type === 'opaqueredirect') return buildUnauthorisedResponse()
  // `fetch` accepts a status above 599 and `Response` refuses to carry one, so it is passed on as
  // the gateway's own failure.
  if (upstream.status > MAX_HTTP_STATUS) return buildUndecidedResponse(BAD_GATEWAY_STATUS)
  if (upstream.status === TOO_MANY_REQUESTS_STATUS || upstream.status >= SERVER_ERROR_STATUS) {
    return buildUndecidedResponse(upstream.status, upstream.headers.get('retry-after'))
  }
  if (upstream.ok) return null
  if (!canLeaveSessionIntact(upstream.status)) return buildUnauthorisedResponse()
  const code = await readLibraryErrorCode(upstream)
  return code !== null && leavesSessionIntact(upstream.status, code)
    ? buildRefusalResponse(upstream.status, code)
    : buildUnauthorisedResponse()
}

/**
 * The answer for a refusal that says nothing about the credential: the upstream status and a body
 * built from the matched code alone. The upstream body and headers never reach the browser.
 */
function buildRefusalResponse(status: number, code: string): Response {
  return new Response(JSON.stringify({ error: { code } }), {
    status,
    headers: { 'Cache-Control': 'no-store, no-cache', 'Content-Type': 'application/json' }
  })
}

/**
 * The answer for a refresh the upstream did not decide: `status`, an empty body and no
 * `Set-Cookie`. The upstream `Retry-After` is passed on when it sent one and never invented.
 */
function buildUndecidedResponse(status: number, retryAfter: string | null = null): Response {
  const headers = new Headers({ 'Cache-Control': 'no-store, no-cache' })
  if (retryAfter !== null) headers.set('Retry-After', retryAfter)
  return new Response(null, { status, headers })
}

/** Constructs a 401 Unauthorized response used when token refresh fails due to missing or invalid credentials. */
function buildUnauthorisedResponse(): Response {
  return new Response(null, {
    status: 401,
    headers: { 'Cache-Control': 'no-store, no-cache' }
  })
}

/**
 * Canonical Next.js proxy-side path this handler is expected to be
 * mounted at. Exported so consumers can keep the route registration
 * and the factory in sync.
 */
export const CLIENT_REFRESH_ROUTE = AUTH_PROXY_ROUTES.clientRefresh
