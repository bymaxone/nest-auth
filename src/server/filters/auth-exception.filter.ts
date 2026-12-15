/**
 * @fileoverview The exception filter that gives every failure the library's envelope.
 *
 * @layer Filter
 */
import { STATUS_CODES } from 'node:http'

import { BadRequestException, Catch, HttpException, HttpStatus, Logger } from '@nestjs/common'
import type { ArgumentsHost, ContextType, ExceptionFilter } from '@nestjs/common'
import type { Request, Response } from 'express'
import { Observable, throwError } from 'rxjs'

import { AUTH_ERROR_CODES } from '../errors/auth-error-codes'
import { AuthException } from '../errors/auth-exception'
import { logUnhandled } from '../observability/log-event'
import { pinned } from '../utils/settle'

/** The body shape every auth error serializes to. */
interface AuthErrorEnvelope {
  error: { code: string; message: string; details: unknown }
}

/** Whether `body` is already the library's envelope. */
function isAuthEnvelope(body: unknown): body is AuthErrorEnvelope {
  if (typeof body !== 'object' || body === null) return false
  const error = (body as { error?: unknown }).error
  return typeof error === 'object' && error !== null && 'code' in error
}

/**
 * The `type` values `body-parser` and `raw-body` put on the errors they raise for a request they
 * refuse. The type is the stable part of those errors; their message text is not. Every type those
 * packages raise with a 4xx status is listed; `stream.encoding.set` and `stream.not.readable` are
 * server-side faults with a 5xx status and stay unmatched.
 */
const BODY_PARSER_ERROR_TYPES: ReadonlySet<string> = new Set([
  'entity.parse.failed',
  'entity.too.large',
  'entity.verify.failed',
  'charset.unsupported',
  'encoding.unsupported',
  'request.aborted',
  'request.size.invalid',
  'querystring.parse.rangeError',
  'parameters.too.many'
])

/** The answer for a request refused before routing, when only the status can be named. */
const MALFORMED_REQUEST_MESSAGE = 'Malformed request'

/**
 * The status of a request the body parser refused, or `undefined` when `exception` is not one.
 *
 * Matches on `type` plus a 4xx `status`, taken from the error itself. A parse failure of the
 * JSON reaches a filter as a `BadRequestException`, and is seen here once {@link wrappedByNest}
 * has opened it.
 */
function bodyParserStatus(exception: unknown): number | undefined {
  if (typeof exception !== 'object' || exception === null) return undefined
  const { type, status } = exception as { type?: unknown; status?: unknown }
  if (typeof type !== 'string' || !BODY_PARSER_ERROR_TYPES.has(type)) return undefined
  return typeof status === 'number' && status >= 400 && status < 500 ? status : undefined
}

/**
 * Whether `exception` is a plain 400 the body parser raised with no `type` of its own.
 *
 * `body-parser` wraps whatever its decompression or request stream fails with — a corrupt `gzip`
 * body, a socket error mid-body — in `createError(400, error)`, which keeps the original error and
 * adds only the status. It carries `expose: true` and a matching `statusCode` and none of the
 * `type` values {@link BODY_PARSER_ERROR_TYPES} lists. The caller must also know the request
 * matched no route: after routing, an error of this shape is something the application raised.
 */
function isUntypedParserRefusal(exception: unknown): boolean {
  if (!(exception instanceof Error)) return false
  const { status, statusCode, expose, type } = exception as {
    status?: unknown
    statusCode?: unknown
    expose?: unknown
    type?: unknown
  }
  return (
    status === HttpStatus.BAD_REQUEST &&
    statusCode === HttpStatus.BAD_REQUEST &&
    expose === true &&
    type === undefined
  )
}

/**
 * The error inside the wrapper Nest's Express adapter builds, or `undefined` when `exception` is not one.
 *
 * What the parser or a middleware hands to `next` reaches a filter as a `BadRequestException` for a
 * `SyntaxError`, and as an `HttpException` for a client error in the `http-errors` shape, each with
 * the original as its cause. Only those exact shapes are opened, with the same status and message, so
 * an exception an application built with a cause of its own keeps its answer. One built in exactly
 * this shape from an `http-errors` object cannot be told apart, and is answered as that object would be.
 */
