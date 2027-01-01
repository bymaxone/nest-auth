/**
 * Typed authentication client for the @bymax-one/nest-auth library.
 *
 * Wraps {@link createAuthFetch} with method-shaped helpers for every
 * standard auth flow (login, register, logout, refresh, getMe, MFA
 * challenge, password reset). Designed for the cookie-mode default —
 * HttpOnly cookies do the actual authentication, the methods just
 * compose the right URL, body, and method verb.
 *
 * Zero runtime dependencies beyond `fetch` and the shared subpath.
 */

import {
  AUTH_DASHBOARD_ROUTES,
  AUTH_MFA_ROUTES,
  AUTH_PASSWORD_ROUTES,
  trimSlashes,
  AuthClientError,
  type AuthUserClient,
  type LoginResult,
  type MfaChallengeResult,
  type AuthResult,
  type CodeDelivery,
  type RegisterResult
} from '@bymax-one/nest-auth/shared'

import { parseErrorBody } from '../shared/utils/error-body'
import { isTimerDelay } from '../shared/utils/timer-delay'
import { capabilitiesCall, type CapabilitiesCall } from './capabilitiesCall'
import { type AuthFetch, type AuthFetchConfig, createAuthFetch } from './createAuthFetch'
import { dashboardCalls, type DashboardCalls } from './dashboardCalls'
import { underRefreshLock } from './refreshLock'
import { tenantProbeCall, type TenantProbeCall } from './tenantProbeCall'
import { throwIfTransient } from './transientRefresh'

/** The request timeout when the configuration gives none, and the wait for the refresh lock. */
const DEFAULT_TIMEOUT_MS = 30_000

/**
 * Configuration accepted by {@link createAuthClient}.
 *
 * Same surface as {@link AuthFetchConfig} plus a required `baseUrl` —
 * the typed client always issues requests to a known server origin so
 * the per-method URL composition is unambiguous.
 */
export interface AuthClientConfig extends Omit<AuthFetchConfig, 'baseUrl'> {
  /**
   * Absolute base URL of the @bymax-one/nest-auth server
   * (e.g. `'https://api.example.com'`). The trailing slash is
   * optional; both forms are normalized internally.
   */
  baseUrl: string

  /**
   * Optional route prefix mounted by the consumer's NestJS app. When
   * the server uses a non-default `routePrefix`, mirror it here so
   * that the client targets the right URLs. Default: `'auth'`.
   */
  routePrefix?: string

  /**
   * Optional pre-built fetch wrapper. When provided, the client uses
   * this wrapper instead of building one from `baseUrl`/`credentials`/
   * `defaultHeaders`. Useful for tests or for sharing a single
   * wrapper across multiple clients (dashboard + platform).
   */
  authFetch?: AuthFetch
}

/**
 * Payload accepted by {@link AuthClient.register}.
 *
 * Mirrors the `RegisterDto` exposed by the server controller. Field
 * names match exactly so consumers can spread an existing form state
 * into the call without renaming.
 */
export interface RegisterInput {
  /** User's primary email address. */
  email: string
  /** Plaintext password — server hashes immediately on receipt. */
  password: string
  /** Display name. */
  name: string
  /**
   * Tenant identifier scoping the new account.
   *
   * Optional here because whether it is required is the DEPLOYMENT's answer, not this type's:
   * the server requires it when no `tenantIdResolver` is configured and **refuses** it when one
   * is, answering `auth.validation` with a `tenantId` field detail in both directions. A static
   * shape cannot be right for both, and a type that guessed would contradict the server with more
   * authority than the server has. Send it, or do not, according to the deployment you talk to.
   */
  tenantId?: string
}

/**
 * Payload accepted by {@link AuthClient.login}.
 */
export interface LoginInput {
  /** User's primary email address. */
  email: string
  /** Plaintext password — server hashes immediately on receipt. */
  password: string
  /**
   * Tenant identifier the login attempt is scoped to.
   *
   * Optional for the reason {@link RegisterInput.tenantId} gives: whether it is required is the
   * deployment's answer, not this type's.
   */
  tenantId?: string
}

