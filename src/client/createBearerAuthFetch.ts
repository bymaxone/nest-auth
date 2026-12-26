/**
 * Bearer-mode fetch wrapper for native apps and other clients that hold their own tokens.
 *
 * The cookie wrapper's sibling, built from the same private helpers and shipped as a separate
 * function so that a cookie-mode consumer bundles none of it. It reads the pair from a host-supplied
 * {@link AuthTokenStore}, sends `Authorization: Bearer` only to the configured `baseUrl`, rotates
 * the pair on an expired-token 401 with the refresh token in the body, writes the rotated pair to
 * the store before any request is retried, and runs one rotation at a time per store.
 *
 * A request carrying the token is sent with `redirect: 'manual'`, so the token never follows a
 * redirect where the runtime's `fetch` honours that option. React Native's networking docs list
 * `redirect: 'manual'` among the options that do not work with `fetch`, and no source says what a
 * native redirect does with the `Authorization` header; there, point `baseUrl` only at an endpoint
 * that never redirects.
 *
 * Runtime: only `fetch`, `Headers`, `AbortController`, `URL` and timers. Nothing here reads
 * `window`, `document` or `localStorage`, so it runs on Hermes (React Native) and in Node.
 */

import {
  AUTH_DASHBOARD_ROUTES,
  buildAuthRefreshSkipSuffixes,
  trimSlashes,
  type BearerAuthResult
} from '@bymax-one/nest-auth/shared'

import { isTimerDelay, MAX_TIMER_DELAY_MS } from '../shared/utils/timer-delay'
import {
  attachTimeout,
  isExpiredSessionResponse,
  mergeHeaders,
  planRequest,
  readErrorCode,
  refreshHeaders,
  resolveRequestUrl,
  shouldSkipRefreshOnUrl,
  TERMINAL_REFRESH_CODES,
  type AuthFetch,
  type RefreshFailure
} from './createAuthFetch'
import { claimStore, type StorePlane } from './storePlane'
import {
  type AuthTokens,
  type AuthTokenStore,
  clearIfStill,
  hasTokenPair,
  persistRotation,
  readTokens,
  setStoreTimeout,
  sessionOf,
  writeCountOf
} from './tokenStore'

/** Configuration of {@link createBearerAuthFetch}. */
export interface BearerAuthFetchConfig {
  /**
   * Absolute `http(s)` URL of the nest-auth server, such as `'https://api.example.com'`.
   *
   * Required, and the boundary of the token: the `Authorization` header is attached only to a
   * request whose URL has this origin and lies under this path. A request to any other origin goes
   * out without it. A relative input is resolved against it.
   *
   * On React Native, whose `fetch` may follow a redirect despite `redirect: 'manual'`, point it
   * only at an endpoint that never redirects.
   */
  baseUrl: string

  /** Where the token pair lives. Back it with the platform keychain, never plain storage. */
  tokenStore: AuthTokenStore

  /** The server's `routePrefix`. Default: `'auth'`. */
  routePrefix?: string

  /**
   * Credentials policy of every request. Default: `'omit'`, since a bearer session needs no cookie.
   */
  credentials?: RequestCredentials

  /** Headers merged into every request, as in {@link AuthFetchConfig.defaultHeaders}. */
  defaultHeaders?: Record<string, string>

  /**
   * Called once when the server refuses the refresh token of the session the store still holds.
   * The store is already cleared. A refusal that arrives after a sign-in or a logout calls nothing.
   *
   * Errors it throws or rejects with are reported through `console.warn`.
   */
  onSessionExpired?: () => void

  /**
   * Called once per failed rotation, before {@link onSessionExpired}, with the reason.
   *
   * Only `'rejected'` ends the session, and only while the store still holds the session the
   * rotation started from. `'unavailable'` (a 5xx, a 429) and `'unreachable'` (no
   * network) keep the store as it is: a phone loses its connection constantly, and that must never
   * sign the person out. Errors it throws or rejects with are reported through `console.warn`.
   */
  onRefreshFailed?: (failure: RefreshFailure) => void

