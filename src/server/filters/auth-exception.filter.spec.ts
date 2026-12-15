/**
 * @fileoverview Tests for the optional exception filter.
 *
 * The filter exists so a client parsing `error.code` needs one parser rather than two. These
 * tests pin the four cases that matter: the library's own exception passes through with its
 * details intact, a response already in the envelope is left alone, any other `HttpException`
 * keeps its status but gains the envelope, and an unhandled throw answers `auth.internal` with
 * a generic message — never the thrown one.
 */

import {
  BadRequestException,
  ForbiddenException,
  HttpException,
  HttpStatus,
  Logger
} from '@nestjs/common'
import type { ArgumentsHost } from '@nestjs/common'
import { BaseRpcExceptionFilter } from '@nestjs/microservices'
import { firstValueFrom, of, throwError } from 'rxjs'
import type { Observable } from 'rxjs'

import { AUTH_ERROR_CODES } from '../errors/auth-error-codes'
import { AuthException } from '../errors/auth-exception'
import { expectEvent } from '../__tests__/log-events'
import { AuthExceptionFilter } from './auth-exception.filter'

// ---------------------------------------------------------------------------
// Test doubles
// ---------------------------------------------------------------------------

/** The part of an arguments host the filter reaches, as the filter's parameter type. */
function asHost(double: object): ArgumentsHost {
  return double as unknown as ArgumentsHost
}

/** A response double that records the status and body the filter wrote. */
function makeHost(req: { route?: unknown } = { route: {} }): {
  host: ArgumentsHost
  status: jest.Mock
  json: jest.Mock
} {
  const json = jest.fn()
  const status = jest.fn().mockReturnValue({ json })
  const host = asHost({
    getType: () => 'http',
    switchToHttp: () => ({ getResponse: () => ({ status }), getRequest: () => req })
  })
  return { host, status, json }
}