/**
 * Fields shared by every reset-password flow.
 *
 * The wire-shape variants below extend this and add exactly one of
 * `token`, `otp`, or `verifiedToken` — TypeScript then rejects calls
 * that try to combine them.
 */
interface ResetPasswordBase {
  /** Email address of the account being reset. */
  email: string
  /**
   * Tenant the account belongs to.
   *
   * Optional for the reason {@link RegisterInput.tenantId} gives: whether it is required is the
   * deployment's answer, not this type's.
   */
  tenantId?: string
  /** New plaintext password — server hashes immediately. Min 8 chars, max 128. */
  newPassword: string
}

/**
 * Payload accepted by {@link AuthClient.resetPassword}.
 *
 * Discriminated union: callers must supply exactly one of `token`,
 * `otp`, or `verifiedToken`. The server's `ResetPasswordDto`
 * cross-validates the choice; the union shape lifts that constraint
 * into the type system so misuse is caught at compile time rather
 * than as a runtime 400.
 */
export type ResetPasswordInput =
  | (ResetPasswordBase & { token: string; otp?: never; verifiedToken?: never })
  | (ResetPasswordBase & { otp: string; token?: never; verifiedToken?: never })
  | (ResetPasswordBase & { verifiedToken: string; token?: never; otp?: never })

/**
 * Public method surface of the typed auth client.
 */
export interface AuthClient extends DashboardCalls, CapabilitiesCall, TenantProbeCall {
  /**
   * Submit credentials and receive either a full {@link AuthResult}
   * or an {@link MfaChallengeResult} when the account requires MFA.
   *
   * @returns A discriminated {@link LoginResult} — branch on
   *   `'mfaRequired' in result` to handle the MFA case.
   */
  login(input: LoginInput): Promise<LoginResult>

  /**
   * Register a new local account. The server may auto-login on
   * success or require email verification before login is permitted,
   * depending on `emailVerification.required`.
   */
  register(data: RegisterInput): Promise<RegisterResult>

  /** Revoke the current session and clear the auth cookies server-side. */
  logout(): Promise<void>

  /**
   * Manually rotate the refresh token. The auto-refresh in
   * {@link createAuthFetch} handles this automatically on 401, so
   * call this only for explicit refresh flows.
   */
  refresh(): Promise<AuthResult>

  /**
   * Fetch the currently authenticated user.
   *
   * @param init - An aborted `signal` cancels the request.
   */
  getMe(init?: { signal?: AbortSignal }): Promise<AuthUserClient>

  /**
   * Change the signed-in account's own display name.
   *
   * The account comes from the access token, never from the call. The server stores the name as
   * given, as plain text, so whatever renders it must escape it.
   *
   * @param name - The new name: 2 to 128 characters.
   * @returns The account as `getMe` returns it, with the new name.
   * @throws {AuthClientError} With the server's status when it refuses the name or the session.
   */
  updateProfile(name: string): Promise<AuthUserClient>

  /**
   * Complete an MFA challenge by submitting the temp token returned
   * from `login` together with either a 6-digit TOTP code or a
   * recovery code in `xxxx-xxxx-xxxx` format.
   */
  mfaChallenge(tempToken: string, code: string): Promise<AuthResult>

  /**
   * Initiate a password reset. The server returns 200 regardless of
   * whether the email is registered — the response carries no signal
   * either way (anti-enumeration design).
   *
   * `tenantId` is optional for the reason {@link RegisterInput.tenantId} gives. It stays a
   * positional parameter rather than moving into an object so the widening breaks no caller:
   * it is last, so every existing two-argument call still compiles.
   */
  forgotPassword(email: string, tenantId?: string): Promise<CodeDelivery>

  /**
   * Ask for another password-reset code. Answers the same for every address, registered or not.
   */
  resendResetOtp(email: string, tenantId?: string): Promise<CodeDelivery>

