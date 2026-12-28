import { Injectable } from '@nestjs/common'
import type { CallHandler, ExecutionContext, NestInterceptor } from '@nestjs/common'
import type { Response } from 'express'

/**
 * Stamps `Referrer-Policy: no-referrer` on the response of the route it is applied to.
 *
 * The central OAuth handoff is reached with a single-use code in its query string. A page the
 * browser lands on afterwards must not learn that address from the `Referer` header, so the
 * policy is set before the handler runs: an error answer, including one refused by a pipe,
 * carries it too.
 *
 * @layer Interceptor
 */
@Injectable()
export class NoReferrerInterceptor implements NestInterceptor {
  intercept(context: ExecutionContext, next: CallHandler): ReturnType<CallHandler['handle']> {
    context.switchToHttp().getResponse<Response>().setHeader('Referrer-Policy', 'no-referrer')
    return next.handle()
  }
}
