/**
 * Typed client for a platform administrator console: the bearer flows of the platform plane.
 *
 * This client speaks the bearer flows only, so it needs the server's `platform.tokenDelivery` to be
 * `'bearer'` (the default): the server then answers every platform sign-in with the token pair in
 * the body, whatever the dashboard's `tokenDelivery`. With `platform.tokenDelivery: 'cookie'` the
 * body carries no token and a browser console talks to the platform routes with its cookies and
 * `credentials: 'include'`, not with this client. The pair lives in a host-supplied
 * {@link AuthTokenStore} that belongs to this plane alone, and the rotation, the single-flight and
 * the store discipline are the bearer client's, pointed at `platform/refresh`. Client layer:
 * shipped as its own function, so a tenant-only consumer bundles none of it.
 */

import {
  AUTH_PLATFORM_MFA_ROUTES,
  AUTH_PLATFORM_ROUTES,
  type PlatformMeClient,
  type MfaChallengeResult,
  type MfaSetupClient,
  type PlatformAuthResult,
  type WsTicketClient
} from '@bymax-one/nest-auth/shared'

import { expectNoContent, parseJsonOrThrow } from './createAuthClient'
import { type AuthFetch } from './createAuthFetch'
import { logoutWith, readMe, refreshErrorOf } from './createBearerAuthClient'
import {
  type BearerAuthFetchConfig,
  type BearerPlane,
  type BearerRefreshOutcome,
  createBearerTransport
} from './createBearerAuthFetch'
import { platformSkipSuffixes } from './platformSkipSuffixes'
import { type AuthTokenStore, persistAuthResult } from './tokenStore'

/**
 * The platform plane: its own refresh route, and a skip list that lets its own token through. A
 * function for the reason `tenantPlane` is one: a bundle that imports another client must not keep
 * it.
 */
function platformPlane(): BearerPlane {
  return {
    name: 'platform',
    refreshRoute: AUTH_PLATFORM_ROUTES.refresh,
    skip: platformSkipSuffixes
  }
}

/** Configuration of {@link createPlatformAuthClient}: the bearer wrapper's. */
export type PlatformAuthClientConfig = BearerAuthFetchConfig

/**
 * What the server answers a platform sign-in or refresh with: the administrator and BOTH tokens.
 *
 * The refresh token is a credential that outlives the access token by days. Present it only to
 * the refresh and logout routes, and never log it or place it in a URL.
 */
export interface PlatformBearerAuthResult extends PlatformAuthResult {
  /** Opaque refresh token, rotated on every refresh. */
  refreshToken: string
}

/** Credentials of a platform administrator. */
export interface PlatformLoginInput {
  /** The administrator's email address. */
  email: string
  /** The administrator's password. */
  password: string
}

/**
 * The typed client of the platform plane.
 *
 * Every flow that returns a session writes the pair to the store before it resolves, and `logout()`
 * clears the store whatever the server answers.
 */
export interface PlatformAuthClient {
  /**
   * Signs in. A full result is written to the store before this resolves.
   *
   * When the administrator has MFA the answer is a challenge instead, and the store is left
   * untouched. Its `mfaTempToken` is a credential: keep it in memory, hand it to
   * {@link PlatformAuthClient.mfaChallenge} with the code, and never store or log it.
   *
   * @throws {AuthClientError} With the server's status and code.
   */
  login(input: PlatformLoginInput): Promise<PlatformBearerAuthResult | MfaChallengeResult>

  /**
   * Completes a sign-in that asked for MFA; the pair is written to the store before this resolves.
   *
   * @param tempToken - The `mfaTempToken` the login answered with.
   * @param code - The TOTP code or a recovery code.
   * @throws {AuthClientError} With the server's status and code.
   */
  mfaChallenge(tempToken: string, code: string): Promise<PlatformBearerAuthResult>

