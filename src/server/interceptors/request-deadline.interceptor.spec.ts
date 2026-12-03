/**
 * @fileoverview Tests for {@link RequestDeadlineInterceptor}: the signal reaches the handler
 * across its awaits, and every controller that can issue or rotate a session carries it.
 */

import { readdirSync } from 'node:fs'
import { join } from 'node:path'

import { INTERCEPTORS_METADATA, PATH_METADATA } from '@nestjs/common/constants'

import { RequestDeadlineInterceptor } from './request-deadline.interceptor'
import { throwIfRequestCut } from '../utils/request-deadline'

import type { CallHandler, ExecutionContext } from '@nestjs/common'

const KEY = Symbol.for('@bymax-one/nest-core:request-deadline-signal')

/** A stand-in for an Observable: runs `produce` with the subscriber on subscribe, like `new Observable(fn)`. */
class FakeStream {
  constructor(private readonly produce: (subscriber: Subscriber) => unknown) {}
  subscribe(subscriber: Subscriber): unknown {
    return this.produce(subscriber)
  }
}

interface Subscriber {
  done: (value: unknown) => void
  failed: (error: unknown) => void
}

function contextOf(request: object): ExecutionContext {
  return { switchToHttp: () => ({ getRequest: () => request }) } as unknown as ExecutionContext
}

/** A handler whose work starts at subscribe and checks the deadline after an await. */
function handlerThatChecks(): CallHandler {
  return {
    handle: () =>
      new FakeStream((subscriber) => {
        void (async () => {
          await new Promise<void>((resolve) => setImmediate(resolve))
          throwIfRequestCut()
        })().then(
          () => subscriber.done('ok'),
          (error: unknown) => subscriber.failed(error)
        )
      })
  } as unknown as CallHandler
}

function run(stream: unknown): Promise<unknown> {
  return new Promise((resolve, reject) => {
    ;(stream as FakeStream).subscribe({ done: resolve, failed: reject })
  })
}

describe('RequestDeadlineInterceptor', () => {
  const interceptor = new RequestDeadlineInterceptor()

  // Scenario: no deadline on the request. Expected: the handler's own stream, untouched.
  it('should return the handler stream untouched when the request has no deadline', () => {
    const stream = new FakeStream(() => undefined)
    const next = { handle: () => stream } as unknown as CallHandler

    expect(interceptor.intercept(contextOf({}), next)).toBe(stream)
  })

  // Scenario: a value under the key that is not an AbortSignal. Expected: ignored, handler runs.
  it('should ignore a value that is not an AbortSignal', async () => {
    const request = { [KEY]: { aborted: true } }

    await expect(run(interceptor.intercept(contextOf(request), handlerThatChecks()))).resolves.toBe(
      'ok'
    )
  })

  // Scenario: a live deadline, the handler checks after an await. Expected: it completes.
  it('should let a handler finish while the deadline has not passed', async () => {
    const request = { [KEY]: new AbortController().signal }

    await expect(run(interceptor.intercept(contextOf(request), handlerThatChecks()))).resolves.toBe(
      'ok'
    )
  })

  // Scenario: the deadline aborts before the handler's write, which sits after an await.
  // Expected: the write is refused with the deadline's reason — the context holds across awaits
  // because the handler is subscribed inside it, not merely created inside it.
  it('should refuse the write of a handler whose deadline aborted, after an await', async () => {
    const controller = new AbortController()
    const reason = new Error('deadline')
    controller.abort(reason)
    const request = { [KEY]: controller.signal }

    await expect(run(interceptor.intercept(contextOf(request), handlerThatChecks()))).rejects.toBe(
      reason
    )
  })

  // Scenario: every controller the library registers, found by walking the source, not by a hand
  // list. Expected: each carries the interceptor at class level. Why: any route can reach a write
  // that issues, rotates or limits a session (login, register, refresh, MFA, OAuth, invitations,
  // workspace and platform ones), and a route without the interceptor is the one a cut request
  // still writes a session from. A new controller without it fails here.
  it('should be applied to every controller the library registers', () => {
    const root = join(__dirname, '..')
    const files = (readdirSync(root, { recursive: true }) as string[]).filter(
      (file) => file.endsWith('.controller.ts') && !file.includes('__tests__')
    )
    expect(files.length).toBeGreaterThan(10)

    for (const file of files) {
      const exported = jest.requireActual<Record<string, unknown>>(join(root, file))
      const controllers = Object.values(exported).filter(
        (value): value is object =>
          typeof value === 'function' && Reflect.hasMetadata(PATH_METADATA, value)
      )
      expect(controllers.length).toBeGreaterThan(0)
      for (const controller of controllers) {
        expect(Reflect.getMetadata(INTERCEPTORS_METADATA, controller)).toContain(
          RequestDeadlineInterceptor
        )
      }
    }
  })
})
