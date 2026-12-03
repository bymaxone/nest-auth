/**
 * @fileoverview Carries the request deadline of the host into the handler of a library controller,
 * so the services below it can refuse work for a request the deadline already cut.
 *
 * @layer Interceptor
 */

import { Injectable } from '@nestjs/common'
import type { CallHandler, ExecutionContext, NestInterceptor } from '@nestjs/common'

import { deadlineSignalOf, underDeadline } from '../utils/request-deadline'

type HandlerStream = ReturnType<CallHandler['handle']>

/**
 * Hands the request deadline of the host to the code that writes a session, so a request the
 * deadline already answered with `504` leaves no session behind and evicts none.
 *
 * The handler runs when its stream is subscribed to, not when `handle()` returns it, so the
 * stream is rebuilt on the class of the stream the framework gave: the new one calls `handle()`
 * and subscribes inside the deadline's async context, which is what keeps it across every
 * `await` of the handler. A request with no deadline gets the handler's own stream.
 *
 * @layer Interceptor
 */
@Injectable()
export class RequestDeadlineInterceptor implements NestInterceptor {
  intercept(context: ExecutionContext, next: CallHandler): HandlerStream {
    const signal = deadlineSignalOf(context.switchToHttp().getRequest<object>())
    const stream = next.handle()
    if (signal === undefined) return stream

    const Stream = stream.constructor as new (
      subscribe: (subscriber: Parameters<HandlerStream['subscribe']>[0]) => unknown
    ) => HandlerStream
    return new Stream((subscriber) =>
      underDeadline(signal, () => next.handle().subscribe(subscriber))
    )
  }
}
