/**
 * @fileoverview Puts the wait a refused request names on the response, for a route whose service
 * answers `429` itself, so the controller of that route stays a thin delegate.
 *
 * @layer Interceptor
 */

import { Injectable } from '@nestjs/common'
import type { CallHandler, ExecutionContext, NestInterceptor } from '@nestjs/common'
import type { Response } from 'express'
import { catchError, throwError } from 'rxjs'

import { setRetryAfterHeader } from '../utils/retry-after-header'

/**
 * Sets `Retry-After` on the response when the handler fails with a `429` that carries
 * `retryAfterSeconds`, then lets the same error continue to the exception layer unchanged.
 *
 * Applied per route: only a route whose service refuses a request for its own reason needs it.
 * The throttle guard sets the header for the requests it refuses itself.
 *
 * @layer Interceptor
 */
@Injectable()
export class RetryAfterInterceptor implements NestInterceptor {
  intercept(context: ExecutionContext, next: CallHandler): ReturnType<CallHandler['handle']> {
    const response = context.switchToHttp().getResponse<Response>()
    return next.handle().pipe(
      catchError((error: unknown) => {
        setRetryAfterHeader(response, error)
        return throwError(() => error)
      })
    )
  }
}
