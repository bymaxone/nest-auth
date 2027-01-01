/**
 * Internal shared constants for the `createAuthProxy` pipeline.
 *
 * These names appear in multiple internal modules
 * (`configValidation`, `proxyUtils`, `proxyHandlers`, …) so they
 * live here to keep the string literals in one place and make a
 * global search for any of them quick.
 */

/** Default upper bound on the silent-refresh retry counter. */
export const DEFAULT_MAX_REFRESH_ATTEMPTS = 2

/**
 * Query parameter the proxy uses as a counter for consecutive
 * silent-refresh redirect attempts. The leading underscore avoids
 * collisions with typical application query params and signals
 * "internal".
 */
export const REFRESH_ATTEMPT_PARAM = '_r'

/**
 * The counter value the silent-refresh handler writes when the upstream could not be reached or
 * answered with a failure that says nothing about the session. It is the largest integer a
 * counter can hold exactly, so it is at or above any `maxRefreshAttempts` a deployment can
 * sensibly configure, and the proxy also reads it as spent whatever that setting is: see
 * `isRefreshSpent`.
 */
export const SPENT_REFRESH_ATTEMPTS = Number.MAX_SAFE_INTEGER

/**
 * Query parameter the silent-refresh handler sets on its final
 * fallback redirect to `loginPath`. Presence of `reason=expired`
 * is the primary signal that breaks the redirect loop on a public
 * route.
 */
export const REASON_PARAM = 'reason'

/** Canonical `reason` value signalling an irrecoverable session. */
export const REASON_EXPIRED = 'expired'

/**
 * Hardcoded identity-header baseline always stripped from the
 * inbound request by {@link buildSanitizedRequestHeaders}. The
 * proxy is the only authority that may populate these slots on the
 * forwarded headers; a client-sent value MUST NEVER reach a
 * downstream server component.
 *
 * The list is separate from the consumer-configured
 * `AuthProxyConfig.userHeaders` so that a consumer using custom
 * header names cannot leave the default names spoofable through
 * the door.
 */
export const IDENTITY_HEADERS_BASELINE = [
  'x-user-id',
  'x-user-role',
  'x-tenant-id',
  'x-tenant-domain',
  // The workspace a request acts in comes from the route, never from a header the proxy could
  // vouch for: the proxy decodes a token, which carries no workspace. Stripped so a layout that
  // reads this name cannot take a browser-supplied value for an authenticated one.
  'x-workspace-id'
]

/**
 * The `Cache-Control` every proxy refusal carries.
 *
 * A background (RSC / prefetch / state-tree) refusal is the reason it exists: without it a CDN
 * or the client router cache can store the refusal against the route that was asked for and
 * replay it to a later, genuinely authorized visitor. Both refusals — the unauthenticated 401
 * and the authenticated-but-refused 403 — read it from here so they cannot drift apart.
 */
export const NO_STORE_CACHE_CONTROL = 'no-store, no-cache'