  /**
   * Ask for another e-mail verification code. Answers the same for every address, registered or
   * not.
   */
  resendVerification(email: string, tenantId?: string): Promise<CodeDelivery>

  /**
   * Submit a new password using one of the three reset flows:
   * token, OTP, or verified-token. See {@link ResetPasswordInput}
   * for the mutual-exclusivity rule.
   */
  resetPassword(input: ResetPasswordInput): Promise<void>
}

/**
 * Trim trailing slashes from `baseUrl` so concatenation with route
 * paths produces exactly one separator regardless of the input form.
 */
function normalizeBaseUrl(baseUrl: string): string {
  return trimSlashes(baseUrl, false)
}

/**
 * Trim trailing slashes from the optional route prefix and reject
 * leading slashes; the join routine adds the separator itself.
 */
function normalizeRoutePrefix(prefix: string): string {
  return trimSlashes(prefix, true)
}

/**
 * Serialize a value to the JSON body wire format.
 *
 * Centralized so the serialization choice is consistent and so a
 * future migration (e.g. to a wire codec) only touches one place.
 */
function jsonBody(value: unknown): string {
  return JSON.stringify(value)
}

/**
 * Throw the canonical {@link AuthClientError} for a non-OK response,
 * carrying the parsed error body when present. Caller is responsible
 * for branching on `response.ok` first.
 */
function throwAuthError(response: Response, text: string): never {
  const body = parseErrorBody(text, response)
  const message = body?.message ?? `Request failed with status ${response.status}`
  throw new AuthClientError(message, response.status, body)
}

/**
 * Read the response body, parse it as JSON when present, and throw
 * an {@link AuthClientError} on non-2xx — the canonical translation
 * between HTTP transport and the typed client surface.
 *
 * `T` is asserted, not validated. Callers receive whatever the
 * server returned; if the server contract drifts, the burden of
 * detection is on integration tests, not this helper.
 *
 * An empty body on a 2xx response is treated as a protocol error —
 * callers that opted into `post<T>()` are expecting a JSON payload.
 * Void endpoints must route through {@link expectNoContent} instead.
 */
export async function parseJsonOrThrow<T>(response: Response): Promise<T> {
  const text = await response.text()
  if (!response.ok) {
    throwAuthError(response, text)
  }

  if (text.length === 0) {
    throw new AuthClientError(
      `Response from ${response.url} was empty — expected a JSON body`,
      response.status
    )
  }
  try {
    return JSON.parse(text) as T
  } catch {
    throw new AuthClientError(`Response from ${response.url} is not valid JSON`, response.status)
  }
}

/**
 * Treat any 2xx response as success and discard its body. Used by
 * endpoints whose answer carries nothing the caller needs (logout,
 * reset-password) — saves callers the boilerplate of
 * awaiting the body just to discard it.
 */
export async function expectNoContent(response: Response): Promise<void> {
  if (!response.ok) {
    const text = await response.text()
    throwAuthError(response, text)
  }
  // Deliberately NOT awaited. Draining releases the connection in runtimes that hold it
  // open until the stream ends, and nothing downstream needs the drain to have COMPLETED —
  // the status has already been read. Under request interception (MSW, undici in jsdom)
  // the promise this returns never settles, so awaiting it deadlocks every call whose
  // response carries a body. `/auth/refresh` carries one on success as well as on failure,
  // which put the deadlock on the happy path at every rotation and made the refresh path
  // untestable.
  void response.body?.cancel().catch(() => undefined)
}

/**
 * Build the full URL for a given controller-relative route.
 *
 * Handles the common case (relative route under the prefix) and the
 * absolute-path case (proxy routes that already start with `/`,
 * e.g. `'/api/auth/client-refresh'`) without forcing the caller to
 * duplicate the prefix.
 */
function buildUrl(baseUrl: string, routePrefix: string, path: string): string {
  if (path.startsWith('/')) {
    return `${baseUrl}${path}`
  }
  return routePrefix.length > 0 ? `${baseUrl}/${routePrefix}/${path}` : `${baseUrl}/${path}`
}

