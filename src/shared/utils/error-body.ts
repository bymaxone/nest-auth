/**
 * @fileoverview The one reader of an error body, for the client and the Next.js helpers.
 *
 * Three shapes are read: the library's own envelope `{ error: { code, message, details } }`, the
 * flat envelope `{ statusCode, code, message, … }` of an application on `@bymax-one/nest-core`,
 * and a NestJS exception body `{ message, error, statusCode }`.
 *
 * @layer Utils
 */
import type { AuthErrorResponse } from '../types/auth-error.types'

/** The text fields the flat envelope carries beside the error itself. */
const FLAT_TEXT_FIELDS = ['correlationId', 'traceId', 'timestamp', 'path'] as const

type Fields = Record<string, unknown>

/** The part of a response the error view is filled from. */
type ResponseStatus = Pick<Response, 'status' | 'statusText'>

/**
 * The error code of a parsed body: the nested one, else a top-level one. It asks for no message,
 * because deciding whether to refresh a session needs the code alone.
 *
 * @param body - A parsed body.
 * @returns The code, or `undefined` when there is no text code to read.
 */
export function readErrorCodeFrom(body: unknown): string | undefined {
  const envelope = body as { code?: unknown; error?: { code?: unknown } | null } | null | undefined
  const code = envelope?.error?.code ?? envelope?.code

  return typeof code === 'string' ? code : undefined
}

/**
 * The response view of an error. `details` is kept when it is an object or a list.
 *
 * @param source - The object holding `code`, `message` and `details`.
 * @param response - The response the body arrived on.
 */
function toView(
  source: Fields & { code: string; message: string },
  response: ResponseStatus
): AuthErrorResponse {
  const details = source['details']
  return {
    message: source.message,
    // HTTP/2 carries no reason phrase.
    error: response.statusText || 'Error',
    statusCode: response.status,
    code: source.code,
    details:
      typeof details === 'object'
        ? (details as NonNullable<AuthErrorResponse['details']> | null)
        : null
  }
}

/** The fields of `value` when it holds a text `message`. */
function withMessage(value: unknown): (Fields & { message: string }) | undefined {
  const candidate = value as Fields | null | undefined
  return typeof candidate?.['message'] === 'string'
    ? (candidate as Fields & { message: string })
    : undefined
}

/** Whether `value` holds a text `code` beside its `message`. */
function isCoded(value: Fields | undefined): value is Fields & { code: string; message: string } {
  return typeof value?.['code'] === 'string'
}

/** Whether `value`, which holds a text `message`, is a NestJS exception body. */
function isNestBody(
  value: Fields & { message: string }
): value is Fields & { message: string; error: string; statusCode: number } {
  return typeof value['error'] === 'string' && typeof value['statusCode'] === 'number'
}

/**
 * Reads a parsed error body into {@link AuthErrorResponse}.
 *
 * @param body - A parsed body.
 * @param response - The response it arrived on.
 * @returns The view, or `undefined` when the body is none of the three shapes.
 */
export function readErrorBody(
  body: unknown,
  response: ResponseStatus
): AuthErrorResponse | undefined {
  const nested = withMessage((body as { error?: unknown } | null)?.error)
  if (isCoded(nested)) return toView(nested, response)

  const flat = withMessage(body)
  if (flat === undefined) return undefined
  // A NestJS exception body is passed through as it is.
  if (isNestBody(flat)) return flat
  if (typeof flat['statusCode'] !== 'number' || !isCoded(flat)) return undefined

  const view = toView(flat, response)
  for (const field of FLAT_TEXT_FIELDS) {
    const text = flat[field]
    if (typeof text === 'string') view[field] = text
  }
  return view
}

/**
 * {@link readErrorBody} of the raw text of a body.
 *
 * @param text - The body as received.
 * @param response - The response it arrived on.
 * @returns The view, or `undefined` for text that is not JSON or is none of the three shapes.
 */
export function parseErrorBody(
  text: string,
  response: ResponseStatus
): AuthErrorResponse | undefined {
  try {
    return readErrorBody(JSON.parse(text), response)
  } catch {
    return undefined
  }
}