function wrappedByNest(exception: HttpException): Error | undefined {
  const { cause } = exception
  if (!(cause instanceof Error)) return undefined
  const status = exception.getStatus()
  if ((cause as { status?: unknown }).status !== status) return undefined
  // Held apart: compared in place, the compiler narrows `exception` by it, and the two classes share one shape.
  const made: unknown = exception.constructor
  if (made === BadRequestException) {
    const parsed = exception.message === cause.message && bodyParserStatus(cause) !== undefined
    return parsed ? cause : undefined
  }
  return made === HttpException && isWrappedHttpError(exception, cause, status) ? cause : undefined
}

/** Whether `exception` is what the adapter builds from `cause`, a client error in the `http-errors` shape. */
function isWrappedHttpError(exception: HttpException, cause: Error, status: number): boolean {
  const { statusCode, expose } = cause as { statusCode?: unknown; expose?: unknown }
  if (statusCode !== status || typeof expose !== 'boolean' || status >= 500) return false
  const unexposed = STATUS_CODES[status] ?? 'Internal server error'
  return exception.getResponse() === (expose ? cause.message : unexposed)
}

/** The status of a request the body parser refused, typed or not, or `undefined` when `error` is not one. */
function refusalStatus(error: unknown, req: Request): number | undefined {
  const typed = bodyParserStatus(error)
  if (typed !== undefined) return typed
  const untyped = isUntypedParserRefusal(error) && req.route === undefined
  return untyped ? HttpStatus.BAD_REQUEST : undefined
}

/** The fixed message for a body-parser refusal, by status. Never the parser's own text. */
function bodyParserMessage(status: number): string {
  if (status === HttpStatus.PAYLOAD_TOO_LARGE) return 'Request entity too large'
  if (status === HttpStatus.UNSUPPORTED_MEDIA_TYPE) return 'Unsupported media type'
  return MALFORMED_REQUEST_MESSAGE
}

/**
 * Answers a client error raised before the application's own code, and says whether it did.
 *
 * Two kinds, both with fixed text and never the raiser's own, which can quote the request: the body
 * parser's refusals (oversized body, unreadable charset or encoding, a stream that does not
 * decompress), and an exposed client error a middleware passed to `next`, which keeps the status it chose.
 *
 * @param res - The response to write.
 * @param req - The request that failed.
 * @param exception - What the filter caught.
 * @param wrapped - The error {@link wrappedByNest} opened from `exception`, if any.
 */
function answerClientRefusal(
  res: Response,
  req: Request,
  exception: unknown,
  wrapped: Error | undefined
): boolean {
  const refused = refusalStatus(wrapped ?? exception, req)
  if (refused !== undefined) {
    writeError(res, refused, 'VALIDATION', bodyParserMessage(refused))
    return true
  }
  if (wrapped === undefined || (wrapped as { expose?: unknown }).expose !== true) return false
  const kept = (exception as HttpException).getStatus()
  // An `http-errors` object can carry any number: only a client error's status is one to answer with.
  if (!Number.isInteger(kept) || kept < 400) return false
  writeError(res, kept, 'INTERNAL', STATUS_CODES[kept] ?? 'Request refused')
  return true
}

/**
 * Whether `exception` is a 400 raised before any route matched.
 *
 * Nest rewrites the `URIError` an undecodable path raises into a `BadRequestException` carrying the
 * original message, which `wrappedByNest` does not open. What tells it from one an application
 * threw is when it happened: Express sets `req.route` when it matches a route, and the body parser
 * and the path decoding both run before that, whereas anything thrown by a handler, guard, pipe or
 * service runs after it.
 */
function isPreRoutingBadRequest(exception: HttpException, req: Request): boolean {
  return exception instanceof BadRequestException && req.route === undefined
}

/** How a message transport's exception is answered. */
type RpcAnswer = (exception: unknown, host: ArgumentsHost) => Observable<never>

/** Nest's own words for a fault. */
function rpcFault(): Observable<never> {
  return throwError(() => ({ status: 'error', message: 'Internal server error' }))
}

interface LoadedRpcAnswer {
  readonly answer: RpcAnswer
}

/** Writes the library envelope with no per-field details. */
function writeError(
  res: Response,
  status: number,
  code: 'VALIDATION' | 'INTERNAL',
  message: string
): void {
  res.status(status).json({ error: { code: AUTH_ERROR_CODES[code], message, details: null } })
}