  /** Per-request timeout in milliseconds, as in {@link AuthFetchConfig.timeout}. Default `30_000`. */
  timeout?: number

  /**
   * How long one call to the token store (`get`, `set` or `clear`) may take, in whole
   * milliseconds. `0` waits without a bound. Default `10_000`: a judgment, not a measurement. It is
   * well above what a keychain read or write takes (milliseconds), so a slow device does not trip
   * it, and well below the point where a person gives up on a screen that is not answering; the
   * time of a biometric prompt is the host's to account for, which is what the option is for.
   *
   * A call that outlasts it rejects with {@link AuthTokenStoreTimeoutError} and the client moves
   * on; the host's call is not cancelled and may still settle later. Writes and clears that come
   * after it wait for it to end, so a late write never outlives a logout or overwrites a newer
   * pair. It applies to the store, so the last wrapper built over a store sets it.
   */
  storeTimeout?: number
}

/**
 * What one rotation produced: the new result, or why there is none. `null` when the store held no
 * pair, so there was nothing to present, or when a sign-in or a logout ended that session before
 * the rotated pair arrived, so it was not stored.
 */
export type BearerRefreshOutcome<R extends AuthTokens = BearerAuthResult> =
  { readonly ok: true; readonly result: R } | RefreshFailure | null

/**
 * The parts of a bearer wrapper the bearer client reuses. Not part of the public API.
 */
export interface BearerTransport<R extends AuthTokens = BearerAuthResult> {
  /** The wrapper itself. */
  readonly authFetch: AuthFetch
  /** Rotates the pair, joining a rotation of the same store and session already under way. */
  readonly rotate: () => Promise<BearerRefreshOutcome<R>>
  /** The absolute URL of an auth route, such as `url('logout')`. */
  readonly url: (path: string) => string
  /** The store the wrapper reads. */
  readonly store: AuthTokenStore
}

/**
 * What differs between the planes a bearer transport serves, supplied by the client that owns the
 * plane so a bundle holds only the planes it imports.
 */
export interface BearerPlane {
  /** The plane the store is claimed for. */
  readonly name: StorePlane
  /** The refresh route, below the route prefix. */
  readonly refreshRoute: string
  /** The pathname suffixes the wrapper neither authorizes nor refreshes on. */
  readonly skip: (routePrefix?: string) => readonly string[]
}

/**
 * The tenant plane, which the public bearer wrapper and client serve.
 *
 * A function, not a constant: a module-level object a bundler cannot prove unused would keep the
 * route tables it names in every bundle that imports anything from this entry.
 */
function tenantPlane(): BearerPlane {
  return {
    name: 'tenant',
    refreshRoute: AUTH_DASHBOARD_ROUTES.refresh,
    skip: buildAuthRefreshSkipSuffixes
  }
}

/** A rotation under way, and the session generation it started from. */
interface Rotation {
  readonly generation: number
  readonly promise: Promise<BearerRefreshOutcome<AuthTokens>>
}

/**
 * The rotation under way for each store.
 *
 * Keyed by the store rather than held per wrapper, so a wrapper and a client built over the same
 * store still rotate once: the server treats a refresh token presented twice outside its grace
 * window as theft and revokes the whole login. A rotation is joined only from the session
 * generation it started from; after a sign-in or a logout, a new one starts and replaces it here.
 */
const rotations = new WeakMap<AuthTokenStore, Rotation>()

/** The hosts that may be reached over `http:`: the device's own loopback, where nothing is on the wire. */
const LOOPBACK_HOSTS: ReadonlySet<string> = new Set(['localhost', '127.0.0.1', '[::1]'])

