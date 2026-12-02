/**
 * Fetch wrapper for the @bymax-one/nest-auth client subpath.
 *
 * Wraps the platform's native `fetch` so that consumer code can issue
 * authenticated requests without manually:
 *
 *   - attaching `credentials: 'include'` on every call,
 *   - intercepting 401 responses to attempt a transparent refresh,
 *   - retrying the original request after a successful refresh,
 *   - de-duplicating concurrent refresh attempts (single-flight),
 *   - or notifying the application when the session is irrecoverable.
 *
 * Zero runtime dependencies: relies only on the global `fetch` and the
 * stable constants exported from `@bymax-one/nest-auth/shared`.
 *
 * The helpers this module exports besides {@link createAuthFetch} are shared with the bearer
 * wrapper (`createBearerAuthFetch`) and are not part of the public API: the subpath barrel does
 * not re-export them, and a bundler drops the ones a consumer's import does not reach.
 */

import {
  AUTH_ERROR_CODES,
  AUTH_PROXY_ROUTES,
  buildAuthRefreshSkipSuffixes
} from '@bymax-one/nest-auth/shared'

import { isTimerDelay, MAX_TIMER_DELAY_MS } from '../shared/utils/timer-delay'

/**
 * Configuration options for {@link createAuthFetch}.
 *
 * Every field is optional so that the default factory output works
 * out-of-the-box against a same-domain Next.js proxy. Override only
 * what your deployment actually needs to change.
 */
export interface AuthFetchConfig {
  /**
   * Optional base URL prepended to relative request URLs.
   *
   * When omitted, relative URLs (`/api/users`) are passed to `fetch`
   * verbatim — appropriate for browser environments where the request
   * is naturally same-origin. Provide this in non-browser contexts
   * (Node-side server components, tests, mobile apps) so that the
   * URL parsing in the skip-list logic can operate on a full URL.
   */
  baseUrl?: string

  /**
   * Pathname or full URL of the refresh endpoint.
   *
   * Default: {@link AUTH_PROXY_ROUTES.clientRefresh}
   * (`/api/auth/client-refresh`). Replace this when your application
   * exposes the refresh endpoint at a non-default path.
   */
  refreshEndpoint?: string

  /**
   * Credentials policy for every issued request.
   *
   * Default: `'include'`. Set to `'same-origin'` for same-origin
   * deployments that want to avoid CORS preflights, or to `'omit'`
   * when working with bearer-only deployments that do not use cookies.
   */
  credentials?: RequestCredentials

  /**
   * Headers merged into every request.
   *
   * A header replaces one of the same name set before it: these defaults, then the headers of a
   * {@link Request} input, then `init.headers`. What is configured here is sent as configured,
   * whatever the body. They are copied when the wrapper is built: a later change to the object
   * changes nothing, and an invalid header name throws there.
   *
   * Apart from them, `Content-Type: application/json` is added to a request whose `init.body` is
   * a string, and to one with no body. Any other body gets no content type from this wrapper, so
   * the platform sets the one that body has, if it has one.
   */
  defaultHeaders?: Record<string, string>

  /**
   * Callback invoked when a refresh attempt fails irrecoverably.
   *
   * Wire this to a UI redirect, a state-store reset, or a logout
   * helper. The callback runs before the auth-fetched promise
   * rejects, so consumers can rely on side effects having happened.
   */
  onSessionExpired?: () => void

  /**
   * Callback invoked when a refresh attempt did not produce a session, whatever the reason.
   *
   * Fires for every failure, including the one that also triggers {@link onSessionExpired} — and
   * before it, so a consumer sees the reason first. This is what makes the answer to *why* usable
   * rather than merely internal: a rate limit deserves "retrying in a moment", a dropped
   * connection deserves "you appear to be offline", and only a refused credential deserves the
   * sign-in screen.
   *
   * Errors are swallowed and reported through `console.warn`, on the same reasoning as
   * {@link onSessionExpired}: a broken consumer callback must not mask the underlying response.
   * That covers an `async` callback too — the signature is `=> void`, which TypeScript lets an
   * async function satisfy, and its rejection is handled rather than left to surface as an
   * unhandled rejection in your app. It is not awaited: this is a notification, and the
   * sign-out decision does not wait behind a consumer's network call.
   *
   * @param failure - Why the attempt failed, and the status behind it when there was one.
   */
  onRefreshFailed?: (failure: RefreshFailure) => void

