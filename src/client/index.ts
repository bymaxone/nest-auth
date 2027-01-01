/**
 * @bymax-one/nest-auth/client — Public API of the client subpath.
 *
 * Fetch-based authentication client with cookie-aware refresh, single-
 * flight dedup, and a typed wrapper for every standard auth flow.
 * Zero runtime dependencies beyond the global `fetch` and the shared
 * subpath — runs in browser, edge, and Node identically.
 */

// ---------------------------------------------------------------------------
// Fetch wrapper
// ---------------------------------------------------------------------------

export { createAuthFetch } from './createAuthFetch'
export type {
  AuthFetch,
  AuthFetchConfig,
  RefreshFailure,
  RefreshFailureReason,
  RefreshOutcome
} from './createAuthFetch'

// ---------------------------------------------------------------------------
// Typed client
// ---------------------------------------------------------------------------

export { createAuthClient } from './createAuthClient'
export type {
  AuthClient,
  AuthClientConfig,
  LoginInput,
  RegisterInput,
  ResetPasswordInput
} from './createAuthClient'

export type { TenantProbeInit, TenantProbeResult } from './tenantProbeCall'

export { createMfaClient } from './createMfaClient'
export type { MfaClient, MfaRequestInit } from './createMfaClient'

export { createSessionsClient } from './createSessionsClient'
export type { SessionsClient, SessionsRequestInit } from './createSessionsClient'

export { createAccountClient } from './createAccountClient'
/** The account client and the input types of its writes. */
export type {
  AccountClient,
  RequestEmailChangeInput,
  SetPasswordInput
} from './createAccountClient'

export { createInvitationClient } from './createInvitationClient'
export type { AcceptInvitationInput, InvitationClient, InviteInput } from './createInvitationClient'

export type {
  ChangePasswordInput,
  OAuthUrlOptions,
  VerifyEmailInput,
  VerifyResetOtpInput
} from './clientTypes'
export type {
  MfaSetupClient,
  SessionClient,
  VerifiedResetToken,
  WsTicketClient
} from '@bymax-one/nest-auth/shared'

export { createWorkspaceClient } from './createWorkspaceClient'
export type {
  AcceptInvitationSignupInput,
  InviteToWorkspaceInput,
  TransferOwnershipInput,
  WorkspaceClientMethods,
  WorkspaceReauth,
  WorkspaceRequestInit
} from './createWorkspaceClient'

export { createIdTokenClient } from './createIdTokenClient'
export type { IdTokenClientMethods } from './createIdTokenClient'

// ---------------------------------------------------------------------------
// Bearer mode (native apps)
// ---------------------------------------------------------------------------
//
// Separate entry functions, so a cookie-mode consumer bundles none of this.

export { createBearerAuthFetch } from './createBearerAuthFetch'
export type { BearerAuthFetchConfig } from './createBearerAuthFetch'

export { createBearerAuthClient } from './createBearerAuthClient'
export type { BearerAuthClient, BearerAuthClientConfig } from './createBearerAuthClient'

export { createPlatformAuthClient } from './createPlatformAuthClient'
export type {
  PlatformAuthClient,
  PlatformAuthClientConfig,
  PlatformBearerAuthResult,
  PlatformLoginInput
} from './createPlatformAuthClient'

export { AuthTokenStorePlaneError } from './storePlane'
export type { StorePlane } from './storePlane'

export { AuthTokenStoreTimeoutError, createMemoryTokenStore, persistAuthResult } from './tokenStore'
export type { AuthTokens, AuthTokenStore } from './tokenStore'

// ---------------------------------------------------------------------------
// Re-exports from shared
// ---------------------------------------------------------------------------
//
// Intentionally narrow re-export — only the symbols a typical client
// consumer reaches for (the thrown error class plus the error-shape
// types). Constants like `AUTH_ERROR_CODES` and `AUTH_ROUTES` stay
// behind the `@bymax-one/nest-auth/shared` import path so callers
// who need the full surface go to a single, authoritative place.
export { AuthClientError } from '@bymax-one/nest-auth/shared'
export type {
  AuthCapabilities,
  AuthErrorCode,
  AuthErrorResponse,
  BearerAuthResult,
  CodeDelivery,
  RegisterResult,
  BearerLoginResult
} from '@bymax-one/nest-auth/shared'