/**
 * The parsed `baseUrl`, refused unless it is an absolute `https:` URL, or an `http:` one on loopback.
 *
 * @param baseUrl - The configured base URL.
 * @returns The parsed URL.
 * @throws {TypeError} For anything else, since the token boundary would be undefined, or the token
 *   would cross the network in cleartext.
 */
function parseBaseUrl(baseUrl: string): URL {
  let base: URL | undefined
  try {
    base = new URL(baseUrl)
  } catch {
    // Unparsable: `base` stays undefined and is refused below.
  }
  if (
    base?.protocol !== 'https:' &&
    !(base?.protocol === 'http:' && LOOPBACK_HOSTS.has(base.hostname))
  ) {
    throw new TypeError(
      'createBearerAuthFetch: baseUrl must be an absolute https URL, such as https://api.example.com; http is accepted only for localhost, 127.0.0.1 and [::1].'
    )
  }
  return base
}

/**
 * A test of whether a URL may receive the token: same origin as the base, and under its path.
 *
 * A URL that does not parse may not; neither may one that only starts with the same characters,
 * such as `https://api.example.com.evil.test` for a base of `https://api.example.com`.
 *
 * @param base - The parsed base URL.
 * @returns The test.
 */
function tokenScopeOf(base: URL): (url: string) => boolean {
  const basePath = trimSlashes(base.pathname, false)
  return (url) => {
    let target: URL
    try {
      target = new URL(url)
    } catch {
      return false
    }
    return (
      target.origin === base.origin &&
      (target.pathname === basePath || target.pathname.startsWith(`${basePath}/`))
    )
  }
}

/**
 * The per-request timeout a configuration asks for, refused as `createAuthFetch` refuses it.
 *
 * @param timeout - The option, `undefined` for the default.
 * @returns The timeout in milliseconds, `0` for none.
 * @throws {TypeError} For anything but a number from `0` to `2147483647`.
 */
function timeoutOf(timeout: number | undefined): number {
  const timeoutMs = timeout ?? 30_000
  if (!isTimerDelay(timeoutMs)) {
    throw new TypeError(
      `createBearerAuthFetch: timeout must be a number of milliseconds from 0 to ${MAX_TIMER_DELAY_MS}.`
    )
  }
  return timeoutMs
}

/**
 * The bound of a store call a configuration asks for, refused as the request timeout is.
 *
 * @param storeTimeout - The option, `undefined` for the default.
 * @returns The bound in milliseconds, `0` for none.
 * @throws {TypeError} For anything but a whole number from `0` to `2147483647`.
 */
function storeTimeoutOf(storeTimeout: number | undefined): number {
  const bound = storeTimeout ?? 10_000
  if (!Number.isInteger(bound) || !isTimerDelay(bound)) {
    throw new TypeError(
      `createBearerAuthFetch: storeTimeout must be a whole number of milliseconds from 0 to ${MAX_TIMER_DELAY_MS}.`
    )
  }
  return bound
}

/**
 * Sends one attempt, with the token when one is given.
 *
 * A request that carries the token does not follow a redirect: it is sent with
 * `redirect: 'manual'` (or `'error'` when the caller asked for that), so the 3xx reaches the
 * caller and the token never reaches the redirect's target. That holds only where the runtime's
 * `fetch` honours the option; React Native's may follow redirects natively.
 *
 * @param target - What `fetch` receives as its input.
 * @param init - The planned init; not modified, so a retry can reuse it.
 * @param accessToken - The token to attach, or `undefined` for none.
 * @param timeoutMs - The per-request timeout.
 * @returns The response.
 */
async function send(
  target: RequestInfo | URL,
  init: RequestInit,
  accessToken: string | undefined,
  timeoutMs: number
): Promise<Response> {
  const headers = new Headers(init.headers)
  const sent: RequestInit = { ...init, headers }
  if (accessToken !== undefined) {
    headers.set('Authorization', `Bearer ${accessToken}`)
    sent.redirect = init.redirect === 'error' ? 'error' : 'manual'
  }
  const attempt = attachTimeout(sent, timeoutMs)
  try {
    return await fetch(target, attempt.init)
  } finally {
    attempt.cleanup()
  }
}

