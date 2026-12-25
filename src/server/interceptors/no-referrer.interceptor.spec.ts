/**
 * @fileoverview Tests for {@link NoReferrerInterceptor}.
 *
 * The property under test: the route it guards answers with `Referrer-Policy: no-referrer`
 * before its handler runs, so no outcome of that route leaks its address to the next page.
 */

import { NoReferrerInterceptor } from './no-referrer.interceptor'

import type { CallHandler, ExecutionContext } from '@nestjs/common'

function makeContext(): { ctx: ExecutionContext; headers: Record<string, string> } {
  const headers: Record<string, string> = {}
  const response = {
    setHeader: (name: string, value: string) => {
      headers[name] = value
    }
  }
  const ctx = {
    switchToHttp: () => ({ getResponse: () => response })
  } as unknown as ExecutionContext
  return { ctx, headers }
}

describe('NoReferrerInterceptor', () => {
  const interceptor = new NoReferrerInterceptor()

  // Scenario: an ordinary handler. Expected: the policy is set and the handler stream is
  // returned untouched.
  it('should stamp no-referrer and return the handler stream untouched', () => {
    const { ctx, headers } = makeContext()
    const stream = Symbol('handler-stream')
    const next = { handle: () => stream } as unknown as CallHandler

    expect(interceptor.intercept(ctx, next)).toBe(stream)
    expect(headers).toEqual({ 'Referrer-Policy': 'no-referrer' })
  })

  // Scenario: the handler throws. Expected: the policy is already on the response, since it is
  // set before the handler is called.
  it('should stamp the policy before the handler runs', () => {
    const { ctx, headers } = makeContext()
    const next = {
      handle: () => {
        expect(headers['Referrer-Policy']).toBe('no-referrer')
        throw new Error('handler failed')
      }
    } as unknown as CallHandler

    expect(() => interceptor.intercept(ctx, next)).toThrow('handler failed')
  })
})
