/**
 * @fileoverview Tests for {@link NoReferrerInterceptor}.
 *
 * The property under test: the route it guards answers with `Referrer-Policy: no-referrer`
 * before its handler runs, so no outcome of that route leaks its address to the next page.
 *
 * @layer Test
 */

import { NoReferrerInterceptor } from './no-referrer.interceptor'
import { partial } from '../oauth/__tests__/partial'

import type { CallHandler, ExecutionContext } from '@nestjs/common'
import type { HttpArgumentsHost } from '@nestjs/common/interfaces/features/arguments-host.interface'

/** A handler that answers with the given stream, or runs the given body. */
function handler(handle: () => unknown): CallHandler {
  return partial<CallHandler>({ handle: handle as never })
}

function makeContext(): { ctx: ExecutionContext; headers: Record<string, string> } {
  const headers: Record<string, string> = {}
  const response = {
    setHeader: (name: string, value: string) => {
      headers[name] = value
    }
  }
  const http = partial<HttpArgumentsHost>({ getResponse: (() => response) as never })
  const ctx = partial<ExecutionContext>({ switchToHttp: () => http })
  return { ctx, headers }
}

describe('NoReferrerInterceptor', () => {
  const interceptor = new NoReferrerInterceptor()

  // Scenario: an ordinary handler. Expected: the policy is set and the handler stream is
  // returned untouched.
  it('should stamp no-referrer and return the handler stream untouched', () => {
    const { ctx, headers } = makeContext()
    const stream = Symbol('handler-stream')
    const next = handler(() => stream)

    expect(interceptor.intercept(ctx, next)).toBe(stream)
    expect(headers).toEqual({ 'Referrer-Policy': 'no-referrer' })
  })

  // Scenario: the handler throws. Expected: the policy is already on the response, since it is
  // set before the handler is called.
  it('should stamp the policy before the handler runs', () => {
    const { ctx, headers } = makeContext()
    const next = handler(() => {
      expect(headers['Referrer-Policy']).toBe('no-referrer')
      throw new Error('handler failed')
    })

    expect(() => interceptor.intercept(ctx, next)).toThrow('handler failed')
  })
})