  /**
   * Per-request timeout in milliseconds.
   *
   * Default: `30_000` (30s). Pass `0` to disable the timeout. Anything but a number from `0` to
   * `2147483647` (the largest delay a timer honors) is refused when the wrapper is created.
   * Disabling is appropriate for long-poll endpoints; for normal
   * requests keep the default to avoid hanging UIs on slow networks.
   */
  timeout?: number

  /**
   * NestJS `routePrefix` the upstream auth server is mounted under.
   *
   * Used to compose the pathname-suffix skip list so that 401s from
   * credential-issuing endpoints (login, refresh, mfa/challenge, …)
   * are NOT retried after a refresh attempt. Default: `'auth'`.
   * Set this explicitly when the server uses a non-default prefix
   * (e.g. `'authentication'`, `'api/v1/auth'`) or 401 retries will
   * misfire on those endpoints.
   */
  routePrefix?: string
}

/**
 * The fetch-compatible function returned by {@link createAuthFetch}.
 *
 * Has the same signature as the native `fetch` but applies the
 * configured credentials, headers, refresh interception, and retry.
 *
 * @remarks
 * A {@link Request} input keeps its method, headers, body and signal: `init` replaces what it
 * names, `init.headers` header by header. A body taken from it is cloned before the first send,
 * so that a retry can send it again.
 *
 * A `ReadableStream` given as `init.body` is read once and is not retried: the refresh still
 * runs, and the caller receives the original 401.
 */
export type AuthFetch = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>

/**
 * The default content type of a request whose body is a string, or that has none.
 *
 * Declared at module scope so the array allocation only happens once
 * across all factory calls.
 */
export const JSON_HEADERS: Readonly<Record<string, string>> = Object.freeze({
  'Content-Type': 'application/json'
})

/**
 * Pathname-suffix matcher: returns `true` when the URL points at an
 * endpoint that must NOT trigger an automatic refresh on 401.
 *
 * The suffix list is provided by the caller so it can reflect the
 * consumer's deployed `routePrefix`. Suffix matching (rather than
 * exact equality) allows a single list to work for layered deployments
 * (e.g. `/api/v1/auth/login`) as long as the trailing `/<prefix>/<path>`
 * portion matches.
 *
 * Defensive: invalid URLs are treated as non-skipped — calling code
 * can let the underlying `fetch` produce its own clearer error.
 */
export function shouldSkipRefreshOnUrl(url: string, suffixes: readonly string[]): boolean {
  let pathname: string

  try {
    // Use a deterministic placeholder origin so relative URLs parse.
    // The origin itself is irrelevant — only the pathname is checked.
    pathname = new URL(url, 'http://_placeholder').pathname
  } catch {
    /* istanbul ignore next -- defensive: URL with placeholder origin parses any
       string the platform would let `fetch` accept; this catch only fires for
       inputs that fetch itself would already have rejected. */
    // Stryker disable next-line BooleanLiteral: unreachable — `URL` with a placeholder origin parses anything `fetch` would accept, so this catch never runs
    return false
  }

  for (const suffix of suffixes) {
    if (pathname.endsWith(suffix)) {
      return true
    }
  }
  return false
}

/**
 * How long the 401 classification may wait for the error body.
 *
 * Not the consumer's `timeout`: that one belongs to the request, whose timer is already cleared
 * by the time this runs, and a deployment disabling it (`0`) for long-polling must not thereby
 * let a 401 hang the wrapper. An auth error body is a few hundred bytes, so anything slower is
 * pathological. On expiry the pre-existing behaviour applies — this step may narrow what
 * refreshes, never suspend the wrapper.
 */
const ERROR_BODY_READ_TIMEOUT_MS = 2_000