/**
 * A fetch wrapper and the composer of the URLs it is called with. Not part of the public API.
 */
export interface AuthTransport {
  /** The fetch wrapper every request goes through. */
  readonly authFetch: AuthFetch
  /** Turns a route into the whole request URL. */
  readonly url: (path: string) => string
}

/**
 * The options this client hands to the fetch wrapper it builds.
 *
 * Every option is read by name: a config may be a class instance with getters, or inherit its
 * options from a prototype, and an object rest copies neither. An option the caller left out
 * reaches the wrapper as `undefined`, which it treats as absent. `Object.assign` carries those
 * `undefined` values past `exactOptionalPropertyTypes`, which a literal would not.
 *
 * There is deliberately NO `baseUrl`: this client composes the full URL itself in `url()`, and
 * `createAuthFetch` prepends its own `baseUrl` to any input that is not absolute, so passing it
 * here applied the base TWICE (`/api/api/auth/*`, a 404 on every call under a same-origin base).
 * An absolute base hid it, because the second prepend is skipped for `^https?://` inputs, which is
 * why tests with an absolute base and a stub `authFetch` stayed green.
 *
 * @param config - The client configuration.
 * @param routePrefix - The normalized route prefix.
 * @returns The wrapper's configuration.
 */
function wrapperOptions(config: AuthClientConfig, routePrefix: string): AuthFetchConfig {
  return Object.assign<AuthFetchConfig, Partial<Record<keyof AuthFetchConfig, unknown>>>(
    { routePrefix },
    {
      refreshEndpoint: config.refreshEndpoint,
      credentials: config.credentials,
      defaultHeaders: config.defaultHeaders,
      onSessionExpired: config.onSessionExpired,
      onRefreshFailed: config.onRefreshFailed,
      timeout: config.timeout
    }
  )
}

/**
 * The fetch wrapper and the URL composer a typed client works through.
 *
 * Shared by {@link createAuthClient} and `createWorkspaceClient`, so the two compose every URL, and
 * share the refresh logic, the same way. Not part of the public API.
 *
 * @param config - The client configuration.
 * @returns The refreshing fetch, and the function that turns a route into the whole request URL.
 */
export function resolveTransport(config: AuthClientConfig): AuthTransport {
  const baseUrl = normalizeBaseUrl(config.baseUrl)
  const routePrefix = normalizeRoutePrefix(config.routePrefix ?? 'auth')

  // Build the underlying fetch wrapper with its own dedup state.
  // When the caller supplies `authFetch`, reuse it as-is so that
  // dashboard + platform clients can share a single dedup slot when
  // they share a backend.
  const authFetch: AuthFetch =
    config.authFetch ?? createAuthFetch(wrapperOptions(config, routePrefix))

  // Every request URL is composed here, base included, and handed to the wrapper whole. A
  // caller-supplied `authFetch` may still carry its own `baseUrl` for its own callers; what it
  // receives from this client is already absolute-or-fully-composed, and `createAuthFetch`
  // leaves such an input alone.
  const url = (path: string): string => buildUrl(baseUrl, routePrefix, path)
  return { authFetch, url }
}

/**
 * Whether a value is a number the countdown of a screen can use: finite and not negative.
 *
 * @param value - Any parsed JSON value.
 * @returns `true` for a finite number of at least zero.
 */
function isSeconds(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0
}

/**
 * Check that a server answer is a {@link CodeDelivery}, so a screen never counts down from a value
 * that is not a number.
 *
 * @param value - The parsed answer, or the `emailVerification` of a registration.
 * @returns A new object holding the two numbers, so a field the server added is not carried on.
 * @throws {AuthClientError} 502 when either number is missing, not a number, or negative.
 */
