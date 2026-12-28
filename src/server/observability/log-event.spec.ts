/**
 * @fileoverview A log event reaches the host's logger as one object, at the level the catalog gives it, and a
 * host logger that throws synchronously does not change what the flow that logged does.
 *
 * @layer Test
 */

import { Logger } from '@nestjs/common'
import type { LoggerService } from '@nestjs/common'

import {
  logAuditAppend,
  logDelivery,
  logEventAppend,
  logHook,
  logUnhandled,
  logEvent
} from './log-event'
import { AUTH_LOG_EVENTS } from './log-events'
import type { AuthLogEvent } from './log-events'

/** A host logger that records what it receives and, when asked, throws from the method of a level. */
function hostLogger(throwingLevel?: 'log' | 'warn' | 'error'): LoggerService & {
  received: Array<[string, unknown[]]>
} {
  const received: Array<[string, unknown[]]> = []
  const at =
    (level: 'log' | 'warn' | 'error') =>
    (...args: unknown[]): void => {
      received.push([level, args])
      if (level === throwingLevel) throw new Error('the host logger broke')
    }
  return { received, log: at('log'), warn: at('warn'), error: at('error') }
}

describe('logEvent', () => {
  afterEach(() => {
    Logger.overrideLogger(['log', 'warn', 'error', 'debug', 'verbose', 'fatal'])
  })

  // Scenario: every event of the catalog, written through a real Nest Logger over a host logger. Expected: the
  // host receives one object at the catalog's level, with the code, the catalog's message and the fields.
  it.each(Object.keys(AUTH_LOG_EVENTS) as AuthLogEvent[])(
    'writes %s as one object at its catalog level through a Nest Logger',
    (event) => {
      const host = hostLogger()
      Logger.overrideLogger(host)
      const fields = { plane: 'dashboard', flow: 'challenge' }

      logEvent(new Logger('Unit'), event, fields)

      expect(host.received).toHaveLength(1)
      const [level, args] = host.received[0] as [string, unknown[]]
      expect(level).toBe(AUTH_LOG_EVENTS[event].level)
      expect(args[0]).toStrictEqual({ ...fields, event, message: AUTH_LOG_EVENTS[event].message })
    }
  )

  // Scenario: an event that declares `userId`, and one that does not. Expected: the first reaches the host with the
  // same value under `subjectUserId`, the second with no such field even when a caller passes `userId`. Why: a
  // logger that owns `userId` drops it, and a refusal must name no one.
  it('repeats userId as subjectUserId only for an event that declares it', () => {
    const host = hostLogger()
    Logger.overrideLogger(host)

    logEvent(new Logger('Unit'), 'AUTH_ACCOUNT_DELETED', { userId: 'u-1', tenantId: 't-1' })
    logEvent(new Logger('Unit'), 'AUTH_LOGIN_LOCKED', { plane: 'dashboard', userId: 'u-1' })
    logEvent(new Logger('Unit'), 'AUTH_ACCOUNT_DELETED', { tenantId: 't-1' })

    const [deleted, locked, anonymous] = host.received.map(([, args]) => args[0])
    expect(deleted).toMatchObject({ userId: 'u-1', subjectUserId: 'u-1', tenantId: 't-1' })
    expect(locked).not.toHaveProperty('subjectUserId')
    expect(anonymous).not.toHaveProperty('subjectUserId')
  })

  // Scenario: a field named like the code or the message. Expected: the event keeps the catalog's code and
  // text. Why: the message is library text, and no caller may put a value in it.
  it('does not let a field replace the code or the message', () => {
    const host = hostLogger()
    Logger.overrideLogger(host)

    logEvent(new Logger('Unit'), 'AUTH_LOGIN_LOCKED', { event: 'forged', message: 'forged' })

    expect(host.received[0]?.[1][0]).toStrictEqual({
      event: 'AUTH_LOGIN_LOCKED',
      message: AUTH_LOG_EVENTS.AUTH_LOGIN_LOCKED.message
    })
  })

  // Scenario: the host logger throws synchronously at each level, through a real Nest Logger. Expected: the call
  // returns, so the flow that logged goes on and answers as it would have. A Nest Logger does not return what
  // the host's `LoggerService` returns, so an asynchronous logger that rejects is the host's own unhandled
  // rejection and is not covered here.
  it.each([
    ['AUTH_LOGIN_LOCKED', 'warn'],
    ['AUTH_OTP_STORE_FAILED', 'error']
  ] as const)('goes on when the host logger throws at %s (%s)', (event, level) => {
    const host = hostLogger(level)
    Logger.overrideLogger(host)

    expect(() => logEvent(new Logger('Unit'), event, { detail: 'x' })).not.toThrow()

    expect(host.received).toHaveLength(1)
  })
})

describe('the named log helpers', () => {
  afterEach(() => {
    Logger.overrideLogger(['log', 'warn', 'error', 'debug', 'verbose', 'fatal'])
  })

  /** Runs one write and returns the single object the host logger received. */
  function written(write: (logger: Logger) => void): Record<string, unknown> {
    const host = hostLogger()
    Logger.overrideLogger(host)
    write(new Logger('Unit'))
    expect(host.received).toHaveLength(1)
    return (host.received[0] as [string, unknown[]])[1][0] as Record<string, unknown>
  }

  it('writes a failed hook with its name and how it failed', () => {
    expect(written((l) => logHook(l, 'afterLogin', 'rejected'))).toMatchObject({
      event: 'AUTH_HOOK_FAILED',
      hook: 'afterLogin',
      how: 'rejected'
    })
  })

  it('writes a failed audit append with the event type and the code', () => {
    expect(written((l) => logAuditAppend(l, 'member.invited', 'auth.internal'))).toMatchObject({
      event: 'AUTH_WORKSPACE_AUDIT_APPEND_FAILED',
      type: 'member.invited',
      code: 'auth.internal'
    })
  })

  it('writes a failed event append with the event type only', () => {
    const line = written((l) => logEventAppend(l, 'LOGIN_SUCCESS' as never))

    expect(line).toMatchObject({ event: 'AUTH_EVENT_APPEND_FAILED', type: 'LOGIN_SUCCESS' })
  })

  it('writes a failed delivery with its kind and a description, never the error text', () => {
    const line = written((l) => logDelivery(l, 'password_reset' as never, new Error('smtp secret')))

    expect(line).toMatchObject({ event: 'AUTH_DELIVERY_FAILED', kind: 'password_reset' })
    expect(JSON.stringify(line)).not.toContain('smtp secret')
    expect(typeof line['detail']).toBe('string')
  })

  it('writes an unhandled exception with its surface and a description', () => {
    const line = written((l) => logUnhandled(l, 'rpc', new Error('db password')))

    expect(line).toMatchObject({ event: 'AUTH_UNHANDLED_EXCEPTION', surface: 'rpc' })
    expect(JSON.stringify(line)).not.toContain('db password')
    expect(typeof line['detail']).toBe('string')
  })
})