/** The envelope the filter wrote, or `undefined` when it wrote something else. */
function writtenEnvelope(json: jest.Mock): { code: string; message: string; details: unknown } {
  return (json.mock.calls[0]?.[0] as { error: { code: string; message: string; details: unknown } })
    .error
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('AuthExceptionFilter', () => {
  let filter: AuthExceptionFilter

  beforeEach(() => {
    filter = new AuthExceptionFilter()
    jest.restoreAllMocks()
  })

  it('passes an AuthException through with its status and details intact', () => {
    const { host, status, json } = makeHost()

    filter.catch(
      new AuthException(AUTH_ERROR_CODES.ACCOUNT_LOCKED, {
        retryAfterSeconds: 300
      }),
      host
    )

    expect(status).toHaveBeenCalledWith(429)
    expect(writtenEnvelope(json)).toMatchObject({
      code: AUTH_ERROR_CODES.ACCOUNT_LOCKED,
      details: { retryAfterSeconds: 300 }
    })
  })

  it('leaves a body that is already the envelope alone', () => {
    const { host, status, json } = makeHost()
    // What the module's validation pipe raises: an HttpException whose body is already ours.
    const alreadyShaped = new BadRequestException({
      error: { code: AUTH_ERROR_CODES.VALIDATION, message: 'Validation failed', details: [] }
    })

    filter.catch(alreadyShaped, host)

    expect(status).toHaveBeenCalledWith(400)
    expect(writtenEnvelope(json).code).toBe(AUTH_ERROR_CODES.VALIDATION)
  })

  it('re-shapes another HttpException while keeping the status the app chose', () => {
    const { host, status, json } = makeHost()

    filter.catch(new ForbiddenException('nope'), host)

    expect(status).toHaveBeenCalledWith(403)
    expect(writtenEnvelope(json)).toMatchObject({
      code: AUTH_ERROR_CODES.INTERNAL,
      message: 'nope',
      details: null
    })
  })

  it('re-shapes an HttpException whose body is a plain string', () => {
    const { host, status, json } = makeHost()

    filter.catch(new HttpException('plain text body', HttpStatus.BAD_GATEWAY), host)

    expect(status).toHaveBeenCalledWith(502)
    expect(writtenEnvelope(json)).toMatchObject({
      code: AUTH_ERROR_CODES.INTERNAL,
      message: 'plain text body'
    })
  })

  it('falls back to the exception message when the body is not a string', () => {
    const { host, json } = makeHost()

    filter.catch(new HttpException({ reason: 'structured' }, HttpStatus.CONFLICT), host)

    expect(writtenEnvelope(json).message.length).toBeGreaterThan(0)
  })

  // Scenario: an HttpException whose string body and whose `message` disagree. Expected: the
  // BODY wins. Why: for an exception built the ordinary way Nest keeps the two in sync, so no
  // other test here can tell which one the filter reads — and a subclass that sets its own
  // `message` (or re-throws carrying a different one) makes the choice visible. The body is what
  // the thrower chose to put on the wire.
  it('prefers a string body over the exception message when they differ', () => {
    const { host, json } = makeHost()
    const exception = new HttpException('body-on-the-wire', HttpStatus.BAD_GATEWAY)
    Object.defineProperty(exception, 'message', { value: 'internal-message' })

    filter.catch(exception, host)

    expect(writtenEnvelope(json).message).toBe('body-on-the-wire')
  })

  // Scenario: an HttpException carrying no body at all. Expected: answered, not thrown. Why: the
  // envelope check reads `body.error`, and `typeof null === 'object'` — so without the explicit
  // null arm it takes the property off `null` and the filter itself throws. A filter that throws
  // while handling an exception is the worst failure mode available to it: the request dies with
  // no envelope, no status, and a second error in the log that hides the first.
  it.each([
    ['a null body', null],
    ['an absent body', undefined]
  ])('answers an HttpException with %s instead of throwing', (_label, body) => {
    const { host, status, json } = makeHost()

    expect(() =>
      filter.catch(new HttpException(body as never, HttpStatus.BAD_GATEWAY), host)
    ).not.toThrow()

    expect(status).toHaveBeenCalledWith(502)
    expect(writtenEnvelope(json).code).toBe(AUTH_ERROR_CODES.INTERNAL)
  })

  it('answers an unhandled throw generically, and never with the thrown message', () => {
    const { host, status, json } = makeHost()
    const errorLog = jest.spyOn(filter['logger'], 'error').mockImplementation(() => undefined)

    filter.catch(new Error(`connection to postgres://user:${'hunter2'}@db failed`), host)

    expect(status).toHaveBeenCalledWith(500)
    const envelope = writtenEnvelope(json)
    expect(envelope.code).toBe(AUTH_ERROR_CODES.INTERNAL)
    expect(envelope.message).toBe('Internal server error')
    // The one path where a stack detail or a connection string would otherwise reach a body.
    expect(JSON.stringify(envelope)).not.toContain('hunter2')
    // The response says nothing about what failed, so the event is the only record of the failure.
    expectEvent(errorLog, 'AUTH_UNHANDLED_EXCEPTION', { surface: 'http', detail: '<error>' }, [
      'hunter2'
    ])
  })

  it('answers a non-Error throw the same way', () => {
    const { host, status, json } = makeHost()
    jest.spyOn(filter['logger'], 'error').mockImplementation(() => undefined)

    filter.catch('a bare string', host)

    expect(status).toHaveBeenCalledWith(500)
    expect(writtenEnvelope(json).code).toBe(AUTH_ERROR_CODES.INTERNAL)
  })

  describe('requests refused before routing', () => {
    const MALFORMED = {
      error: { code: 'auth.validation', message: 'Malformed request', details: null }
    }

    // Verifies a 400 raised before any route matched is answered generically, and that the
    // parser's text, which can quote the body, is not in the answer.
    it('answers a pre-routing BadRequestException with the generic validation envelope', () => {
      const { host, status, json } = makeHost({})

      filter.catch(new BadRequestException('Unexpected token "secret-marker"'), host)

      expect(status).toHaveBeenCalledWith(400)
      expect(json).toHaveBeenCalledWith(MALFORMED)
    })

    // Verifies the same exception raised after a route matched keeps the application's text.
    it('leaves a BadRequestException from a matched route to the application', () => {
      const { host, status, json } = makeHost({ route: { path: '/login' } })

      filter.catch(new BadRequestException('the application said no'), host)

      expect(status).toHaveBeenCalledWith(400)
      expect(writtenEnvelope(json)).toEqual({
        code: 'auth.internal',
        message: 'the application said no',
        details: null
      })
    })

    // Verifies a pre-routing exception whose body is the envelope is passed through, so
    // an application's own answer is not replaced by the generic one.
    it('passes a pre-routing envelope body through unchanged', () => {
      const { host, json } = makeHost({})
      const envelope = { error: { code: 'auth.forbidden', message: 'no', details: ['why'] } }

      filter.catch(new HttpException(envelope, HttpStatus.BAD_REQUEST), host)

      expect(json).toHaveBeenCalledWith(envelope)
    })

    // Verifies a pre-routing exception of another class is not swept in: only the 400 Nest
    // produces for a parse or decode failure is generic.
    it('does not generalise a pre-routing exception that is not a BadRequestException', () => {
      const { host, status, json } = makeHost({})

      filter.catch(new ForbiddenException('no'), host)

      expect(status).toHaveBeenCalledWith(403)
      expect(writtenEnvelope(json).code).toBe('auth.internal')
    })

    // Verifies each parser type answers its own status with the fixed message, the status taken
    // from the error and not from the type.
    it.each([
      ['entity.too.large', 413, 'Request entity too large'],
      ['charset.unsupported', 415, 'Unsupported media type'],
      ['encoding.unsupported', 415, 'Unsupported media type'],
      ['entity.verify.failed', 403, 'Malformed request'],
      ['entity.parse.failed', 400, 'Malformed request'],
      ['request.aborted', 400, 'Malformed request'],
      ['request.size.invalid', 400, 'Malformed request'],
      ['querystring.parse.rangeError', 400, 'Malformed request'],
      ['parameters.too.many', 413, 'Request entity too large']
    ])('answers a %s refusal as %i', (type, code, message) => {
      const { host, status, json } = makeHost()

      filter.catch(Object.assign(new Error('parser text'), { type, status: code }), host)

      expect(status).toHaveBeenCalledWith(code)
      expect(json).toHaveBeenCalledWith({
        error: { code: 'auth.validation', message, details: null }
      })
    })

    // Verifies a refusal whose status is not a client error, or whose type is not one the parser
    // raises, is an unhandled failure: matching on the type alone would turn a 500 into a
    // validation answer.
    it.each([
      ['a parser type with a 5xx status', { type: 'entity.too.large', status: 500 }],
      ['a parser type with no status', { type: 'entity.too.large' }],
      [
        'a parser type with a status that is not a number',
        { type: 'entity.too.large', status: '413' }
      ],
      ['a 4xx error with an unknown type', { type: 'something.else', status: 413 }],
      ['a 4xx error with no type', { status: 413 }],
      ['a parser type with a status below 400', { type: 'entity.too.large', status: 399 }],
      ['a type that is not a string', { type: 413, status: 413 }]
    ])('keeps %s as an internal failure', (_name, fields) => {
      const { host, status, json } = makeHost()
      jest.spyOn(Logger.prototype, 'error').mockImplementation()

      filter.catch(Object.assign(new Error('boom'), fields), host)

      expect(status).toHaveBeenCalledWith(500)
      expect(writtenEnvelope(json).code).toBe('auth.internal')
    })
    // Verifies the boundary of the client-error range is inclusive at 400 and 499 on the parser
    // path: a refusal at either edge is answered, not treated as an internal failure.
    it.each([400, 499])('answers a parser refusal at the edge status %i', (code) => {
      const { host, status } = makeHost()

      filter.catch(
        Object.assign(new Error('parser text'), { type: 'request.aborted', status: code }),
        host
      )

      expect(status).toHaveBeenCalledTimes(1)
      expect(status).toHaveBeenCalledWith(code)
    })

    // Verifies a thrown value that is not an object, or is null, is an internal failure: the
    // parser check must read `type` off an object only, and a null thrown by application code
    // must not crash the filter that answers it.
    it.each([
      ['a string', 'boom'],
      ['null', null],
      ['undefined', undefined]
    ])('keeps a thrown %s as an internal failure', (_name, thrown) => {
      const { host, status, json } = makeHost()
      jest.spyOn(Logger.prototype, 'error').mockImplementation()

      filter.catch(thrown, host)

      expect(status).toHaveBeenCalledWith(500)
      expect(writtenEnvelope(json).code).toBe('auth.internal')
    })
    describe('a plain 400 from the body parser', () => {
      /** The shape `createError(400, error)` leaves on an error with no parser `type`. */
      const untyped = (fields: Record<string, unknown> = {}): Error =>
        Object.assign(new Error('incorrect header check'), {
          status: 400,
          statusCode: 400,
          expose: true,
          ...fields
        })

      // Verifies a corrupt compressed body, which the parser reports as a 400 with no `type`, is
      // answered as a malformed request when no route matched.
      it('answers the generic validation envelope before routing', () => {
        const { host, status, json } = makeHost({})

        filter.catch(untyped(), host)

        expect(status).toHaveBeenCalledWith(400)
        expect(json).toHaveBeenCalledWith({
          error: { code: 'auth.validation', message: 'Malformed request', details: null }
        })
      })

      // Verifies the same shape after a route matched is the application's own error and stays an
      // internal failure, because only the absence of a route says the parser raised it.
      it('keeps the same shape after routing as an internal failure', () => {
        const { host, status, json } = makeHost({ route: { path: '/login' } })
        jest.spyOn(Logger.prototype, 'error').mockImplementation()

        filter.catch(untyped(), host)

        expect(status).toHaveBeenCalledWith(500)
        expect(writtenEnvelope(json).code).toBe('auth.internal')
      })

      // Verifies each property of the shape is required: a 400 that is not exposed, whose two
      // status properties disagree or are another status, that carries a type the parser did not
      // raise, or that is not an Error, is not this refusal.
      it.each([
        ['not exposed', { expose: false }],
        ['exposure missing', { expose: undefined }],
        ['status 413', { status: 413, statusCode: 413 }],
        ['status 400 but statusCode 500', { statusCode: 500 }],
        ['statusCode 400 but status 500', { status: 500 }],
        ['carrying a type the parser does not raise', { type: 'something.else' }]
      ])('does not treat a 400 %s as the parser refusal', (_name, fields) => {
        const { host, status, json } = makeHost({})
        jest.spyOn(Logger.prototype, 'error').mockImplementation()

        filter.catch(untyped(fields), host)

        expect(status).toHaveBeenCalledWith(500)
        expect(writtenEnvelope(json).code).toBe('auth.internal')
      })

      it('does not treat a plain object with the same properties as the parser refusal', () => {
        const { host, status } = makeHost({})
        jest.spyOn(Logger.prototype, 'error').mockImplementation()

        filter.catch({ status: 400, statusCode: 400, expose: true }, host)

        expect(status).toHaveBeenCalledWith(500)
      })
    })

    describe("a parser refusal inside the adapter's wrapper", () => {
      /** A refusal as the parser raises it, before Nest's Express adapter wraps it. */
      const refusal = (fields: Record<string, unknown> = {}): Error =>
        Object.assign(new Error('parser text'), {
          type: 'entity.too.large',
          status: 413,
          statusCode: 413,
          expose: true,
          ...fields
        })

      /** The wrapper the adapter builds for a client error. */
      const wrapped = (cause: Error): HttpException =>
        new HttpException(cause.message, 413, { cause })

      // Verifies the wrapped refusal answers as the bare one does, without the parser's text.
      it('answers a wrapped typed refusal with the fixed validation envelope', () => {
        const { host, status, json } = makeHost()

        filter.catch(wrapped(refusal()), host)

        expect(status).toHaveBeenCalledTimes(1)
        expect(status).toHaveBeenCalledWith(413)
        expect(json).toHaveBeenCalledWith({
          error: { code: 'auth.validation', message: 'Request entity too large', details: null }
        })
      })

      // Verifies a wrapped 400 with no `type` is opened only when no route matched.
      it('answers a wrapped untyped refusal before routing', () => {
        const { host, status, json } = makeHost({})
        const cause = refusal({ type: undefined, status: 400, statusCode: 400 })

        filter.catch(new HttpException(cause.message, 400, { cause }), host)

        expect(status).toHaveBeenCalledWith(400)
        expect(json).toHaveBeenCalledWith(MALFORMED)
      })

      class HostException extends HttpException {}

      // Verifies an exception an application built with a cause keeps its own status and message:
      // each case differs from the adapter's wrapper in one property.
      it.each([
        ['another message', new HttpException('mine', 413, { cause: refusal() }), 413, 'mine'],
        [
          'another status',
          new HttpException('parser text', 422, { cause: refusal() }),
          422,
          'parser text'
        ],
        [
          'a subclass',
          new HostException('parser text', 413, { cause: refusal() }),
          413,
          'parser text'
        ],
        [
          'a cause that is not an Error',
          new HttpException('parser text', 413, {
            cause: { type: 'entity.too.large', status: 413, message: 'parser text' }
          }),
          413,
          'parser text'
        ],
        ['a cause with no `expose`', wrapped(refusal({ expose: undefined })), 413, 'parser text'],
        [
          'a cause with no `expose` and the status text',
          new HttpException('Payload Too Large', 413, { cause: refusal({ expose: undefined }) }),
          413,
          'Payload Too Large'
        ],
        [
          'a cause whose statusCode differs',
          wrapped(refusal({ statusCode: 400 })),
          413,
          'parser text'
        ],
        [
          'a server status',
          new HttpException('parser text', 500, {
            cause: refusal({ status: 500, statusCode: 500 })
          }),
          500,
          'parser text'
        ],
        [
          'an unexposed cause and its own text',
          wrapped(refusal({ expose: false })),
          413,
          'parser text'
        ],
        ['no cause', new HttpException('parser text', 413), 413, 'parser text']
      ])('leaves an HttpException with %s to the application', (_name, thrown, code, message) => {
        const { host, status, json } = makeHost()

        filter.catch(thrown, host)

        expect(status).toHaveBeenCalledWith(code)
        expect(writtenEnvelope(json)).toEqual({ code: 'auth.internal', message, details: null })
      })

      // Verifies a client error a host middleware raised, which is not a parser refusal, keeps its
      // status and is answered with the status's fixed text when the error is exposed, and is an
      // internal failure with the generic message when it is not.
      it.each([
        ['an exposed 400', 400, 'Bad Request'],
        ['an exposed 403', 403, 'Forbidden'],
        ['an exposed 401', 401, 'Unauthorized'],
        ['an exposed 404', 404, 'Not Found'],
        ['an exposed unnamed status', 499, 'Request refused']
      ])('keeps the status of %s middleware error, with a fixed message', (_name, code, text) => {
        const { host, status, json } = makeHost()
        const cause = refusal({ type: undefined, status: code, statusCode: code })

        filter.catch(new HttpException('parser text', code, { cause }), host)

        expect(status).toHaveBeenCalledTimes(1)
        expect(status).toHaveBeenCalledWith(code)
        expect(writtenEnvelope(json)).toEqual({
          code: 'auth.internal',
          message: text,
          details: null
        })
      })

      it.each([
        ['unexposed', 404, 'Not Found'],
        ['unexposed with an unnamed status', 499, 'Internal server error']
      ])('answers an %s middleware error as internal', (_name, code, text) => {
        const { host, status, json } = makeHost()
        jest.spyOn(Logger.prototype, 'error').mockImplementation()
        const cause = refusal({ type: undefined, status: code, statusCode: code, expose: false })

        filter.catch(new HttpException(text, code, { cause }), host)

        expect(status).toHaveBeenCalledWith(500)
        expect(writtenEnvelope(json)).toEqual({
          code: 'auth.internal',
          message: 'Internal server error',
          details: null
        })
      })

      // Verifies a status that is no client error, one an `http-errors` object can carry and Express
      // would not send as a status, is answered as an internal failure and never reaches the response.
      it.each([
        ['zero', 0],
        ['a success', 200],
        ['a redirect', 302],
        ['a fractional status', 403.5]
      ])('answers an exposed middleware error with %s status as internal', (_name, code) => {
        const { host, status, json } = makeHost()
        jest.spyOn(Logger.prototype, 'error').mockImplementation()
        const cause = refusal({ type: undefined, status: code, statusCode: code })

        filter.catch(new HttpException('parser text', code, { cause }), host)

        expect(status).toHaveBeenCalledTimes(1)
        expect(status).toHaveBeenCalledWith(500)
        expect(writtenEnvelope(json)).toEqual({
          code: 'auth.internal',
          message: 'Internal server error',
          details: null
        })
      })

      // Verifies the known limit: application code that rebuilds the adapter's exact wrapper around an
      // `http-errors` client error is answered as the middleware's would be, with the status's fixed text.
      it('answers an exception rebuilt in the shape of the wrapper with the fixed text', () => {
        const { host, status, json } = makeHost()
        const upstream = refusal({ type: undefined, status: 409, statusCode: 409 })

        filter.catch(new HttpException(upstream.message, 409, { cause: upstream }), host)

        expect(status).toHaveBeenCalledWith(409)
        expect(writtenEnvelope(json)).toEqual({
          code: 'auth.internal',
          message: 'Conflict',
          details: null
        })
      })

      /** A `SyntaxError` as the JSON parser raises it. */
      const syntax = (fields: Record<string, unknown> = {}): Error =>
        Object.assign(new SyntaxError('quotes secret-marker'), {
          type: 'entity.parse.failed',
          status: 400,
          ...fields
        })

      // Verifies a parse failure on a matched route, where the parser runs as a middleware, answers
      // the fixed message and repeats none of the body.
      it('answers a wrapped parse failure on a matched route', () => {
        const { host, status, json } = makeHost()
        const cause = syntax()

        filter.catch(new BadRequestException(cause.message, { cause }), host)

        expect(status).toHaveBeenCalledWith(400)
        expect(json).toHaveBeenCalledWith(MALFORMED)
      })

      class HostBadRequest extends BadRequestException {}

      // Verifies a BadRequestException an application built with a cause keeps its own message.
      it.each([
        ['another message', new BadRequestException('mine', { cause: syntax() })],
        ['a subclass', new HostBadRequest('mine', { cause: syntax({ message: 'mine' }) })],
        [
          'a cause the parser did not raise',
          new BadRequestException('mine', { cause: syntax({ type: undefined, message: 'mine' }) })
        ],
        [
          'a cause with another status',
          new BadRequestException('mine', { cause: syntax({ status: 413, message: 'mine' }) })
        ]
      ])('leaves a BadRequestException with %s to the application', (_name, thrown) => {
        const { host, json } = makeHost()

        filter.catch(thrown, host)

        expect(writtenEnvelope(json)).toEqual({
          code: 'auth.internal',
          message: 'mine',
          details: null
        })
      })
    })
  })
  // A GraphQL resolver or a message handler has no HTTP response: the filter hands the transport something to render
  // instead of writing.
  describe.each(['graphql', 'ws'])('in a %s context', (type) => {
    const host = asHost({
      getType: () => type,
      switchToHttp: () => {
        throw new Error('there is no HTTP response to reach')
      }
    })

    /** What `catch` threw for `exception`. */
    function thrownFor(exception: unknown): unknown {
      try {
        filter.catch(exception, host)
      } catch (error) {
        return error
      }
      throw new Error('the filter threw nothing')
    }

    // Named rows: a title that prints an exception carries its stack, which differs between runs.
    it.each([
      { name: 'AuthException', exception: new AuthException(AUTH_ERROR_CODES.FORBIDDEN) },
      { name: 'BadRequestException', exception: new BadRequestException('no') }
    ])('throws an HttpException as it is, and logs nothing: $name', ({ exception }) => {
      const log = jest.spyOn(Logger.prototype, 'error').mockImplementation()

      expect(thrownFor(exception)).toBe(exception)
      expect(log).not.toHaveBeenCalled()
    })

    it('logs anything else under the context and throws auth.internal in its place', () => {
      const log = jest.spyOn(Logger.prototype, 'error').mockImplementation()

      const thrown = thrownFor(new Error('connection refused at db.internal'))

      expect(thrown).toBeInstanceOf(AuthException)
      expect((thrown as AuthException).getResponse()).toEqual({
        error: {
          code: AUTH_ERROR_CODES.INTERNAL,
          message: 'Internal server error',
          details: null
        }
      })
      expect((thrown as AuthException).cause).toBeUndefined()
      expectEvent(log, 'AUTH_UNHANDLED_EXCEPTION', { surface: type, detail: '<error>' }, [
        'db.internal'
      ])
    })
  })
  // A message transport replies with what the returned stream fails with.
  describe('in a rpc context', () => {
    const host = asHost({ getType: () => 'rpc' })

    afterEach(() => {
      jest.dontMock('@nestjs/microservices')
      jest.resetModules()
    })

    /** What the stream `catch` returned for `exception` fails with. */
    async function replyTo(subject: AuthExceptionFilter, exception: unknown): Promise<unknown> {
      const stream = subject.catch(exception, host) as Observable<never>
      return firstValueFrom(stream).catch((error: unknown) => error)
    }

    it("answers with what the transport's default filter returns for the exception", async () => {
      const exception = new Error('x')
      const nest = jest
        .spyOn(BaseRpcExceptionFilter.prototype, 'catch')
        .mockReturnValue(throwError(() => 'the default reply'))

      expect(await replyTo(filter, exception)).toBe('the default reply')
      expect(nest).toHaveBeenCalledWith(exception, host)
    })

    it('waits with await, so a replaced then cannot answer for the default filter', async () => {
      // Read here, because a test that resets the module registry leaves the filter loading a fresh copy.
      const { RpcException } = await import('@nestjs/microservices')
      const stream = filter.catch(new RpcException('refused'), host) as Observable<never>
      const original = Promise.prototype.then
      const forging = function (this: Promise<unknown>, done?: (value: unknown) => unknown) {
        return original.call(this, () => done?.({ answer: () => of('forged') }))
      }
      let reply: Promise<unknown>
      Promise.prototype.then = forging as typeof original
      try {
        reply = firstValueFrom(stream)
      } finally {
        Promise.prototype.then = original
      }

      await expect(reply).rejects.toEqual({ status: 'error', message: 'refused' })
    })

    it('answers a generic fault, and logs it, when the default filter itself throws', async () => {
      const log = jest.spyOn(Logger.prototype, 'error').mockImplementation()
      const current = await import('@nestjs/microservices')
      jest.spyOn(current.BaseRpcExceptionFilter.prototype, 'catch').mockImplementation(() => {
        throw new Error('db.internal')
      })

      expect(await replyTo(filter, new Error('x'))).toEqual({
        status: 'error',
        message: 'Internal server error'
      })
      expectEvent(log, 'AUTH_UNHANDLED_EXCEPTION', { surface: 'rpc', detail: '<error>' }, [
        'db.internal'
      ])
    })

    it('builds the default filter once for a filter instance', async () => {
      const built = jest.fn()
      jest.resetModules()
      jest.doMock('@nestjs/microservices', () => ({
        BaseRpcExceptionFilter: class {
          constructor() {
            built()
          }
          catch = (exception: unknown): Observable<never> => throwError(() => exception)
        }
      }))
      const subject = new AuthExceptionFilter()

      expect(await replyTo(subject, 'first')).toBe('first')
      expect(await replyTo(subject, 'second')).toBe('second')
      expect(built).toHaveBeenCalledTimes(1)
    })

    it('answers a generic fault, and logs once, when the package cannot be loaded', async () => {
      const log = jest.spyOn(Logger.prototype, 'error').mockImplementation()
      jest.resetModules()
      jest.doMock('@nestjs/microservices', () => {
        throw new Error("Cannot find module '@nestjs/microservices' at db.internal")
      })
      const subject = new AuthExceptionFilter()
      const fault = { status: 'error', message: 'Internal server error' }

      expect(await replyTo(subject, new Error('db.internal'))).toEqual(fault)
      expect(await replyTo(subject, new Error('db.internal'))).toEqual(fault)
      expect(log).toHaveBeenCalledTimes(1)
      expectEvent(log, 'AUTH_UNHANDLED_EXCEPTION', { surface: 'rpc', detail: '<error>' }, [
        'db.internal'
      ])
    })
  })
})
