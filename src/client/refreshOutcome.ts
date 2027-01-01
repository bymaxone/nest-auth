/**
 * What a refresh attempt reports, and which 403 answers end the session.
 *
 * Client layer: shared by the cookie wrapper (`createAuthFetch`) and the bearer wrapper
 * (`createBearerAuthFetch`), which both re-read these through `createAuthFetch`. Not part of the
 * public API beyond the types the subpath barrel re-exports.
 */

import { AUTH_ERROR_CODES } from '@bymax-one/nest-auth/shared'

/**
 * The 403 codes that mean the session is over rather than this attempt being refused.
 *
 * `AuthService.refresh` revokes EVERY session for the user before rethrowing a blocked-status or
 * pending-deletion error, so once one reaches a client there is nothing left to refresh. Treating
 * them as retryable would leave a signed-out user staring at failures with no redirect.
 * `auth.email_not_verified` revokes nothing: the refresh refuses it after the presented token is
 * already spent.
 *
 * The other 403 a refresh can answer is `auth.untrusted_origin`, from the origin guard that covers
 * the whole controller. That one says nothing about the credential — a deployment with a wrong
 * `trustedOrigins` would sign out every user if 403 were read as expiry — which is why the code
 * decides and the status alone does not.
 */
export const TERMINAL_REFRESH_CODES: ReadonlySet<string> = new Set([
  AUTH_ERROR_CODES.ACCOUNT_PENDING_DELETION,
  AUTH_ERROR_CODES.ACCOUNT_INACTIVE,
  AUTH_ERROR_CODES.ACCOUNT_SUSPENDED,
  AUTH_ERROR_CODES.ACCOUNT_BANNED,
  AUTH_ERROR_CODES.PENDING_APPROVAL,
  AUTH_ERROR_CODES.EMAIL_NOT_VERIFIED
])

/**
 * The codes of a refresh the tenant gate refused. The session is intact and the tenant may
 * resume, so a failure with one of these stays `unavailable` and carries the code for the caller.
 */
export const TENANT_REFUSAL_CODES: ReadonlySet<string> = new Set([
  AUTH_ERROR_CODES.TENANT_SUSPENDED,
  AUTH_ERROR_CODES.TENANT_NOT_FOUND
])

/**
 * Why a refresh attempt did not produce a new session.
 *
 * Three answers, not a boolean, because the caller acts differently on each and a boolean forces
 * it to guess. Measured by a consumer against a real browser round: a rate-limited refresh answers
 * `429`, the boolean made that identical to `401`, and the caller signed the user out of a session
 * whose credential was still valid.
 *
 * - `rejected` — a 401, or a 403 whose error code is in {@link TERMINAL_REFRESH_CODES}. The server
 *   looked at the credential and refused it. The session is over, and `status` is `401` or `403`.
 * - `unavailable` — it answered, but not with a session: a 429, a 5xx, a 403 from an origin guard,
 *   a 404 from a mistyped `routePrefix`. None of those is a statement about the credential.
 * - `unreachable` — no answer at all: offline, DNS, CORS, an aborted request.
 *
 * 403 is decided by the error CODE rather than the status, because the route answers it for two
 * unrelated reasons. `TrustedOriginGuard` covers `/refresh` and answers `auth.untrusted_origin`
 * with 403 — reading that as expiry would sign out every user of a deployment with a wrong
 * `trustedOrigins`. But `refresh` also revokes every session before rethrowing a blocked-account
 * status, and spends the token before it refuses an unverified email, and there a 403
 * genuinely IS the end of the session. This wrapper reads the code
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
  /** The tenant code of a refresh the tenant gate refused; absent for every other failure. */
  readonly code?: string
}

export type RefreshOutcome = { readonly ok: true } | RefreshFailure

/**
 * The failure of a refresh answered with a status other than 2xx and 401, read by the code it
 * carried: a terminal code ends the session, a tenant refusal keeps it and reports the code, and
 * anything else says nothing about the credential.
 *
 * @param status - The HTTP status of the refresh answer.
 * @param code - The library error code read from a 403 or 404 body, or `undefined`.
 * @returns The failure to report.
 */
export function refusedRefresh(status: number, code: string | undefined): RefreshFailure {
  if (code !== undefined && TERMINAL_REFRESH_CODES.has(code)) {
    return { ok: false, reason: 'rejected', status }
  }
  if (code !== undefined && TENANT_REFUSAL_CODES.has(code)) {
    return { ok: false, reason: 'unavailable', status, code }
  }
  return { ok: false, reason: 'unavailable', status }
}
