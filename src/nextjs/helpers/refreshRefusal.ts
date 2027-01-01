/**
 * @fileoverview Reads the library error code of a refused refresh and decides whether the refusal
 * is about the credential. Shared by the silent-refresh and client-refresh handlers so both answer
 * the same upstream the same way.
 * @layer nextjs
 */

import { AUTH_ERROR_CODES } from '@bymax-one/nest-auth/shared'

/** The most of an upstream body that is read; the error envelope is far smaller. */
const MAX_BODY_BYTES = 4096

const LIBRARY_CODES: ReadonlySet<string> = new Set(Object.values(AUTH_ERROR_CODES))

/**
 * The 403 codes that mean the session is over. It mirrors the set the browser client reads, and a
 * spec holds the two equal.
 */
export const SESSION_ENDING_CODES: ReadonlySet<string> = new Set([
  AUTH_ERROR_CODES.ACCOUNT_PENDING_DELETION,
  AUTH_ERROR_CODES.ACCOUNT_INACTIVE,
  AUTH_ERROR_CODES.ACCOUNT_SUSPENDED,
  AUTH_ERROR_CODES.ACCOUNT_BANNED,
  AUTH_ERROR_CODES.PENDING_APPROVAL,
  AUTH_ERROR_CODES.EMAIL_NOT_VERIFIED
])

async function readBounded(response: Response): Promise<string | null> {
  const body = response.body
  if (!body) return null
  const reader = body.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  try {
    while (total < MAX_BODY_BYTES) {
      const { done, value } = await reader.read()
      if (done) break
      chunks.push(value)
      total += value.byteLength
    }
  } catch {
    return null
  } finally {
    try {
      await reader.cancel()
    } catch {
      // The stream is already closed or errored: nothing is left to release.
    }
  }
  const bytes = new Uint8Array(total)
  let at = 0
  for (const chunk of chunks) {
    bytes.set(chunk, at)
    at += chunk.byteLength
  }
  return new TextDecoder().decode(bytes.subarray(0, MAX_BODY_BYTES))
}

/**
 * The library error code in the body of a refused refresh, read from at most 4 KiB: a body that
 * never ends is cancelled once 4 KiB have been read. Nothing here cuts off a body that sends no
 * byte at all: there is no timer in this function.
 *
 * @param response - The upstream answer.
 * @returns The `error.code` when the body is the library envelope with a code the library defines,
 *   otherwise `null`: an empty body, a proxy page, non-JSON, a body read past its bound.
 */
export async function readLibraryErrorCode(response: Response): Promise<string | null> {
  const text = await readBounded(response)
  if (text === null) return null
  try {
    const code = (JSON.parse(text) as { error?: { code?: unknown } } | null)?.error?.code
    return typeof code === 'string' && LIBRARY_CODES.has(code) ? code : null
  } catch {
    return null
  }
}

/**
 * Whether a refusal of this status can say nothing about the credential: only a 403 or a 404 can,
 * so the body of any other status is never read.
 *
 * @param status - The upstream status.
 */
export function canLeaveSessionIntact(status: number): boolean {
  return status === 403 || status === 404
}

/**
 * Whether a refusal says nothing about the credential: a 403 or 404 that carries a library code
 * outside {@link SESSION_ENDING_CODES}, such as a tenant refusal or a refused origin. Every other
 * refusal, including a 403 or 404 without a library code, ends the session.
 *
 * @param status - The upstream status.
 * @param code - The code {@link readLibraryErrorCode} read, or `null`.
 */
export function leavesSessionIntact(status: number, code: string | null): boolean {
  return canLeaveSessionIntact(status) && code !== null && !SESSION_ENDING_CODES.has(code)
}