/**
 * Releases a response body nobody will read, so the connection goes back to the pool.
 *
 * A body that is already locked or errored refuses the cancel; that refusal is expected and has
 * nothing to report, so it is swallowed here rather than left as an unhandled rejection.
 *
 * Not part of the public API.
 *
 * @param response - The response whose body is dropped.
 */
export async function drain(response: Response): Promise<void> {
  try {
    await response.body?.cancel()
  } catch {
    // Locked or errored: nothing left to release.
  }
}

/**
 * The parsed JSON body of a response, or `undefined` when it is not JSON.
 *
 * @param response - The response, unconsumed.
 * @returns The parsed value, or `undefined`.
 */
async function jsonOf(response: Response): Promise<unknown> {
  try {
    return (await response.json()) as unknown
  } catch {
    return undefined
  }
}

/**
 * Why a refresh answer that is not a 2xx produced no session, read as the cookie wrapper reads it.
 *
 * @param response - The refresh response, unconsumed.
 * @returns `rejected` for a 401 or a 403 naming a terminal account state; `unavailable` otherwise.
 */
async function refreshFailureOf(response: Response): Promise<RefreshFailure> {
  const { status } = response
  // Read before the drain: `clone()` throws on a disturbed body.
  const code = status === 403 ? await readErrorCode(response) : undefined
  void drain(response)
  if (status === 401 || (code !== undefined && TERMINAL_REFRESH_CODES.has(code))) {
    return { ok: false, reason: 'rejected', status }
  }
  return { ok: false, reason: 'unavailable', status }
}

/**
 * Presents the stored refresh token and writes the rotated pair to the store.
 *
 * The write completes before this resolves, so no request is retried with a pair the store does
 * not hold. A write that fails rejects, and the request that waited on it rejects with that error.
 * A pair that arrives after a sign-in or a logout started a new session is not written.
 *
 * @param endpoint - The absolute refresh URL.
 * @param store - The token store.
 * @param credentials - The credentials policy.
 * @param generation - The session generation the rotation started from.
 * @param timeoutMs - The timeout of the refresh request; `0` for none.
 * @param headers - The headers to send, from {@link refreshHeaders}.
 * @returns The outcome; `null` when the store held no pair, or the session it held has ended.
 */
async function performBearerRefresh(
  endpoint: string,
  store: AuthTokenStore,
  credentials: RequestCredentials,
  generation: number,
  timeoutMs: number,
  headers: Headers
): Promise<BearerRefreshOutcome<AuthTokens>> {
  const tokens = await readTokens(store)
  // A sign-in or a logout that began during the read owns the store: its refresh token is not
  // this rotation's to send.
  if (tokens === null || sessionOf(store) !== generation) return null
  const attempt = attachTimeout(
    {
      method: 'POST',
      credentials,
      // The body carries the refresh token: a redirect must not carry it anywhere else.
      redirect: 'manual',
      headers,
      body: JSON.stringify({ refreshToken: tokens.refreshToken })
    },
    timeoutMs
  )
  let response: Response
  let body: unknown
  let failure: RefreshFailure | undefined
  try {
    response = await fetch(endpoint, attempt.init)
    // The timeout runs until the body is read, so an answer that stalls cannot hold every waiter.
    if (response.ok) body = await jsonOf(response)
    else failure = await refreshFailureOf(response)
    // A body cut off by the timeout reads as no body: it is an unreachable refresh, not a 2xx
    // without a pair.
    if (attempt.init.signal?.aborted === true)
      return { ok: false, reason: 'unreachable', status: null }
  } catch {
    // A refresh that outlives the timeout lands here too, so it cannot hold every waiter forever.
    return { ok: false, reason: 'unreachable', status: null }
  } finally {
    attempt.cleanup()
  }
  if (failure !== undefined) return failure
  // A 2xx without a pair is a server not under bearer delivery: nothing to store, and nothing said
  // about the credential.
  if (!hasTokenPair(body)) return { ok: false, reason: 'unavailable', status: response.status }
  return (await persistRotation(store, body, generation)) ? { ok: true, result: body } : null
}

