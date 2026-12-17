/**
 * Typed bearer-mode client: the {@link AuthClient} flows for a host that holds its own tokens.
 *
 * Built on {@link createBearerTransport}, so the wrapper, the explicit `refresh()` and the
 * automatic rotation share one single-flight per store and session. Every flow that returns a
 * session writes the pair to the store before it resolves, and `logout()` clears the store
 * whatever the server answers. Shipped as a separate function, so a cookie-mode consumer bundles
 * none of it.
 */

import {
  AUTH_DASHBOARD_ROUTES,
  AuthClientError,
  type BearerAuthResult,
  type RegisterResult,
  type BearerLoginResult
} from '@bymax-one/nest-auth/shared'

import { type AuthClient, clientOver, expectNoContent } from './createAuthClient'
import { type AuthFetch, type RefreshFailure } from './createAuthFetch'
import {
  type BearerAuthFetchConfig,
  type BearerRefreshOutcome,
  createBearerTransport
} from './createBearerAuthFetch'
import {
  type AuthTokens,
  type AuthTokenStore,
  clearIfStill,
  persistAuthResult,
  readTokens,
  sessionOf
} from './tokenStore'

/** Configuration of {@link createBearerAuthClient}: the same as the bearer wrapper's. */
export type BearerAuthClientConfig = BearerAuthFetchConfig

/**
 * The typed client under bearer delivery.
 *
 * The same methods as {@link AuthClient}, each returning the token pair as well, so it can be
 * handed to `AuthProvider` unchanged.
 */
export interface BearerAuthClient extends AuthClient {
  /** As {@link AuthClient.login}; a full result is written to the store before this resolves. */
  login(input: Parameters<AuthClient['login']>[0]): Promise<BearerLoginResult>

  /** As {@link AuthClient.register}; the pair is written to the store before this resolves. */
  register(
    data: Parameters<AuthClient['register']>[0]
  ): Promise<BearerAuthResult & Pick<RegisterResult, 'emailVerification'>>

  /**
   * Presents the stored refresh token and writes the rotated pair to the store.
   *
   * Joins a rotation of the same store and session already under way rather than presenting the
   * token twice.
   *
   * @throws {AuthClientError} With status 401 when the store is empty or the server refused the
   *   token (the store is then cleared); with the server's status for a 5xx or 429; with status
   *   `0` when the server could not be reached. A store that refuses the rotated pair makes
   *   the call throw the store's own error.
   */
  refresh(): Promise<BearerAuthResult>

  /** As {@link AuthClient.mfaChallenge}; the pair is written to the store before this resolves. */
  mfaChallenge(tempToken: string, code: string): Promise<BearerAuthResult>

  /**
   * Revokes the session on the server, sending the access token as a header and the refresh
   * token in the body, then clears the store.
   *
   * The store is cleared whatever the server answers, including no answer at all; a failed answer
   * still rejects, so the caller knows the server did not confirm the revocation. A rotation still
   * under way when the store is cleared writes nothing back. With an empty store nothing is sent.
   */
  logout(): Promise<void>

  /** The wrapper this client sends through, for the host's own calls to the same server. */
  readonly authFetch: AuthFetch
}

/**
 * The error a failed rotation surfaces as.
 *
 * @param failure - Why the rotation produced no session; `null` for an empty store.
 * @param empty - The message for an empty store, which names the plane.
 * @returns The error to throw.
 */
export function refreshErrorOf(failure: RefreshFailure | null, empty: string): AuthClientError {
  if (failure === null) return new AuthClientError(empty, 401)
  return failedRotationError(failure)
}

/** The error of a rotation that failed without ending the session. */
function failedRotationError(failure: RefreshFailure): AuthClientError {
  return new AuthClientError(`Refresh failed: ${failure.reason}`, failure.status ?? 0)
}

/** What the log holds before any rotation failed; never thrown. */
const NO_FAILURE: RefreshFailure = { ok: false, reason: 'unreachable', status: null }

/**
 * Remembers the rotations a request may have waited on, so a request whose 401 they caused can say
 * so instead of looking like a refused session, and one whose session they ended keeps its 401.
 *
 * A rejected rotation cleared the store, which is a refusal whatever transient failure another
 * call saw meanwhile, so it outranks one.
 *
 * @returns `record` for the transport, and `explain` to wrap a request with.
 */