/**
 * Gives every failure the same `{ error: { code, message, details } }` body.
 *
 * Optional, and off unless a host registers it — a library does not get to decide how an
 * application answers failures it did not raise. What it fixes when registered is that a
 * client parsing `error.code` needed a second parser for exactly the responses it can do least
 * about: an unhandled failure answers in the framework's `{ statusCode, message, error }`
 * shape, and so does any `HttpException` the surrounding application throws. rust-auth answers
 * `auth.internal` in its own envelope for the same case, so a deployment fronting both saw two
 * shapes for one condition.
 *
 * The cause is logged and never serialized: an internal failure's message is the one place a
 * stack detail or a connection string reaches a response body, so the answer carries the
 * generic code and nothing else.
 *
 * Requests the HTTP layer refused before any route ran — a malformed body, an oversized one, an
 * unsupported charset or content-encoding — answer `auth.validation` with a fixed message and the
 * status the transport reported, never the parser's text. Over HTTP, Express only: the filter writes
 * through Express's `Response` and reads `req.route`, so its behaviour on another adapter is not defined.
 *
 * Outside HTTP there is no response to write to. A GraphQL resolver gets an `HttpException` thrown on as it was,
 * and anything else logged and replaced by `auth.internal`, so that its message reaches no client. A message
 * transport is answered as it is without this filter. A WebSocket gateway uses `WsAuthExceptionFilter`.
 *
 * **Do not register this alongside `@bymax-one/nest-core`'s envelope filter.** They are mutually
 * exclusive in practice and this one wins: `useGlobalFilters` binds ahead of an `APP_FILTER`
 * provider, and `@Catch()` with no argument catches everything, so nest-core's filter never runs.
 * Measured on a composed application — the same request answers
 * `{error: {code, message, details}}` with this filter registered and the flat
 * `{statusCode, code, message, timestamp, path, details}` without it. A derived backend that
 * registers both therefore loses `statusCode`, `timestamp`, `path` and the correlation id, which
 * is the opposite of what registering an extra filter looks like it should do.
 *
 * Pick one. On a backend built on nest-core, take theirs: it already recognises this library's
 * envelope and passes the code, message and per-field details through unchanged.
 *
 * Nothing in this repository asserts that, and deliberately so — verifying it would mean this
 * library depending on a consumer's stack. The behaviour above was measured once and the
 * dependency removed; the standing assertion belongs to whoever composes the two.
 *
 * @example
 * ```typescript
 * // Only when nest-core's envelope filter is NOT in the application.
 * app.useGlobalFilters(new AuthExceptionFilter())
 * ```
 *
 * @layer Filter
 */