/**
 * Runs a consumer callback, reporting what it throws or rejects with instead of propagating it.
 *
 * @param name - The option name, for the report.
 * @param run - Calls the callback.
 */
function notify(name: string, run: () => unknown): void {
  // An async function runs `run` synchronously, up to its first await, and turns both a throw and
  // a rejection of what it returns into one catch.
  const guarded = async (): Promise<void> => {
    try {
      await run()
    } catch (err: unknown) {
      console.warn(`[nest-auth] ${name} callback threw:`, err)
    }
  }
  void guarded()
}

/**
 * Clears the store of the session a refusal concerns and tells the host, unless a sign-in that
 * began during the clear owns the store now.
 *
 * @param store - The token store.
 * @param generation - The session generation the refused rotation started from.
 * @param onSessionExpired - The host's callback.
 */
async function endRefused(
  store: AuthTokenStore,
  generation: number,
  onSessionExpired: (() => void) | undefined
): Promise<void> {
  const cleared = await clearIfStill(store, generation)
  if (sessionOf(store) === cleared) notify('onSessionExpired', () => onSessionExpired?.())
}

/**
 * The rotation of one wrapper: one refresh per store and session at a time, shared by every wrapper
 * over that store, whose failure tells the host once per rotation rather than once per waiter. A
 * refusal clears the store only while it still holds the session the rotation started from.
 */
function rotatorOf(
  config: BearerAuthFetchConfig,
  refreshUrl: string,
  credentials: RequestCredentials,
  timeoutMs: number,
  headers: Headers
): () => Promise<BearerRefreshOutcome<AuthTokens>> {
  const store = config.tokenStore
  const { onRefreshFailed, onSessionExpired } = config

  async function settle(
    outcome: BearerRefreshOutcome<AuthTokens>,
    generation: number
  ): Promise<BearerRefreshOutcome<AuthTokens>> {
    if (outcome === null || outcome.ok) return outcome
    notify('onRefreshFailed', () => onRefreshFailed?.(outcome))
    // A refusal that arrives after a sign-in or a logout concerns a session the store no longer
    // holds: the store, and whoever signed in since, are left alone.
    if (outcome.reason === 'rejected') await endRefused(store, generation, onSessionExpired)
    return outcome
  }

  async function attempt(generation: number): Promise<BearerRefreshOutcome<AuthTokens>> {
    try {
      return await settle(
        await performBearerRefresh(refreshUrl, store, credentials, generation, timeoutMs, headers),
        generation
      )
    } finally {
      // Runs after at least one await, so always after the `set` below. Generations only grow, so
      // an entry of the same generation is this one, never a newer rotation that replaced it.
      if (rotations.get(store)?.generation === generation) rotations.delete(store)
    }
  }

  return (): Promise<BearerRefreshOutcome<AuthTokens>> => {
    const generation = sessionOf(store)
    const pending = rotations.get(store)
    if (pending?.generation === generation) return pending.promise
    const promise = attempt(generation)
    rotations.set(store, { generation, promise })
    return promise
  }
}

/**
 * The token to retry with: none when a sign-in or a logout ended the session the request was sent
 * under, the stored one when another request already rotated, else a new one.
 *
 * @param store - The store the request's wrapper was built with.
 * @param rotate - The rotation shared by every wrapper over that store.
 * @param writesWhenSent - The write count of the store when the request was sent.
 * @param sessionWhenSent - The session generation of the store when the request was sent.
 * @returns The access token to retry with, or `undefined` for no retry, and the transient failure
 *   of the rotation this request awaited, if there was one.
 */
