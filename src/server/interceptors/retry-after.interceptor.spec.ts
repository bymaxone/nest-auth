/**
 * @fileoverview Tests for {@link RetryAfterInterceptor}.
 *
 * The property under test: a `429` the handler raises with a positive `retryAfterSeconds` leaves
 * the response with `Retry-After`, and every failure, that one included, reaches the exception
 * layer as the very same error. A response that did not fail is left alone.
 */

import { HttpStatus } from '@nestjs/common'
import { INTERCEPTORS_METADATA } from '@nestjs/common/constants'
import { ExecutionContextHost } from '@nestjs/core/helpers/execution-context-host'
import { lastValueFrom, of, throwError } from 'rxjs'

import { RetryAfterInterceptor } from './retry-after.interceptor'
import { EmailChangeController } from '../controllers/email-change.controller'
import { AUTH_ERROR_CODES } from '../errors/auth-error-codes'
import { AuthException } from '../errors/auth-exception'

import type { CallHandler, ExecutionContext } from '@nestjs/common'

/** An ExecutionContext whose response records the headers set on it. */
function makeContext(): { ctx: ExecutionContext; setHeader: jest.Mock } {
  const setHeader = jest.fn()
  const ctx = new ExecutionContextHost([{}, { setHeader }])
  return { ctx, setHeader }
}

describe('RetryAfterInterceptor', () => {
  const interceptor = new RetryAfterInterceptor()

  it('puts the wait of a refused request in Retry-After and rethrows the same error', async () => {
    const refusal = new AuthException(AUTH_ERROR_CODES.TOO_MANY_REQUESTS, {
      retryAfterSeconds: 42.2
    })
    const bodyBefore = JSON.stringify(refusal.getResponse())
    const { ctx, setHeader } = makeContext()
    const handler: CallHandler = { handle: () => throwError(() => refusal) }

    await expect(lastValueFrom(interceptor.intercept(ctx, handler))).rejects.toBe(refusal)

    expect(setHeader).toHaveBeenCalledWith('Retry-After', '43')
    expect(JSON.stringify(refusal.getResponse())).toBe(bodyBefore)
    expect(refusal.getStatus()).toBe(HttpStatus.TOO_MANY_REQUESTS)
  })

  it.each([
    ['another status', new AuthException(AUTH_ERROR_CODES.EMAIL_CHANGE_NOT_PENDING)],
    ['a 429 with no wait', new AuthException(AUTH_ERROR_CODES.TOO_MANY_REQUESTS)],
    [
      'a 429 whose wait is not positive',
      new AuthException(AUTH_ERROR_CODES.TOO_MANY_REQUESTS, { retryAfterSeconds: 0 })
    ],
    [
      'a 429 whose wait is not a number',
      new AuthException(AUTH_ERROR_CODES.TOO_MANY_REQUESTS, { retryAfterSeconds: '5' })
    ],
    ['a failure that is not an AuthException', new Error('boom')]
  ])('sets no Retry-After for %s', async (_label, error) => {
    const { ctx, setHeader } = makeContext()
    const handler: CallHandler = { handle: () => throwError(() => error) }

    await expect(lastValueFrom(interceptor.intercept(ctx, handler))).rejects.toBe(error)

    expect(setHeader).not.toHaveBeenCalled()
  })

  it('leaves the response of a handler that succeeded untouched', async () => {
    const { ctx, setHeader } = makeContext()
    const handler: CallHandler = { handle: () => of({ pending: null }) }

    await expect(lastValueFrom(interceptor.intercept(ctx, handler))).resolves.toEqual({
      pending: null
    })

    expect(setHeader).not.toHaveBeenCalled()
  })

  it('is applied to the resend route and to no other route of the email change controller', () => {
    const applied = (name: keyof EmailChangeController): unknown[] =>
      Reflect.getMetadata(INTERCEPTORS_METADATA, EmailChangeController.prototype[name]) ?? []

    expect(applied('resendChange')).toEqual([RetryAfterInterceptor])
    expect(applied('cancelChange')).toEqual([])
    expect(applied('requestChange')).toEqual([])
  })
})