@Catch()
export class AuthExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger(AuthExceptionFilter.name)
  private rpcDefault?: Promise<LoadedRpcAnswer>

  /**
   * Writes `exception` to the response in the library envelope.
   *
   * @param exception - Whatever was thrown.
   * @param host - The arguments host, used to reach the HTTP response.
   * @returns On a message transport, the error stream the caller is answered with; nothing otherwise.
   * @throws {HttpException} In any other context that is not HTTP: the exception itself when it is an
   *   `HttpException`, `auth.internal` otherwise.
   */
  catch(exception: unknown, host: ArgumentsHost): void | Observable<never> {
    const context = host.getType<ContextType | 'graphql'>()
    if (context !== 'http') return this.answerOffHttp(exception, host, context)

    const http = host.switchToHttp()
    const res = http.getResponse<Response>()

    // An AuthException already carries the envelope and the right status — pass it through
    // untouched rather than rebuilding it, so a `details` payload survives.
    //
    // Stryker disable next-line BlockStatement: emptying this branch cannot change the response.
    // AuthException extends HttpException and its body IS the envelope, so it falls into the
    // `isAuthEnvelope` arm below, which writes the same status and the same object. The branch
    // is here to say so at the top rather than to behave differently
    if (exception instanceof AuthException) {
      res.status(exception.getStatus()).json(exception.getResponse())
      return
    }

    // What was raised, taken out of the adapter's wrapper: a middleware's error is judged as it was thrown.
    const wrapped = exception instanceof HttpException ? wrappedByNest(exception) : undefined
    const raised = wrapped ?? exception
    if (answerClientRefusal(res, http.getRequest<Request>(), exception, wrapped)) return

    if (raised instanceof HttpException) {
      const body = raised.getResponse()
      // A pipe or guard that already answers in the envelope (the module's validation pipe
      // does) keeps its own body.
      if (isAuthEnvelope(body)) {
        res.status(raised.getStatus()).json(body)
        return
      }
      // A request refused before it reached any route: the generic answer, not the parser's text,
      // which can quote the start of the body.
      if (isPreRoutingBadRequest(raised, http.getRequest<Request>())) {
        writeError(res, HttpStatus.BAD_REQUEST, 'VALIDATION', MALFORMED_REQUEST_MESSAGE)
        return
      }
      // Anything else the surrounding application threw: keep its status, which the
      // application chose deliberately, and re-shape only the body.
      const message = typeof body === 'string' ? body : raised.message
      writeError(res, raised.getStatus(), 'INTERNAL', message)
      return
    }

    // The single most exposed log site in this library, and the reason is stated two lines below:
    // this branch is where anything the application threw ends up. `EmailChangeService` and
    // `InvitationService` re-throw a laundered error precisely so it arrives here safe, and under
    // `onDeliveryError: 'rethrow'` a mail channel's ORIGINAL error — the one a relay may have
    // filled with a quoted body — reaches this line from any code path this library does not own.
    //
    // So nothing the thrower authored is published. `describeChannelStatus` reports the SHAPE of
    // the failure — that a throw happened, and how many links its `cause` chain has — and reads
    // neither `message` nor `name` nor the `stack`.
    //
    // The previous shape was `describeError(exception, [])`: the thrower's text, with an empty
    // list asserting there was nothing to redact. That assertion is one this filter cannot make.
    // Naming values requires knowing what the thrower held, and this branch is reached by
    // anything the surrounding application threw — including, under `onDeliveryError: 'rethrow'`,
    // a relay error quoting a live OTP. An empty list did not make the line safe; it only removed
    // the one defence that was being attempted.
    logUnhandled(this.logger, 'http', raised)
    // The generic message, never the thrown one: this is the one path where a stack detail or a
    // connection string would otherwise reach a response body.
    writeError(res, HttpStatus.INTERNAL_SERVER_ERROR, 'INTERNAL', 'Internal server error')
  }

  /** A message transport is answered with a returned stream; the other surfaces render a thrown value. */
  private answerOffHttp(
    exception: unknown,
    host: ArgumentsHost,
    surface: 'ws' | 'graphql' | 'rpc'
  ): Observable<never> {
    return surface === 'rpc' ? this.answerRpc(exception, host) : this.rethrow(exception, surface)
  }

  /**
   * Throws on a surface with no reply to build: GraphQL renders the thrown value, and a gateway has its own filter.
   *
   * @param exception - Whatever was thrown.
   * @param surface - The kind of context it was thrown in, as the log line names it.
   */
  private rethrow(exception: unknown, surface: 'ws' | 'graphql'): never {
    if (exception instanceof HttpException) throw exception
    logUnhandled(this.logger, surface, exception)
    throw new AuthException(AUTH_ERROR_CODES.INTERNAL)
  }

  /**
   * Hands the exception to the transport's own default filter, so the caller is answered, and the failure logged, as
   * with no filter registered. If that filter cannot be loaded, or throws, the caller gets a generic fault.
   */
  private answerRpc(exception: unknown, host: ArgumentsHost): Observable<never> {
    const loading = (this.rpcDefault ??= pinned(this.loadRpcDefault()))
    // Not `from(promise)`: rxjs calls the live `then` of what it is given.
    return new Observable((subscriber) => {
      void (async (): Promise<void> => {
        try {
          const loaded = await pinned(loading)
          loaded.answer(exception, host).subscribe(subscriber)
        } catch (error) {
          logUnhandled(this.logger, 'rpc', error)
          rpcFault().subscribe(subscriber)
        }
      })()
    })
  }

  /** Boxed with no prototype: resolving the promise asks no `then` of it. */
  private async loadRpcDefault(): Promise<LoadedRpcAnswer> {
    let answer: RpcAnswer
    try {
      const { BaseRpcExceptionFilter } = await pinned(import('@nestjs/microservices'))
      const nest = new BaseRpcExceptionFilter()
      answer = (exception, host): Observable<never> =>
        nest.catch(exception, host) as Observable<never>
    } catch (error) {
      logUnhandled(this.logger, 'rpc', error)
      answer = rpcFault
    }
    const loaded = { __proto__: null, answer }
    return loaded
  }
}