async function retryToken(
  store: AuthTokenStore,
  rotate: () => Promise<BearerRefreshOutcome<AuthTokens>>,
  writesWhenSent: number,
  sessionWhenSent: number
): Promise<{ token: string | undefined; failure: RefreshFailure | null }> {
  if (sessionOf(store) !== sessionWhenSent) return { token: undefined, failure: null }
  let token: string | undefined
  let failure: RefreshFailure | null = null
  if (writeCountOf(store) !== writesWhenSent) {
    token = (await readTokens(store))?.accessToken
  } else {
    const outcome = await rotate()
    token = outcome?.ok === true ? outcome.result.accessToken : undefined
    if (outcome !== null && !outcome.ok) failure = outcome
  }
  // Whatever was awaited above, a sign-in or a logout since the request was sent ends its retry. A
  // refused rotation clears the store, which is such a change, so only a failure that left the
  // session standing is returned.
  return sessionOf(store) === sessionWhenSent
    ? { token, failure }
    : { token: undefined, failure: null }
}

/** The rotation failure that left a request with its original 401, by the response it got. */
const transientFailures = new WeakMap<Response, RefreshFailure>()

/**
 * The transient failure of the rotation the request behind `response` awaited, when that failure is
 * why it kept its 401: the access token expired and the rotation could not replace it, while the
 * session itself was not refused.
 *
 * Not part of the public API.
 *
 * @param response - What the bearer wrapper returned.
 * @returns The failure, or `undefined` when the 401 is the server's answer about the session.
 */
export function transientFailureOf(response: Response): RefreshFailure | undefined {
  return transientFailures.get(response)
}

/** What the bearer wrapper reads, fixed when the transport is built. */
interface WrapperDeps {
  store: AuthTokenStore
  baseUrl: string
  inScope: (url: string) => boolean
  skip: readonly string[]
  defaultHeaders: Headers
  credentials: RequestCredentials
  timeoutMs: number
  rotate: ReturnType<typeof rotatorOf>
}

/**
 * Builds the wrapper that attaches the stored token and retries once after a rotation.
 *
 * @param deps - What the transport fixed at construction.
 * @returns The wrapper.
 */
function wrapperOf(deps: WrapperDeps): AuthFetch {
  const { store, baseUrl, inScope, skip, defaultHeaders, credentials, timeoutMs, rotate } = deps
  return async (input, init) => {
    const plan = planRequest(input, init, defaultHeaders, credentials)
    const resolved = resolveRequestUrl(input, baseUrl)
    // A `URL` is read once, here: the caller can change it while the store is read or a rotation
    // runs, and what is sent must be what was checked. A `Request` cannot change its url. The retry
    // sends the same `target`, or `plan.spare`: a clone of the `Request` when `init` supplies no body,
    // so its own body is the one sent.
    const target: RequestInfo | URL =
      typeof input === 'string' || input instanceof URL ? resolved : input
    const writes = writeCountOf(store)
    const session = sessionOf(store)
    // The skip list holds the credential-issuing and public routes (and the platform plane), so a
    // dashboard token never goes to them unasked.
    const tokens =
      inScope(resolved) && !shouldSkipRefreshOnUrl(resolved, skip) ? await readTokens(store) : null
    const response = await send(target, plan.init, tokens?.accessToken, timeoutMs)
    if (tokens === null || response.status !== 401) return response
    if (!(await isExpiredSessionResponse(response))) return response
    const { token, failure } = await retryToken(store, rotate, writes, session)
    if (failure !== null) transientFailures.set(response, failure)
    // A stream was read by the first send, so there is nothing left to send again.
    if (token === undefined || !plan.replayable) return response
    return send(plan.spare ?? target, plan.init, token, timeoutMs)
  }
}

