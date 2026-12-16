/**
 * The dashboard calls of the typed client beyond sign-in: verification, password change and reset
 * proof, the WebSocket ticket and the OAuth entry URL.
 *
 * Layer: client. Split from `createAuthClient` so that file keeps its size, and given its helpers as
 * arguments, so the two do not import each other.
 */

import {
  AUTH_DASHBOARD_ROUTES,
  AUTH_OAUTH_ROUTES,
  AUTH_PASSWORD_ROUTES,
  fillRoute,
  type VerifiedResetToken,
  type WsTicketClient
} from '@bymax-one/nest-auth/shared'

import type {
  ChangePasswordInput,
  OAuthUrlOptions,
  VerifyEmailInput,
  VerifyResetOtpInput
} from './clientTypes'

/** The calls this module adds to the auth client. */
export interface DashboardCalls {
  /** Confirms an address with the code mailed to it. Resolves with nothing (204). */
  verifyEmail(input: VerifyEmailInput): Promise<void>
  /** Changes the password of the signed-in account. Resolves with nothing (204). */
  changePassword(input: ChangePasswordInput): Promise<void>
  /** Checks a reset code and returns the proof `resetPassword` takes as `verifiedToken`. */
  verifyResetOtp(input: VerifyResetOtpInput): Promise<VerifiedResetToken>
  /** Mints a single-use ticket for a WebSocket upgrade. */
  getWsTicket(): Promise<WsTicketClient>
  /**
   * The URL that starts an OAuth sign-in with a provider. No request is made: send the browser there.
   *
   * @throws {TypeError} When `provider` is empty, `.`, `..` or does not fit one path segment.
   */
  oauthUrl(provider: string, options?: OAuthUrlOptions): string
}

/** What {@link dashboardCalls} is built from: the client's own request helpers. */
export interface DashboardCallsBase {
  /** POSTs a JSON body and reads a JSON answer. */
  post: <T>(path: string, body: unknown) => Promise<T>
  /** POSTs a JSON body and expects no answer. */
  postNoContent: (path: string, body: unknown) => Promise<void>
  /** Turns a route into the whole request URL. */
  url: (path: string) => string
}

/** The query string of an OAuth entry URL: only what the caller passed. */
function oauthQuery(options: OAuthUrlOptions | undefined): string {
  const query = new URLSearchParams()
  if (options?.tenantId !== undefined) query.set('tenantId', options.tenantId)
  if (options?.workspaceInvitation !== undefined) {
    query.set('workspaceInvitation', options.workspaceInvitation)
  }
  const text = query.toString()
  return text === '' ? '' : `?${text}`
}

/**
 * Builds the calls of {@link DashboardCalls}.
 *
 * No call adds a `tenantId` the caller did not pass: an absent field is an absent key.
 *
 * @param base - The client's request helpers.
 * @returns The calls.
 */
export function dashboardCalls({ post, postNoContent, url }: DashboardCallsBase): DashboardCalls {
  return {
    verifyEmail: (input) => postNoContent(AUTH_DASHBOARD_ROUTES.verifyEmail, input),
    changePassword: (input) => postNoContent(AUTH_PASSWORD_ROUTES.changePassword, input),
    verifyResetOtp: (input) => post(AUTH_PASSWORD_ROUTES.verifyOtp, input),
    getWsTicket: () => post(AUTH_DASHBOARD_ROUTES.wsTicket, {}),
    oauthUrl: (provider, options) =>
      url(fillRoute(AUTH_OAUTH_ROUTES.initiate, { provider })) + oauthQuery(options)
  }
}
