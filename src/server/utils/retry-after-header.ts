/**
 * @fileoverview Puts the wait a refused request names on the response, for a route that answers `429` itself.
 *
 * @layer Utility
 */

import { HttpStatus } from '@nestjs/common'
import type { Response } from 'express'

import { AuthException } from '../errors/auth-exception'

/**
 * Sets `Retry-After` from a `429` the service raised with `retryAfterSeconds` in its details.
 *
 * The throttle guard sets the header for a request it refuses; a route whose service refuses one
 * for its own reason has to say it too, and the optional exception filter does not, so the
 * header would otherwise exist only for a host that registered it. Anything else is left alone.
 *
 * @param res - The response about to carry the error.
 * @param error - What the service threw.
 */
export function setRetryAfterHeader(res: Response, error: unknown): void {
  if (!(error instanceof AuthException) || error.getStatus() !== HttpStatus.TOO_MANY_REQUESTS) {
    return
  }
  const body = error.getResponse() as { error?: { details?: { retryAfterSeconds?: unknown } } }
  const seconds = body.error?.details?.retryAfterSeconds
  if (typeof seconds === 'number' && Number.isFinite(seconds) && seconds > 0) {
    res.setHeader('Retry-After', String(Math.ceil(seconds)))
  }
}