function codeDeliveryOf(value: unknown): CodeDelivery {
  const { expiresInSeconds, resendAvailableInSeconds } = (value ?? {}) as Partial<
    Record<keyof CodeDelivery, unknown>
  >
  if (!isSeconds(expiresInSeconds) || !isSeconds(resendAvailableInSeconds)) {
    throw new AuthClientError(
      'The answer is not a code delivery (expiresInSeconds and resendAvailableInSeconds must be ' +
        'finite numbers of at least zero) — server contract mismatch',
      502
    )
  }
  return { expiresInSeconds, resendAvailableInSeconds }
}

/**
 * The session a registration answered with, once its code delivery, when present, is checked.
 *
 * @param result - The parsed answer of `register`.
 * @returns The same answer.
 * @throws {AuthClientError} 502 when `emailVerification` is present and is not a code delivery.
 */
function registeredOf(result: RegisterResult): RegisterResult {
  if (result.emailVerification !== undefined) codeDeliveryOf(result.emailVerification)
  return result
}

/**
 * The three calls that mail a code, each checked to answer a {@link CodeDelivery}.
 *
 * @param post - The JSON `POST` of the client.
 * @returns `forgotPassword`, `resendResetOtp` and `resendVerification`.
 */
function codeDeliveryCalls(
  post: <T>(path: string, body: unknown) => Promise<T>
): Pick<AuthClient, 'forgotPassword' | 'resendResetOtp' | 'resendVerification'> {
  const delivered = async (path: string, email: string, tenantId?: string): Promise<CodeDelivery> =>
    codeDeliveryOf(await post<unknown>(path, { email, tenantId }))
  return {
    forgotPassword: (email, tenantId) =>
      delivered(AUTH_PASSWORD_ROUTES.forgotPassword, email, tenantId),
    resendResetOtp: (email, tenantId) => delivered(AUTH_PASSWORD_ROUTES.resendOtp, email, tenantId),
    resendVerification: (email, tenantId) =>
      delivered(AUTH_DASHBOARD_ROUTES.resendVerification, email, tenantId)
  }
}

/**
 * The session an MFA challenge answered with.
 *
 * @param result - The challenge answer.
 * @returns The session.
 * @throws {AuthClientError} 502 when the answer is another challenge.
 */
function sessionOf(result: AuthResult | MfaChallengeResult): AuthResult {
  if ('mfaRequired' in result) {
    // The server should never return a fresh challenge in
    // response to a challenge submission. Treat it as a
    // protocol error so the caller sees an actionable failure
    // rather than receiving a malformed `AuthResult`.
    throw new AuthClientError(
      'MFA challenge endpoint returned another challenge — server contract mismatch',
      502
    )
  }
  return result
}

/**
 * Build a typed {@link AuthClient} bound to a specific server.
 *
 * @example
 * ```ts
 * const auth = createAuthClient({
 *   baseUrl: 'https://api.example.com',
 *   onSessionExpired: () => router.push('/sign-in')
 * })
 *
 * const result = await auth.login({
 *   email: 'user@example.com',
 *   password: 'pw',
 *   tenantId: 'default'
 * })
 * if ('mfaRequired' in result) {
 *   const final = await auth.mfaChallenge(result.mfaTempToken, '123456')
 * }
 * ```
 */
export function createAuthClient(config: AuthClientConfig): AuthClient {
  const transport = resolveTransport(config)
  const timeout = config.timeout ?? DEFAULT_TIMEOUT_MS
  const client = clientOver(transport, isTimerDelay(timeout) ? timeout : DEFAULT_TIMEOUT_MS)
  // An explicit refresh presents the same cookie as the automatic one, so it takes the same lock
  // of its own URL: the pages of an origin refresh one at a time. The wait is bounded like a
  // request, `0` waits without a bound, and a wait that runs out is a refresh that could not be
  // reached, with the status of every failure that decided nothing about the session.
  return {
    ...client,
    refresh: () =>
      underRefreshLock(
        transport.url(AUTH_DASHBOARD_ROUTES.refresh),
        isTimerDelay(timeout) ? timeout : DEFAULT_TIMEOUT_MS,
        client.refresh,
        () => {
          throw new AuthClientError('Refresh failed: unreachable', 0)
        }
      )
  }
}