  /**
   * Presents the stored refresh token and writes the rotated pair to the store.
   *
   * Joins a rotation of the same store and session already under way rather than presenting the
   * token twice.
   *
   * @throws {AuthClientError} With status 401 when the store is empty, and the status it answered
   *   (`401`, or a `403` whose code ends the session) when the server refused the token (the store is
   *   then cleared); with the server's status for a 5xx or 429; with status
   *   `0` when the server could not be reached or answered anything else (a `403` or a `404` from a
   *   proxy included), since that decided nothing about the session.
   */
  refresh(): Promise<PlatformBearerAuthResult>

  /**
   * Revokes the session on the server, then clears the store whatever the server answers. A
   * failed answer still rejects, so the caller knows the server did not confirm the revocation.
   * With an empty store nothing is sent.
   */
  logout(): Promise<void>

  /**
   * The signed-in administrator.
   *
   * @param init - Optional abort signal.
   * @throws {AuthClientError} With status 401 when no valid session exists.
   */
  getMe(init?: { signal?: AbortSignal }): Promise<PlatformMeClient>

  /**
   * Mints a single-use ticket for this administrator's WebSocket upgrade.
   *
   * @throws {AuthClientError} With status 401 when no valid session exists, and the `auth.*` code
   *   the server answers when the second factor is unmet or the account is blocked.
   */
  getWsTicket(): Promise<WsTicketClient>

  /**
   * Ends every session of the signed-in administrator on the server, this one included.
   * Resolves with nothing (204).
   *
   * The store is left as it is, but the tokens in it are dead: the server refuses the access token
   * at once, and the rotation that follows is refused too, which clears the store and reaches
   * `onSessionExpired`. Call `logout()` to clear the store now.
   *
   * @throws {AuthClientError} With the server's status and code.
   */
  revokeAllSessions(): Promise<void>

  /**
   * Starts TOTP enrollment and returns the secret, the QR URI and the recovery codes.
   *
   * Show them once: nothing returns them again, and they belong in no storage.
   *
   * @param input - `password`, for a deployment that re-asks it before enrollment.
   * @throws {AuthClientError} With the server's status and code.
   */
  setupMfa(input?: { password?: string }): Promise<MfaSetupClient>

  /**
   * Finishes enrollment with the first valid 6-digit code. Resolves with nothing (204).
   *
   * The server ends every session of the account, this one too: sign in again afterwards.
   *
   * @throws {AuthClientError} With the server's status and code.
   */
  verifyEnableMfa(code: string): Promise<void>

  /**
   * Turns MFA off, proven with a fresh 6-digit code. Resolves with nothing (204).
   *
   * The server ends every session of the account, this one too.
   *
   * @throws {AuthClientError} With the server's status and code.
   */
  disableMfa(code: string): Promise<void>

  /**
   * Replaces the recovery codes, proven with a fresh 6-digit code, and returns the new ones.
   *
   * @throws {AuthClientError} With the server's status and code.
   */
  regenerateMfaRecoveryCodes(code: string): Promise<{ recoveryCodes: string[] }>

  /** The wrapper this client sends through, for the host's own calls to the same server. */
  readonly authFetch: AuthFetch
}

/**
 * The result of a rotation, or the error it failed with.
 *
 * @param outcome - What the rotation produced.
 * @returns The new result.
 * @throws {AuthClientError} When it produced none.
 */
function resultOf(
  outcome: BearerRefreshOutcome<PlatformBearerAuthResult>
): PlatformBearerAuthResult {
  if (outcome?.ok === true) return outcome.result
  throw refreshErrorOf(outcome, 'No platform session to refresh')
}

/**
 * Writes a platform answer's token pair to the store, and returns the answer.
 *
 * @param store - The platform store.
 * @param result - What the server answered.
 * @returns The same answer, once the store has finished writing.
 */
async function persisted(
  store: AuthTokenStore,
  result: PlatformBearerAuthResult
): Promise<PlatformBearerAuthResult> {
  await persistAuthResult(store, result)
  return result
}

/** POSTs a JSON body to a platform route through the wrapper. */
function postTo(
  authFetch: AuthFetch,
  url: (path: string) => string,
  path: string,
  body: unknown
): Promise<Response> {
  return authFetch(url(path), { method: 'POST', body: JSON.stringify(body) })
}