/**
 * Whether a 401 means the access token expired — the only case a refresh can fix.
 *
 * The path skip list cannot answer this where one route carries both meanings:
 * `POST {prefix}/password/change` is JWT-guarded, so an expired token 401s there and so does a
 * wrong `currentPassword`. Refreshing on the second cost a consumer one refresh per typo, and
 * ten typos in a minute exhausted the refresh limiter — whose 429 the client then read as an
 * expiry, discarding a session the server still honoured.
 *
 * So the code decides. `auth.token_invalid` is the expiry: every guard collapses expired,
 * revoked, malformed and absent onto it deliberately. Any other code is the server answering
 * about something else, which a new token would not change.
 *
 * **A response this cannot read still refreshes** — no envelope, empty, non-JSON — so the
 * wrapper stays usable against an application's own API. Both envelope shapes are read: this
 * library's `{error: {code}}` and the flat `{statusCode, code}` a `@bymax-one/nest-core` backend
 * answers with, since the client cannot tell which it is talking to.
 *
 * Read from a CLONE, so the caller still receives an unconsumed body and a retry still has a
 * request to send.
 *
 * @param response - The 401 response, unconsumed.
 * @returns `true` when a refresh could plausibly help.
 */
export async function isExpiredSessionResponse(response: Response): Promise<boolean> {
  const code = await readErrorCode(response)

  return code === undefined || code === AUTH_ERROR_CODES.TOKEN_INVALID
}

/**
 * The error code inside an auth envelope, or `undefined` when there is none to be had.
 *
 * Extracted so the 401 gate and the refresh classifier read a body the same way. They ask
 * different questions of the answer and neither should own the reading.
 *
 * @param response - Any response, unconsumed. Read from a CLONE, so the caller keeps its body.
 * @returns The `code`, or `undefined` if the body is absent, unreadable, slow, or not an envelope.
 */
export async function readErrorCode(response: Response): Promise<string | undefined> {
  const clone = response.clone()
  let timer: ReturnType<typeof setTimeout> | undefined

  // `undefined` is the give-up sentinel and needs no symbol: `json()` cannot resolve to it,
  // because JSON has no such value. Both ways of giving up produce it — the read failing and the
  // read taking too long — and they deliberately answer the same, so neither needs its own arm:
  // a 401 whose body cannot be read is a 401 that says nothing about why, and a refresh is what
  // this wrapper did for every 401 before it started reading them at all.
  //
  // The abandoned read is NOT cancelled, and that is measured rather than assumed: `json()`
  // locks the body, so `cancel()` on it rejects with
  // `TypeError: Invalid state: ReadableStream is locked`. An earlier draft called it inside the
  // `.catch()` below, which meant the cleanup that comment promised never happened and the
  // rejection was swallowed. Owning a reader to make the read genuinely abortable would cost more
  // bundle than the case is worth — a 401 whose body never arrives — so the read is left to the
  // collector, and this says so instead of claiming otherwise.
  const body: unknown = await Promise.race([
    clone.json().catch(() => undefined),
    new Promise((resolve) => {
      timer = setTimeout(() => resolve(undefined), ERROR_BODY_READ_TIMEOUT_MS)
    })
  ])

  clearTimeout(timer)

  if (typeof body !== 'object' || body === null) return undefined

  const envelope = body as { code?: unknown; error?: { code?: unknown } }
  const code = envelope.error?.code ?? envelope.code

  return typeof code === 'string' ? code : undefined
}

/**
 * Resolve the request URL into the absolute string used by the
 * skip-list check. Always returns a string so downstream logic does
 * not need to branch on `RequestInfo` shapes.
 */