export function failureLog(): {
  record: (failure: RefreshFailure) => void
  explain: <T>(request: () => Promise<T>) => Promise<T>
} {
  let last = NO_FAILURE
  let refusal: RefreshFailure | null = null
  return {
    record: (failure): void => {
      if (failure.reason === 'rejected') refusal = failure
      else last = failure
    },
    explain: async <T>(request: () => Promise<T>): Promise<T> => {
      const before = last
      const refusalBefore = refusal
      try {
        return await request()
      } catch (error) {
        // The wrapper returns the original 401 when the rotation behind it failed: that answer
        // says the access token expired, not that the session is gone.
        if (
          error instanceof AuthClientError &&
          error.status === 401 &&
          last !== before &&
          refusal === refusalBefore
        ) {
          throw failedRotationError(last)
        }
        throw error
      }
    }
  }
}

/** The tenant plane's {@link refreshErrorOf}. */
const refreshError = (failure: RefreshFailure | null): AuthClientError =>
  refreshErrorOf(failure, 'No session to refresh')

/**
 * The result of a rotation, or the error it failed with.
 *
 * @param outcome - What the rotation produced.
 * @returns The new result.
 * @throws {AuthClientError} When it produced none.
 */
function resultOf(outcome: BearerRefreshOutcome): BearerAuthResult {
  if (outcome?.ok === true) return outcome.result
  throw refreshError(outcome)
}

/**
 * Sends the logout request with the stored pair, then clears the store.
 *
 * @param authFetch - The bearer wrapper.
 * @param url - The absolute logout URL.
 * @param store - The token store.
 */
export async function logoutWith(
  authFetch: AuthFetch,
  url: string,
  store: AuthTokenStore
): Promise<void> {
  const generation = sessionOf(store)
  let tokens: AuthTokens | null
  try {
    tokens = await readTokens(store)
  } catch (err) {
    // A read the store never answered is no reason to keep the session: the clear is queued behind it.
    try {
      await clearIfStill(store, generation)
    } catch {
      // The read failure is the one the caller gets.
    }
    throw err
  }
  // A sign-in that began during the read owns the store: its pair is not this logout's to send.
  if (tokens === null || sessionOf(store) !== generation) return
  try {
    const response = await authFetch(url, {
      method: 'POST',
      // The body carries the refresh token: a redirect must not carry it anywhere else.
      redirect: 'manual',
      headers: { Authorization: `Bearer ${tokens.accessToken}` },
      body: JSON.stringify({ refreshToken: tokens.refreshToken })
    })
    await expectNoContent(response)
  } finally {
    // A sign-in that began while the logout was in flight owns the store: its pair is not cleared.
    await clearIfStill(store, generation)
  }
}

/**
 * Build a typed client for a host that holds its own tokens, such as a React Native app.
 *
 * The server must deliver tokens in the body (`tokenDelivery: 'bearer'` or `'both'`).
 *
 * @example
 * ```ts
 * const auth = createBearerAuthClient({
 *   baseUrl: 'https://api.example.com',
 *   tokenStore,
 *   onSessionExpired: () => navigation.navigate('SignIn')
 * })
 *
 * const result = await auth.login({ email, password, tenantId: 'default' })
 * if ('mfaRequired' in result) await auth.mfaChallenge(result.mfaTempToken, code)
 * const response = await auth.authFetch('/api/projects')
 * ```
 *
 * @param config - The bearer configuration.
 * @returns The client.
 * @throws {TypeError} When `baseUrl` is not an absolute http(s) URL, or `timeout` is out of range.
 */
export function createBearerAuthClient(config: BearerAuthClientConfig): BearerAuthClient {
  const failures = failureLog()
  const { authFetch, rotate, url, store } = createBearerTransport(
    config,
    undefined,
    failures.record
  )
  // The typed methods over the bearer wrapper, without `createAuthClient`, whose transport would
  // bring the cookie wrapper into a native app's bundle.
  const base = clientOver({ authFetch, url })

  async function persisted(result: unknown): Promise<BearerAuthResult> {
    await persistAuthResult(store, result as BearerAuthResult)
    return result as BearerAuthResult
  }

  return {
    ...base,
    authFetch,
    getMe: (init) => failures.explain(() => base.getMe(init)),
    async login(input): Promise<BearerLoginResult> {
      const result = (await base.login(input)) as BearerLoginResult
      return 'mfaRequired' in result ? result : persisted(result)
    },
    register: async (data) => persisted(await base.register(data)),
    mfaChallenge: async (tempToken, code) => persisted(await base.mfaChallenge(tempToken, code)),
    refresh: async () => resultOf(await rotate()),
    logout: () => logoutWith(authFetch, url(AUTH_DASHBOARD_ROUTES.logout), store)
  }
}