/**
 * Builds the bearer wrapper and the rotation the bearer client shares with it.
 *
 * Not part of the public API: {@link createBearerAuthFetch} and `createBearerAuthClient` are.
 *
 * @param config - The bearer configuration.
 * @param plane - Whose session the store holds; the tenant's when omitted. A store already claimed
 *   by the other plane is refused.
 * @returns The transport.
 * @throws {AuthTokenStorePlaneError} When the store belongs to the other plane.
 */
export function createBearerTransport<R extends AuthTokens = BearerAuthResult>(
  config: BearerAuthFetchConfig,
  plane: BearerPlane = tenantPlane()
): BearerTransport<R> {
  const inScope = tokenScopeOf(parseBaseUrl(config.baseUrl))
  // `parseBaseUrl` has already refused a root-relative value, so the leading run is always empty.
  const baseUrl = trimSlashes(config.baseUrl)
  const store = config.tokenStore
  const credentials: RequestCredentials = config.credentials ?? 'omit'
  const timeoutMs = timeoutOf(config.timeout)
  const storeBound = storeTimeoutOf(config.storeTimeout)
  // After every check that can refuse the configuration and before anything touches the store, so a
  // refused client leaves the store as the other plane's client set it.
  claimStore(store, plane.name)
  setStoreTimeout(store, storeBound)
  const routePrefix = trimSlashes(config.routePrefix ?? 'auth', true)
  const skip = plane.skip(config.routePrefix)
  // Read once, like everything else here: the host can change `config` after it built the wrapper.
  // One copy serves the request and the rotation, so the two cannot send different headers.
  const defaultHeaders = mergeHeaders(config.defaultHeaders)
  const url = (path: string): string =>
    [baseUrl, routePrefix, path].filter((part) => part.length > 0).join('/')

  const rotate = rotatorOf(
    config,
    url(plane.refreshRoute),
    credentials,
    timeoutMs,
    refreshHeaders(defaultHeaders)
  )

  const authFetch = wrapperOf({
    store,
    baseUrl,
    inScope,
    skip,
    defaultHeaders,
    credentials,
    timeoutMs,
    rotate
  })

  // The caller names the shape its plane's server answers with; the rotation only needs the pair.
  return { authFetch, rotate: rotate as BearerTransport<R>['rotate'], url, store }
}

/**
 * Create a fetch wrapper for a client that holds its own tokens, such as a React Native app.
 *
 * Every request to `baseUrl` carries `Authorization: Bearer <accessToken>` read from the store,
 * except the routes on the wrapper's skip list: register, login, refresh and logout, the public
 * verification, password-reset, invitation-accept and email-change-confirm routes, the MFA
 * challenge, the two Next.js proxy routes `/api/auth/client-refresh` and `/api/auth/silent-refresh`,
 * and, for a tenant wrapper, the whole platform surface, whose credential is another
 * plane's. Other routes, such as `sessions/*`, `account/delete` and the OAuth token route, are not
 * on it and carry the token. An expired-token 401 rotates the pair once,
 * whatever the number of requests that failed together, writes the new pair to the store, and
 * retries each request once. The store is cleared only when the refresh token is refused, or is asked
 * to clear when it refuses the rotated pair, since the token the server consumed must not stay in it. A request is never
 * retried, and a rotation never writes or clears the store, once a sign-in or a logout has
 * replaced the session it started from.
 *
 * @example
 * ```ts
 * const authFetch = createBearerAuthFetch({
 *   baseUrl: 'https://api.example.com',
 *   tokenStore,
 *   onSessionExpired: () => navigation.navigate('SignIn')
 * })
 *
 * const response = await authFetch('/api/projects')
 * ```
 *
 * @param config - The bearer configuration.
 * @returns A fetch-compatible function.
 * @throws {TypeError} When `baseUrl` is not an absolute http(s) URL, or `timeout` is out of range.
 */
export function createBearerAuthFetch(config: BearerAuthFetchConfig): AuthFetch {
  return createBearerTransport(config).authFetch
}
