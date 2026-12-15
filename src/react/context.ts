/**
 * React context primitives for @bymax-one/nest-auth.
 *
 * Defines the {@link AuthStatus} discriminant, the {@link AuthContextValue}
 * surface exposed to consumers via hooks, and the {@link AuthContext}
 * instance that {@link AuthProvider} populates.
 *
 * This module is deliberately a pure context definition with no side
 * effects: the provider, hooks, and state machine live in sibling files
 * so a consumer can import types from here without pulling the runtime.
 */

import { createContext } from 'react'

import type { RegisterInput, ResetPasswordInput } from '@bymax-one/nest-auth/client'
import type { AuthResult, AuthUserClient, LoginResult } from '@bymax-one/nest-auth/shared'

/**
 * Lifecycle state of the authenticated session.
 *
 * - `'loading'`     — initial mount or in-flight revalidation; user is unknown.
 * - `'authenticated'` — a valid session exists and `user` is populated.
 * - `'unauthenticated'` — no session; `user` is `null`.
 */
export type AuthStatus = 'authenticated' | 'unauthenticated' | 'loading'

/**
 * Shape of the value published by {@link AuthContext}.
 *
 * Hooks ({@link useSession}, {@link useAuth}, {@link useAuthStatus}) read
 * from this surface. Method signatures mirror the typed client so callers
 * pass the same arguments they would to `createAuthClient` directly.
 */
export interface AuthContextValue {
  /** Authenticated user, or `null` when there is no session. */
  user: AuthUserClient | null

  /** Current lifecycle status of the session — see {@link AuthStatus}. */
  status: AuthStatus

  /**
   * Convenience flag that mirrors `status === 'loading'`. Kept as a
   * discrete field so consumers can destructure it without widening
   * their dependency on the full status union.
   */
  isLoading: boolean

  /**
   * Submit credentials to the server and update context state with the
   * resulting user on success.
   *
   * @param email    User's primary email address.
   * @param password Plaintext password — the server hashes on receipt.
   * @param options  Optional metadata. `tenantId` is forwarded exactly as
   *                 given: omit it and the request body carries no tenant
   *                 at all. Which of the two a deployment wants is the
   *                 server's answer, not this signature's — one configuring
   *                 `tenantIdResolver` refuses a body that names a tenant,
   *                 and one without a resolver requires it.
   *
   * @returns The discriminated {@link LoginResult} — branch on
   *   `'mfaRequired' in result` to handle the MFA challenge case.
   */
  login: (email: string, password: string, options?: { tenantId?: string }) => Promise<LoginResult>

  /**
   * Register a new account and, on success, commit the returned user
   * to the context as the active session.
   *
   * @param data Payload matching `AuthClient.register` — `email`,
   *   `password`, `name`, `tenantId` — forwarded to the server DTO
   *   unchanged.
   *
   * @returns The {@link AuthResult} returned by the server. In cookie
   *   mode `accessToken` is the empty string; in bearer mode callers
   *   must keep the token in memory only (never in storage).
   *
   * @throws {AuthClientError} When the server rejects the payload
   *   (e.g. `auth.email_already_registered`, validation failures).
   *   The context state lands in `unauthenticated` before the error
   *   is re-thrown so the caller's catch branch can update its own
   *   form-error UI.
   */
  register: (data: RegisterInput) => Promise<AuthResult>

  /**
   * Revoke the current session server-side and clear the local
   * context state once the server has confirmed or finally answered.
   *
   * Rule, by what the server logout did:
   *
   *   - it succeeds: the session is revoked and the context state clears;
   *   - it fails with a final answer, an `AuthClientError` whose status is
   *     below 500 and not 429 (the session is gone or was never valid, and
   *     the proxy has cleared the cookies): the context state clears and the
   *     error is rethrown;
   *   - it fails with a 5xx (502 included), with a 429 (the logout route's
   *     throttle, answered before anything is revoked) or with no answer at
   *     all (a network failure, an abort): the logout is unconfirmed and the
   *     session may be alive, so the context state stays authenticated and
   *     the error is rethrown.
   *
   * Which statuses the hook can see depends on the topology. Behind the
   * Next.js proxy route, an upstream answer below 500 other than 429 is
   * answered 200 (or a redirect) after the cookies are cleared, so an
   * upstream 4xx is never relayed: the hook sees a 5xx, a 502 or a 429,
   * which keep the cookies. A 4xx the route answers itself (403 for a
   * cross-site request, 405 for another method) or one from something in
   * front of it reaches the hook and clears the context. Talking to the
   * NestJS server directly, the hook sees the server's own 4xx.
   *
   * @throws The underlying error raised by `AuthClient.logout`. A caller
   *   that finds the status still `authenticated` after the rejection
   *   should offer a retry; repeating the call is safe because the server
   *   logout is idempotent. Callers that do not care about the server-side
   *   outcome should wrap the call in a try/catch and ignore the error.
   */
  logout: () => Promise<void>

  /**
   * Force a session revalidation by calling `client.getMe()`.
   * Intended for explicit refresh flows (e.g. after an action that
   * may have changed the user's role server-side). Not required for
   * routine session maintenance — the provider handles that
   * automatically via the configured interval.
   *
   * @throws The error `client.getMe` raised when the server could not confirm the session: a 5xx,
   *   a 429, a network failure or an abort, over a session that was authenticated. The state is
   *   left as it was, so the user it holds was not re-checked; catch the rejection and offer a
   *   retry. A final answer (a 401 included) is a state change and resolves.
   */
  refresh: () => Promise<void>

  /**
   * Initiate a password reset. The server returns 200 regardless of
   * whether the email is registered (anti-enumeration) — treat a
   * resolved Promise as "request accepted", not "email known".
   *
   * `tenantId` is forwarded exactly as given, under the same rule
   * {@link AuthContextValue.login} documents: an omitted tenant reaches
   * the server as an absent field rather than a default one.
   */
  forgotPassword: (email: string, tenantId?: string) => Promise<void>

  /**
   * Submit a new password. Accepts the same discriminated-union shape
   * as `AuthClient.resetPassword` so callers can construct the input
   * with a single field — `token`, `otp`, or `verifiedToken`.
   */
  resetPassword: (input: ResetPasswordInput) => Promise<void>

  /**
   * Timestamp of the most recent successful `getMe()` call, or `null`
   * when the provider has not yet completed its initial mount.
   * Consumers can surface this to show a "last checked" indicator in
   * long-lived sessions (dashboards, admin tools).
   */
  lastValidation: Date | null

  /**
   * Starts ending the local session after a change that made the server end every session of the
   * account (turning MFA on or off), and returns the function that finishes it. That function drops
   * the session without a server call, and only if no sign-in, sign-up or sign-out happened since
   * `beginEndSession` was called: a session that took its place is not the one the server ended.
   * Not part of `useSession`.
   */
  beginEndSession: () => () => void
}

/**
 * The React context populated by {@link AuthProvider}.
 *
 * Default value is `null` so hooks can detect "no provider mounted" and
 * throw a descriptive error instead of handing the consumer an
 * undefined-shaped value that only explodes on first method call.
 */
export const AuthContext = createContext<AuthContextValue | null>(null)
