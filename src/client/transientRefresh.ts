/**
 * The refresh failure that left a request with its original 401, and the error it surfaces as.
 *
 * Client layer: shared by the cookie wrapper (`createAuthFetch`) and the bearer wrapper
 * (`createBearerAuthFetch`) on the writing side, and by the `getMe` of the cookie, bearer and
 * platform clients on the reading side. Not part of the public API.
 *
 * Why it exists: a request whose access token expired and whose refresh could not replace it gets
 * the original 401 back. That 401 is not the server's answer about the session, so a caller that
 * reads it as one signs out a user whose session is still good.
 */

import { AuthClientError } from '@bymax-one/nest-auth/shared'

import type { RefreshFailure, RefreshOutcome } from './refreshOutcome'

/** The refresh failure that left a request with its original 401, by the response it got. */
const transientFailures = new WeakMap<Response, RefreshFailure>()

/**
 * Records why `response` stayed a 401 when the refresh awaited for it failed without refusing the
 * session, and hands the response back. A failure here is not a verdict on the session; a reader
 * of the response tells the two apart through {@link transientFailureOf}.
 *
 * @param response - The original 401 the wrapper returns.
 * @param outcome - The refresh outcome; only a failure is recorded.
 * @returns `response`, as it came.
 */
export function markTransientFailure(response: Response, outcome: RefreshOutcome): Response {
  if (!outcome.ok) transientFailures.set(response, outcome)
  return response
}

/**
 * The transient failure of the refresh the request behind `response` awaited, when that failure is
 * why it kept its 401: the access token expired and the refresh could not replace it, while the
 * session itself was not refused.
 *
 * @param response - What a wrapper returned.
 * @returns The failure, or `undefined` when the 401 is the server's answer about the session.
 */
export function transientFailureOf(response: Response): RefreshFailure | undefined {
  return transientFailures.get(response)
}

/**
 * The status a failed refresh reports. A refusal keeps its own. A failure that decided nothing
 * about the session keeps the server's status only when it is a throttle or an outage: a 403 or a
 * 404 from a proxy, a wrong route prefix or a firewall would read as the session being refused.
 */
function statusOf(failure: RefreshFailure): number {
  const { status } = failure
  if (status === null) return 0
  return failure.reason === 'rejected' || status === 429 || status >= 500 ? status : 0
}

/**
 * The error a failed refresh surfaces as. A tenant refusal carries its code and keeps status `0`:
 * a status below 500 would read to `AuthProvider` as the server's final word on the session.
 *
 * @param failure - Why the refresh produced no session.
 * @returns The error to throw.
 */
export function failedRotationError(failure: RefreshFailure): AuthClientError {
  const status = statusOf(failure)
  if (failure.code === undefined)
    return new AuthClientError(`Refresh failed: ${failure.reason}`, status)
  return new AuthClientError(`Refresh failed: ${failure.reason}`, status, {
    message: `Refresh failed: ${failure.reason}`,
    error: 'Error',
    statusCode: failure.status ?? 0,
    code: failure.code
  })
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
 * Throws the refresh failure behind a 401 a wrapper left in place, and releases its body.
 *
 * @param response - What a wrapper returned.
 * @throws {AuthClientError} With the refresh's failure, when `response` is a 401 it left behind.
 */
export function throwIfTransient(response: Response): void {
  const failure = transientFailureOf(response)
  if (failure === undefined) return
  void drain(response)
  throw failedRotationError(failure)
}