/**
 * The two calls on the signed-in account itself: `getMe` reads `me`, `updateProfile` patches it.
 *
 * @param transport - The fetch wrapper every request goes through, and the route composer.
 * @returns The methods, to be spread into the client.
 */
function meCalls({ authFetch, url }: AuthTransport): Pick<AuthClient, 'getMe' | 'updateProfile'> {
  const me = (): string => url(AUTH_DASHBOARD_ROUTES.me)
  return {
    // A 401 the wrapper left because the refresh could not answer is not the server's word on the
    // session, so it surfaces as the refresh's failure and not as an expired session.
    getMe: async (init): Promise<AuthUserClient> => {
      const response = await authFetch(me(), { method: 'GET', signal: init?.signal ?? null })
      throwIfTransient(response)
      return parseJsonOrThrow<AuthUserClient>(response)
    },
    updateProfile: async (name) =>
      parseJsonOrThrow<AuthUserClient>(
        await authFetch(me(), { method: 'PATCH', body: jsonBody({ name }) })
      )
  }
}

/**
 * The typed methods of an {@link AuthClient}, over any fetch wrapper and URL composer.
 *
 * Separate from {@link createAuthClient} so the bearer client reuses the methods without
 * {@link resolveTransport}, which would bring the cookie wrapper into its bundle. Not part of the
 * public API.
 *
 * @param transport - The fetch wrapper every request goes through, and the composer that turns a
 *   route into the whole request URL.
 * @param timeoutMs - The request timeout the calls that bypass the wrapper honour; `0` sets none.
 * @returns The client.
 */
export function clientOver({ authFetch, url }: AuthTransport, timeoutMs: number): AuthClient {
  const probeDeps = { url, read: parseJsonOrThrow, timeoutMs }
  const send = (path: string, body: unknown): Promise<Response> =>
    authFetch(url(path), { method: 'POST', body: jsonBody(body) })
  const post = async <T>(path: string, body: unknown): Promise<T> =>
    parseJsonOrThrow<T>(await send(path, body))
  const postNoContent = async (path: string, body: unknown): Promise<void> =>
    expectNoContent(await send(path, body))

  return {
    ...dashboardCalls({ post, postNoContent, url }),
    ...capabilitiesCall(
      { send: (path, init) => authFetch(url(path), init), read: parseJsonOrThrow },
      AUTH_DASHBOARD_ROUTES.capabilities
    ),
    ...tenantProbeCall(probeDeps, AUTH_DASHBOARD_ROUTES.tenantProbe),
    // Arrows that only hand off to an async helper: neither can throw synchronously, so each still
    // answers with a promise, as an async method would.
    login: (input) => post<LoginResult>(AUTH_DASHBOARD_ROUTES.login, input),
    register: async (data) =>
      registeredOf(await post<RegisterResult>(AUTH_DASHBOARD_ROUTES.register, data)),
    logout: () => postNoContent(AUTH_DASHBOARD_ROUTES.logout, {}),
    refresh: () => post<AuthResult>(AUTH_DASHBOARD_ROUTES.refresh, {}),
    ...meCalls({ authFetch, url }),
    ...codeDeliveryCalls(post),

    mfaChallenge: async (tempToken, code) =>
      sessionOf(
        await post<AuthResult | MfaChallengeResult>(AUTH_MFA_ROUTES.challenge, {
          mfaTempToken: tempToken,
          code
        })
      ),

    async resetPassword(input): Promise<void> {
      // The server requires exactly one of token/otp/verifiedToken; the typed surface enforces the
      // surrounding fields, and mutual exclusivity is checked server-side and surfaced as an
      // AuthClientError when violated.
      const { email, newPassword, tenantId, token, otp, verifiedToken } = input
      return postNoContent(AUTH_PASSWORD_ROUTES.resetPassword, {
        email,
        newPassword,
        tenantId,
        token,
        otp,
        verifiedToken
      })
    }
  }
}