export function resolveRequestUrl(input: RequestInfo | URL, baseUrl: string | undefined): string {
  if (typeof input === 'string') {
    if (baseUrl === undefined || /^https?:\/\//i.test(input)) return input
    return `${baseUrl}${input}`
  }
  if (input instanceof URL) {
    return input.toString()
  }
  // Request object — has its own absolute `url` property.
  return input.url
}

/**
 * Names this wrapper refuses to forward as headers.
 *
 * Written when the merge accumulated into a plain object, where these three keys are a
 * prototype-pollution surface. A `Headers` has no prototype to pollute, so the guard no longer
 * protects what it was written to protect — it is kept because DROPPING these names is observable
 * behaviour a consumer may have built on, and because no real request needs to send one.
 *
 * @param name - A header name, already normalised to lowercase by `Headers`.
 * @returns `true` when the name must not reach the wire.
 */
function isUnsafeHeaderName(name: string): boolean {
  return name === '__proto__' || name === 'constructor' || name === 'prototype'
}

/**
 * Copy every header from `source` onto `target`, replacing rather than appending.
 *
 * `set` rather than `append` is the whole point: the intent everywhere in this file is "the later
 * value wins", and `append` would join them into `a, b` — which is exactly the defect this
 * replaced. Going through a `Headers` first normalises the name, so a caller writing
 * `content-type` and a default written `Content-Type` are recognised as the SAME header instead
 * of as two entries that both reach the wire.
 *
 * @param target - The accumulating headers, mutated in place.
 * @param source - Any legal `HeadersInit`: a record, an array of pairs, or a `Headers`.
 */
function applyHeaders(target: Headers, source: HeadersInit): void {
  // A `Headers` has already applied the case rules, and whatever joining it carries was the
  // caller's own `append`. Copy it as it stands.
  if (source instanceof Headers) {
    source.forEach((value, name) => {
      // Kept from the object-keyed implementation even though a `Headers` has no prototype to
      // pollute, because dropping these names is observable behaviour a consumer may rely on. It
      // now also covers the FACTORY defaults, which the previous object spread never guarded.
      if (isUnsafeHeaderName(name)) return
      target.set(name, value)
    })
    return
  }

  // Records and tuple arrays are walked ENTRY BY ENTRY rather than fed to `new Headers(source)`
  // first. That constructor APPENDS, so a single source legally carrying two casings of one name
  // — `{ 'Content-Type': a, 'content-type': b }` — is collapsed to `a, b` before anything here
  // runs, reproducing the joined value this whole merge exists to prevent, one layer in.
  // Setting each entry in order keeps the documented rule: the later value wins.
  const entries = Array.isArray(source) ? source : Object.entries(source)
  for (const [name, value] of entries) {
    // Lowercased for the comparison only. `Headers.set` normalises the name itself, and a guard
    // that matched `__proto__` while missing `__PROTO__` would be a guard in name only.
    if (isUnsafeHeaderName(name.toLowerCase())) continue
    target.set(name, value)
  }
}

/**
 * Whether a request takes the JSON content type: its `init.body` is a string, or it has no body.
 *
 * `Request.body` is `null` when there is none. A browser without that property leaves it
 * `undefined`, and there only the methods that cannot carry a body are known to have none.
 * Firefox ships it only in preview, per `api.Request.body` of mdn/browser-compat-data:
 * https://developer.mozilla.org/en-US/docs/Web/API/Request/body#browser_compatibility
 *
 * @param request - The `Request` input, if the caller passed one.
 * @param body - `init.body`, which replaces the body of the `Request` unless `null` or absent.
 * @returns `true` when the default applies.
 */
function takesJsonContentType(request: Request | undefined, body: RequestInit['body']): boolean {
  if (body != null) return typeof body === 'string'
  if (request === undefined || request.body === null) return true
  return request.method === 'GET' || request.method === 'HEAD'
}

/**
 * Merge header sources, a later one replacing an earlier one name by name.
 *
 * Returns a `Headers` rather than a record so the case rules survive the return: a record hands
 * the caller a structure in which `Content-Type` and `content-type` are two different things,
 * which is how the duplicate arose in the first place.
 *
 * @param sources - The header sources in order of precedence, lowest first.
 * @returns The merged headers.
 */
export function mergeHeaders(...sources: (HeadersInit | undefined)[]): Headers {
  const merged = new Headers()
  for (const source of sources) {
    if (source !== undefined) {
      applyHeaders(merged, source)
    }
  }
  return merged
}

/**
 * The headers of a refresh request: the configured defaults, then `Content-Type: application/json`,
 * which a default cannot replace.
 *
 * @param defaults - The `defaultHeaders` the wrapper was configured with.
 * @returns The headers to send.
 */
export function refreshHeaders(defaults: HeadersInit | undefined): Headers {
  return mergeHeaders(defaults, JSON_HEADERS)
}

/**
 * The init of the cookie client's refresh request: an empty POST carrying the refresh headers.
 *
 * @param credentials - The `RequestCredentials` mode the wrapper was configured with.
 * @param defaults - The default headers of the wrapper.
 * @returns The init to fetch with.
 */
function refreshInit(credentials: RequestCredentials, defaults: Headers): RequestInit {
  return { method: 'POST', credentials, headers: refreshHeaders(defaults) }
}

/**
 * What one call sends: its init, the `Request` a retry takes in place of the caller's, and
 * whether it can be sent a second time.
 *
 * A `Request` is cloned only when its body is the one to send, so that one already consumed,
 * whose body `init.body` replaces, is still accepted.
 *
 * Its signal is put in the init rather than left to the input, and it is the caller's `Request`'s
 * own: the signal of a clone stops following it once the garbage collector runs.
 */
export function planRequest(
  input: RequestInfo | URL,
  init: RequestInit | undefined,
  defaults: HeadersInit | undefined,
  credentials: RequestCredentials
): { init: RequestInit; spare: Request | undefined; replayable: boolean } {
  // A runtime can offer `fetch` without `Request`, where `instanceof` would throw.
  const request = typeof Request !== 'undefined' && input instanceof Request ? input : undefined
  const body = init?.body
  const planned: RequestInit = {
    ...(init ?? {}),
    credentials,
    headers: mergeHeaders(
      takesJsonContentType(request, body) ? JSON_HEADERS : undefined,
      defaults,
      request?.headers,
      init?.headers
    )
  }
  if (request !== undefined && init?.signal === undefined) {
    planned.signal = request.signal
  }
  return {
    init: planned,
    spare: body == null ? request?.clone() : undefined,
    // Known by its reader: the stream may come from an implementation other than the global one.
    replayable:
      typeof (body as Partial<ReadableStream> | null | undefined)?.getReader !== 'function'
  }
}

/**
 * Apply the configured timeout to the per-request init.
 *
 * Composes with any user-supplied `signal` so that the request is
 * cancelled when EITHER the consumer aborts OR the timeout fires.
 * Returns a no-op cleanup when timeout is disabled.
 */
export function attachTimeout(
  init: RequestInit,
  timeoutMs: number
): { init: RequestInit; cleanup: () => void } {
  if (timeoutMs <= 0) {
    return {
      init,
      cleanup: (): void => {
        // No-op when timeout is disabled.
      }
    }
  }

  const controller = new AbortController()
  const timer = setTimeout(() => {
    controller.abort()
  }, timeoutMs)

  const userSignal = init.signal
  if (userSignal != null) {
    if (userSignal.aborted) {
      controller.abort()
    } else {
      // Stryker disable next-line ObjectLiteral,BooleanLiteral: an AbortSignal dispatches 'abort' at most once, so `{ once: true }`, `{}`, and `{ once: false }` all produce identical behavior
      userSignal.addEventListener('abort', () => controller.abort(), { once: true })
    }
  }

  return {
    init: { ...init, signal: controller.signal },
    cleanup: () => clearTimeout(timer)
  }
}

/**
 * The 403 codes that mean the session is over rather than this attempt being refused.
 *
 * `AuthService.refresh` revokes EVERY session for the user before rethrowing a blocked-status
 * error, so by the time one of these reaches a client there is nothing left to refresh. Treating
 * them as retryable would leave a signed-out user staring at failures with no redirect.
 *
 * The other 403 a refresh can answer is `auth.untrusted_origin`, from the origin guard that covers
 * the whole controller. That one says nothing about the credential — a deployment with a wrong
 * `trustedOrigins` would sign out every user if 403 were read as expiry — which is why the code
 * decides and the status alone does not.
 */
export const TERMINAL_REFRESH_CODES: ReadonlySet<string> = new Set([
  AUTH_ERROR_CODES.ACCOUNT_INACTIVE,
  AUTH_ERROR_CODES.ACCOUNT_SUSPENDED,
  AUTH_ERROR_CODES.ACCOUNT_BANNED,
  AUTH_ERROR_CODES.PENDING_APPROVAL
])

/**
 * Why a refresh attempt did not produce a new session.
 *
 * Three answers, not a boolean, because the caller acts differently on each and a boolean forces
 * it to guess. Measured by a consumer against a real browser round: a rate-limited refresh answers
 * `429`, the boolean made that identical to `401`, and the caller signed the user out of a session
 * whose credential was still valid.
 *
 * - `rejected` — a 401, or a 403 whose error code names a terminal account state. The server
 *   looked at the credential and refused it. The session is over, and `status` is `401` or `403`.
 * - `unavailable` — it answered, but not with a session: a 429, a 5xx, a 403 from an origin guard,
 *   a 404 from a mistyped `routePrefix`. None of those is a statement about the credential.
 * - `unreachable` — no answer at all: offline, DNS, CORS, an aborted request.
 *
 * 403 is decided by the error CODE rather than the status, because the route answers it for two
 * unrelated reasons. `TrustedOriginGuard` covers `/refresh` and answers `auth.untrusted_origin`
 * with 403 — reading that as expiry would sign out every user of a deployment with a wrong
 * `trustedOrigins`. But `refresh` also revokes every session before rethrowing a blocked-account
 * status, and there a 403 genuinely IS the end of the session. This wrapper reads the code
 * itself: it drains the refresh body, and the caller receives the original resource response, so
 * there is nothing left for it to consult.
 */
export type RefreshFailureReason = 'rejected' | 'unavailable' | 'unreachable'

/**
 * The result of one refresh attempt.
 *
 * A discriminated union rather than a boolean with a `429` carve-out. The carve-out was offered
 * and declined by the consumer who found the defect, on the grounds that it reproduces the same
 * shape for whichever status turns out to matter next — the refresh has to report WHY it failed,
 * not whether.
 */
export interface RefreshFailure {
  readonly ok: false
  readonly reason: RefreshFailureReason
  /** HTTP status the server answered with, or `null` when there was no answer. */
  readonly status: number | null
}

export type RefreshOutcome = { readonly ok: true } | RefreshFailure

/**
 * Classifies the answer of the refresh route, and releases its body.
 *
 * @param response - The refresh response, unconsumed.
 * @returns `{ ok: true }`, or the reason the answer did not produce a session.
 */
async function readRefreshOutcome(response: Response): Promise<RefreshOutcome> {
  const { ok, status } = response

  // The 403 code is read BEFORE the drain below, and the order is load-bearing: `cancel()`
  // disturbs the body, and `clone()` on a disturbed response throws. Getting this backwards
  // turned every 403 into `unreachable` with a null status — the read threw, the outer `catch`
  // caught it, and the classification silently became "no answer at all".
  const code = status === 403 ? await readErrorCode(response) : undefined

  // Deliberately NOT awaited. Draining releases the connection in runtimes that hold it
  // open until the stream ends, and nothing downstream needs the drain to have COMPLETED —
  // the status has already been read. Under request interception (MSW, undici in jsdom)
  // the promise this returns never settles, so awaiting it deadlocks every call whose
  // response carries a body. `/auth/refresh` carries one on success as well as on failure,
  // which put the deadlock on the happy path at every rotation and made the refresh path
  // untestable.
  void response.body?.cancel().catch(/* istanbul ignore next */ () => undefined)

  if (ok) return { ok: true }

  if (status === 401) return { ok: false, reason: 'rejected', status }

  // 403 is decided by the CODE, because the status is overloaded on this route. The origin
  // guard covers the whole controller and answers `auth.untrusted_origin` with 403 — reading
  // that as expiry signs out every user of a deployment with a wrong `trustedOrigins`. But
  // `refresh` also revokes every session before rethrowing a blocked-account status, and by
  // then there is genuinely nothing left to refresh.
  //
  // This wrapper has to read it: the body is drained here, and the caller receives the ORIGINAL
  // resource response rather than the refresh's, so there is no code left for it to consult.
  // An earlier version of this comment claimed otherwise and was simply wrong.
  // No second `status === 403` here: `code` is read only on that status, so a defined code
  // already means the account gate ran. The duplicate check was there and the mutation gate
  // showed it dead — which also showed what the guard above is really holding, and it now has
  // a test of its own.
  if (code !== undefined && TERMINAL_REFRESH_CODES.has(code)) {
    return { ok: false, reason: 'rejected', status }
  }

  return { ok: false, reason: 'unavailable', status }
}

/**
 * Fire the refresh endpoint and report what came back.
 *
 * Sends an empty POST and discards the response body — the auth cookies are the carrier in
 * cookie-mode deployments, and a non-cookie bearer flow needs to call `refresh()` on the
 * higher-level `AuthClient` directly anyway. The body stream is cancelled explicitly to release
 * the underlying connection in runtimes (Node 18+, Cloudflare Workers) where it would otherwise
 * remain open until garbage collection.
 *
 * @param endpoint - Absolute or relative URL of the refresh route.
 * @param credentials - The `RequestCredentials` mode the wrapper was configured with.
 * @param defaults - The default headers of the wrapper, sent with the refresh as they are on any
 *   request.
 * @param timeoutMs - How long the refresh may take, `0` for no bound. One that outlives it is
 *   reported as unreachable to every request waiting on it.
 * @returns `{ ok: true }`, or the reason it did not produce a session.
 */
async function performRefresh(
  endpoint: string,
  credentials: RequestCredentials,
  defaults: Headers,
  timeoutMs: number
): Promise<RefreshOutcome> {
  // The refresh is one promise every waiter joins, so a refresh that never answers would hold all
  // of them. Its timer is its own and runs until the one body read is done; the consumer's signal
  // is deliberately not part of it, because one caller's abort must not cancel the refresh the
  // others wait on, and the timeout must not abort a caller's request.
  const attempt = attachTimeout(refreshInit(credentials, defaults), timeoutMs)

  try {
    const outcome = await readRefreshOutcome(await fetch(endpoint, attempt.init))

    // A refresh that outlived the timeout is no answer at all, however far it got: the body read
    // gives up on its own bound, which can be later than `timeoutMs`.
    return attempt.init.signal?.aborted === true
      ? { ok: false, reason: 'unreachable', status: null }
      : outcome
  } catch {
    // No answer at all: offline, DNS, CORS, an aborted request. The session is very likely intact
    // and the next attempt may well succeed. A refresh cut off by its timeout lands here too.
    return { ok: false, reason: 'unreachable', status: null }
  } finally {
    attempt.cleanup()
  }
}

/**
 * The per-request timeout a configuration asks for.
 *
 * @param timeout - The `timeout` option, `undefined` for the default.
 * @returns The timeout in milliseconds, `0` for none.
 * @throws {TypeError} For anything but a number from `0` to `2147483647`: `setTimeout` would give
 *   `NaN`, `Infinity` and a larger one a 1 ms deadline, which aborts every request.
 */
function requestTimeoutOf(timeout: number | undefined): number {
  const timeoutMs = timeout ?? 30_000
  if (!isTimerDelay(timeoutMs)) {
    throw new TypeError(
      `createAuthFetch: timeout must be a number of milliseconds from 0 to ${MAX_TIMER_DELAY_MS}.`
    )
  }
  return timeoutMs
}

/**
 * Create a configured fetch wrapper with cookie- and refresh-aware
 * behavior baked in.
 *
 * @example
 * ```ts
 * const authFetch = createAuthFetch({
 *   baseUrl: 'https://api.example.com',
 *   onSessionExpired: () => router.push('/sign-in')
 * })
 *
 * const response = await authFetch('/api/users')
 * ```
 */
export function createAuthFetch(config: AuthFetchConfig = {}): AuthFetch {
  const baseUrl = config.baseUrl
  const refreshEndpoint = config.refreshEndpoint ?? AUTH_PROXY_ROUTES.clientRefresh
  const credentials: RequestCredentials = config.credentials ?? 'include'
  const defaultHeaders = mergeHeaders(config.defaultHeaders)
  const onSessionExpired = config.onSessionExpired
  const onRefreshFailed = config.onRefreshFailed
  const timeoutMs = requestTimeoutOf(config.timeout)
  const skipRefreshSuffixes = buildAuthRefreshSkipSuffixes(config.routePrefix)

  /**
   * Reports a broken `onRefreshFailed` callback without letting it mask the response.
   *
   * Named rather than inlined because a synchronous throw and an asynchronous rejection arrive
   * through different paths and must reach the same place; two copies of the reporting would be
   * two things to keep in step.
   *
   * @param err - Whatever the consumer's callback threw or rejected with.
   */
  const reportCallbackError = (err: unknown): void => {
    console.warn('[nest-auth] onRefreshFailed callback threw:', err)
  }

  // Per-instance dedup slot. Closing over the slot inside the factory
  // (rather than at module scope) means two `createAuthFetch` instances
  // pointing at different APIs cannot block each other's refreshes —
  // and tests get a fresh slot for free by re-creating the wrapper.
  //
  // Stored as a {@link RefreshOutcome}, not a `Response`: a plain value is safe to share across
  // multiple awaiters, and a `Response` body can be consumed only once.
  //
  // It was a boolean until a consumer measured what that costs. A rate-limited refresh answers
  // `429` and the boolean makes it indistinguishable from `401`, so the caller signed the user
  // out while their credential was still valid. Reporting WHY is the fix, and reporting it as a
  // reason rather than as a `429` branch is deliberate: a boolean with one carve-out reproduces
  // the same defect for the next status that turns out to matter.
  let inFlightRefresh: Promise<RefreshOutcome> | null = null

  function getOrStartRefresh(): Promise<RefreshOutcome> {
    if (inFlightRefresh !== null) {
      return inFlightRefresh
    }
    const run = performRefresh(refreshEndpoint, credentials, defaultHeaders, timeoutMs).finally(
      () => (inFlightRefresh = null)
    )
    inFlightRefresh = run
    return run
  }

  return async function authFetch(input, init): Promise<Response> {
    const plan = planRequest(input, init, defaultHeaders, credentials)
    const url = resolveRequestUrl(input, baseUrl)

    // A string input is sent as resolved: `resolveRequestUrl` returns it unchanged unless
    // `baseUrl` was applied to a relative path. A `URL` or a `Request` is forwarded as-is,
    // so it reaches `fetch` unmodified. URL semantics (scheme, origin, validation) remain
    // `fetch`'s responsibility — the skip-list check operates on pathname only.
    const targetForFetch: RequestInfo | URL = typeof input === 'string' ? url : input

    const firstAttempt = attachTimeout(plan.init, timeoutMs)
    let response: Response
    try {
      response = await fetch(targetForFetch, firstAttempt.init)
    } finally {
      firstAttempt.cleanup()
    }

    // Only intercept 401s for endpoints that are NOT in the skip list.
    // The skip list covers credential-issuing endpoints (login, refresh,
    // mfa challenge, etc.) where a 401 means "wrong credentials" rather
    // than "session expired".
    if (response.status !== 401 || shouldSkipRefreshOnUrl(url, skipRefreshSuffixes)) {
      return response
    }

    // And then the same question the path cannot answer: a route can be behind the JWT guard
    // AND verify a second credential, so an expired token and a wrong password 401 from the
    // same URL. The code separates them; the path never could.
    if (!(await isExpiredSessionResponse(response))) {
      return response
    }

    const outcome = await getOrStartRefresh()

    // ONLY a refusal ends the session. `unavailable` (429, 5xx, a 404 from a mistyped
    // `routePrefix`) and `unreachable` (offline, CORS, abort) say nothing about the credential —
    // treating them as expiry signs the user out of a session that is still good, and on a rate
    // limit it does so exactly when retrying would have worked.
    //
    // The caller still receives the original 401, so a failed request stays a failed request.
    // What it no longer receives is a claim that the session is over.
    if (!outcome.ok) {
      // Every failure, before the expiry decision, so a consumer that wants to distinguish
      // "retrying" from "signed out" is told the reason rather than left to infer it.
      // Both failure modes of a consumer callback, because the signature does not restrict it to
      // one. `=> void` accepts an `async` function under TypeScript's void-return rule, so
      // `onRefreshFailed: async (f) => report(f)` compiles — and its REJECTION is not a throw, so
      // a bare try/catch never sees it and it surfaces as an unhandled rejection in the
      // consumer's app. `Promise.resolve` adopts whatever came back (a promise, a thenable, or
      // `undefined`) and hands the rejection to the same reporter the synchronous throw reaches.
      //
      // Not awaited, deliberately: this is a notification, and the expiry decision below must not
      // wait behind a consumer's network call.
      try {
        void Promise.resolve(onRefreshFailed?.(outcome)).catch(reportCallbackError)
      } catch (err: unknown) {
        reportCallbackError(err)
      }
    }

    if (!outcome.ok && outcome.reason === 'rejected') {
      // Isolate consumer-side errors: a throwing callback must not
      // mask the underlying 401 Response from the caller. Surface
      // the error via console.warn so library consumers can debug
      // a broken redirect without breaking the fetch contract.
      try {
        onSessionExpired?.()
      } catch (err: unknown) {
        console.warn('[nest-auth] onSessionExpired callback threw:', err)
      }
      return response
    }

    // A stream was read by the first send, so there is nothing left to send again.
    if (!outcome.ok || !plan.replayable) return response

    // Retry the original request once. We deliberately do not loop —
    // a fresh 401 after a successful refresh indicates a server-side
    // authorization decision (RBAC, status), not an auth gap.
    const retryAttempt = attachTimeout(plan.init, timeoutMs)
    try {
      return await fetch(plan.spare ?? targetForFetch, retryAttempt.init)
    } finally {
      retryAttempt.cleanup()
    }
  }
}