/**
 * The session revocation and MFA management calls: the routes its own token authorizes.
 *
 * @param authFetch - The platform wrapper.
 * @param url - Builds an absolute URL from a route.
 * @returns The calls, ready to spread into the client.
 */
function managementCalls(
  authFetch: AuthFetch,
  url: (path: string) => string
): Pick<
  PlatformAuthClient,
  'revokeAllSessions' | 'setupMfa' | 'verifyEnableMfa' | 'disableMfa' | 'regenerateMfaRecoveryCodes'
> {
  const send = (path: string, body: unknown): Promise<Response> =>
    postTo(authFetch, url, path, body)
  return {
    revokeAllSessions: async () =>
      expectNoContent(
        await authFetch(url(AUTH_PLATFORM_ROUTES.revokeAllSessions), { method: 'DELETE' })
      ),
    setupMfa: async (input) =>
      parseJsonOrThrow<MfaSetupClient>(
        await send(AUTH_PLATFORM_MFA_ROUTES.setup, { password: input?.password })
      ),
    verifyEnableMfa: async (code) =>
      expectNoContent(await send(AUTH_PLATFORM_MFA_ROUTES.verifyEnable, { code })),
    disableMfa: async (code) =>
      expectNoContent(await send(AUTH_PLATFORM_MFA_ROUTES.disable, { code })),
    regenerateMfaRecoveryCodes: async (code) =>
      parseJsonOrThrow<{ recoveryCodes: string[] }>(
        await send(AUTH_PLATFORM_MFA_ROUTES.recoveryCodes, { code })
      )
  }
}

/**
 * Build a typed client for a platform administrator console.
 *
 * The server must have `controllers.platform: true`. The store must be dedicated to this plane: a
 * store a tenant bearer client was built over is refused, and so is the reverse.
 *
 * @example
 * ```ts
 * const platform = createPlatformAuthClient({
 *   baseUrl: 'https://api.example.com',
 *   tokenStore: platformStore,
 *   onSessionExpired: () => navigation.navigate('PlatformSignIn')
 * })
 *
 * const result = await platform.login({ email, password })
 * if ('mfaRequired' in result) await platform.mfaChallenge(result.mfaTempToken, code)
 * ```
 *
 * @param config - The bearer configuration.
 * @returns The client.
 * @throws {TypeError} When `baseUrl` is not an absolute http(s) URL, or `timeout` is out of range.
 * @throws {AuthTokenStorePlaneError} When the store already belongs to the tenant plane.
 */
export function createPlatformAuthClient(config: PlatformAuthClientConfig): PlatformAuthClient {
  const { authFetch, rotate, url, store } = createBearerTransport<PlatformBearerAuthResult>(
    config,
    platformPlane()
  )
  const post = async <T>(path: string, body: unknown): Promise<T> =>
    parseJsonOrThrow<T>(await postTo(authFetch, url, path, body))

  return {
    authFetch,
    async login(input): Promise<PlatformBearerAuthResult | MfaChallengeResult> {
      const result = await post<PlatformBearerAuthResult | MfaChallengeResult>(
        AUTH_PLATFORM_ROUTES.login,
        input
      )
      return 'mfaRequired' in result ? result : persisted(store, result)
    },
    mfaChallenge: async (tempToken, code) =>
      persisted(
        store,
        await post<PlatformBearerAuthResult>(AUTH_PLATFORM_ROUTES.mfaChallenge, {
          mfaTempToken: tempToken,
          code
        })
      ),
    refresh: async () => resultOf(await rotate()),
    logout: () => logoutWith(authFetch, url(AUTH_PLATFORM_ROUTES.logout), store),
    ...managementCalls(authFetch, url),
    getWsTicket: () => post<WsTicketClient>(AUTH_PLATFORM_ROUTES.wsTicket, {}),
    getMe: async (init) =>
      readMe<PlatformMeClient>(
        await authFetch(url(AUTH_PLATFORM_ROUTES.me), {
          method: 'GET',
          signal: init?.signal ?? null
        })
      )
  }
}
