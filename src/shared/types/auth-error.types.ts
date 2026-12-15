/**
 * @fileoverview Shared error-related type definitions for `@bymax-one/nest-auth`.
 *
 * @layer Types
 */
import type { AuthErrorCode } from '../constants/error-codes'

/**
 * Discriminated error-code type carried by `AuthErrorResponse` and
 * `AuthClientError`.
 *
 * Narrows to a known {@link AuthErrorCode} whenever the server emits an
 * `AuthException`; falls back to an arbitrary `string` when the response
 * comes from a non-auth NestJS exception (e.g. a `ValidationPipe` 400)
 * that still ships a `code` field. Consumers can branch exhaustively on
 * `AuthErrorCode` values and treat the `string` arm as the escape hatch.
 */
export type AuthResponseCode = AuthErrorCode | (string & {})

/**
 * Normalized view of the error response body returned by an
 * @bymax-one/nest-auth server.
 *
 * @remarks
 * Three wire shapes reach a client and are normalized into this one type:
 *
 * 1. The library's own envelope, emitted by `AuthException`:
 *    `{ error: { code, message, details } }`. The client lifts `code`,
 *    `message`, and `details` out of the envelope and fills `error` /
 *    `statusCode` from the HTTP response itself, since the envelope does
 *    not repeat them in the body.
 * 2. The flat envelope of an application on `@bymax-one/nest-core`:
 *    `{ statusCode, code, message, details, correlationId, … }`. `error` and `statusCode` are
 *    filled from the HTTP response, as for the envelope above.
 * 3. A flat NestJS exception body (`{ message, error, statusCode }`), as
 *    produced by a `ValidationPipe` 400 or any built-in `HttpException`
 *    thrown outside the auth flow. Those pass through unchanged.
 *
 * The `code` field uses the `auth.<domain>_<action>` convention defined by
 * `AUTH_ERROR_CODES` and is the recommended branch point for client-side
 * error handling — `message` is meant for end-user display and may be
 * localized in the future.
 */
export interface AuthErrorResponse {
  /** End-user-facing message (may be localized server-side in future versions). */
  message: string

  /**
   * HTTP status text (NestJS convention, e.g. `'Unauthorized'`).
   *
   * For the `AuthException` envelope — which carries no status text — the
   * client fills this from the response's `statusText`, falling back to
   * `'Error'` when the transport omits it (HTTP/2 never sends a reason
   * phrase).
   */
  error: string

  /** HTTP status code (e.g. `401`, `403`). */
  statusCode: number

  /**
   * Stable machine-readable error code from `AUTH_ERROR_CODES`
   * (e.g. `'auth.invalid_credentials'`).
   *
   * Optional because a NestJS-level exception thrown outside the auth flow
   * (e.g. a `ValidationPipe` 400) may not carry it.
   */
  code?: AuthResponseCode

  /**
   * Structured payload attached by the server under `error.details`
   * (e.g. `{ retryAfterSeconds: 300 }` on a lockout).
   *
   * A list where the server sends one, as the validation issues of the flat envelope. `null`
   * when an envelope has no details, and absent for a NestJS body that has none.
   */
  details?: Readonly<Record<string, unknown>> | readonly unknown[] | null

  /** Request correlation id, which the flat envelope carries. */
  correlationId?: string

  /** Trace id, which the flat envelope may carry. */
  traceId?: string

  /** Time of the failure, which the flat envelope carries. */
  timestamp?: string

  /** Path of the request, which the flat envelope carries. */
  path?: string
}

/**
 * Error thrown by the auth client when an HTTP response is not 2xx.
 *
 * @remarks
 * Carries the parsed error body alongside the HTTP status so consumers can
 * branch on a stable `code` (preferred) or fall back to `status` for generic
 * cases. Defined as a class (not a plain interface) so `instanceof` checks
 * work in user code.
 */
export class AuthClientError extends Error {
  /** The HTTP status code returned by the server. */
  readonly status: number

  /**
   * The stable machine-readable error code from `AUTH_ERROR_CODES`,
   * when the server provided one.
   */
  readonly code: AuthResponseCode | undefined

  /** The correlation id of the failed request, when the body carried one. */
  readonly correlationId: string | undefined

  /** The parsed error body, if the response carried one of the shapes above. */
  readonly body: AuthErrorResponse | undefined

  constructor(message: string, status: number, body?: AuthErrorResponse) {
    super(message)
    this.name = 'AuthClientError'
    this.status = status
    this.code = body?.code
    const id = body?.correlationId
    // A short run of plain token characters, so an id from the response cannot split a log line.
    this.correlationId = typeof id === 'string' && /^[\w.:-]{1,128}$/.test(id) ? id : undefined
    this.body = body
  }

  /**
   * Strips potentially sensitive request echoes from structured-logger output.
   *
   * Some servers reflect submitted DTO fields inside `ValidationPipe` 400
   * responses; without this override, `JSON.stringify(error)` would persist
   * those fields verbatim into application logs. The serialized form keeps
   * only the fields a log consumer actually needs to triage an auth failure.
   */
  toJSON(): {
    name: string
    message: string
    status: number
    code: AuthResponseCode | undefined
    correlationId: string | undefined
  } {
    return {
      name: this.name,
      message: this.message,
      status: this.status,
      code: this.code,
      correlationId: this.correlationId
    }
  }
}
