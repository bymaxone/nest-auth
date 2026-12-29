/**
 * @fileoverview A route marked with `@ObserveAuth` is counted from what it returns or throws, run inside a
 * span, and answers exactly as it would unobserved.
 *
 * @layer Test
 */

import type { CallHandler, ExecutionContext } from '@nestjs/common'
import { Reflector } from '@nestjs/core'
import { ExecutionContextHost } from '@nestjs/core/helpers/execution-context-host'
import { EMPTY, lastValueFrom, of, throwError } from 'rxjs'

import { AUTH_ERROR_CODES } from '../errors/auth-error-codes'
import type { AuthErrorCode } from '../errors/auth-error-codes'
import { AuthException } from '../errors/auth-exception'
import { AuthMetricsTally } from './auth-metrics-tally'
import { AuthTracing } from './auth-tracing'
import { AuthObservabilityInterceptor, ObserveAuth, OBSERVE_AUTH_METADATA } from './observe-auth'
import type { ObservedOperation, ObservedPlane } from './observe-auth'
import { observed, onPlane } from './observed-outcome'
import type { AuthPlane } from '../services/auth-token-verifier.service'

/** A handler decorated for the operation and plane, as a controller method would be. */
function handlerFor(operation: ObservedOperation, plane: ObservedPlane): () => void {
  class Probe {
    handle(): void {
      // The decorated method.
    }
  }
  const descriptor = Object.getOwnPropertyDescriptor(Probe.prototype, 'handle')
  if (descriptor === undefined) throw new Error('no descriptor')
  ObserveAuth(operation, plane)(Probe.prototype, 'handle', descriptor)
  return Probe.prototype.handle
}

/** The interceptor over a real tally and a seam that is not loaded (the operation runs bare). */
function build(): { interceptor: AuthObservabilityInterceptor; tally: AuthMetricsTally } {
  const tally = new AuthMetricsTally()
  return {
    tally,
    interceptor: new AuthObservabilityInterceptor(new Reflector(), tally, new AuthTracing())
  }
}

/** A context whose handler is the given function. */
function contextOf(handler: () => void): ExecutionContext {
  return new ExecutionContextHost([], class Probe {}, handler)
}

/** Runs the interceptor over a handler that returns `result`. */
function returning(
  interceptor: AuthObservabilityInterceptor,
  handler: () => void,
  result: unknown
): Promise<unknown> {
  const next: CallHandler = { handle: () => of(result) }
  return lastValueFrom(interceptor.intercept(contextOf(handler), next))
}

/** Runs the interceptor over a handler that throws `error`. */
function throwing(
  interceptor: AuthObservabilityInterceptor,
  handler: () => void,
  error: unknown
): Promise<unknown> {
  const next: CallHandler = { handle: () => throwError(() => error) }
  return lastValueFrom(interceptor.intercept(contextOf(handler), next))
}

const refused = (code: AuthErrorCode): AuthException => new AuthException(code)

/** A library exception whose body carries no usable code, which nothing in the library throws today. */
function oddlyShaped(body: object): AuthException {
  return Object.assign(new AuthException(AUTH_ERROR_CODES.FORBIDDEN), { getResponse: () => body })
}

describe('@ObserveAuth', () => {
  // Scenario: the decorator is applied. Expected: the operation and the plane are on the handler.
  it('records the operation and the plane on the handler', () => {
    const handler = handlerFor('refresh', 'platform')

    expect(OBSERVE_AUTH_METADATA).toBe('bymax-one:observe-auth')
    expect(Reflect.getMetadata(OBSERVE_AUTH_METADATA, handler)).toEqual({
      operation: 'refresh',
      plane: 'platform'
    })
  })
})

describe('AuthObservabilityInterceptor — logins', () => {
  // Scenario: a login that returns tokens and one that returns an MFA challenge. Expected: success and
  // mfa_required on the plane of the route, one after the other, and the result unchanged.
  it('counts a login that returns tokens and one that asks for MFA', async () => {
    const { interceptor, tally } = build()
    const handler = handlerFor('login', 'dashboard')
    const tokens = { user: { id: 'u' }, accessToken: 'a' }
    const challenge = { mfaRequired: true, mfaTempToken: 't' }

    await expect(returning(interceptor, handler, tokens)).resolves.toBe(tokens)
    expect(tally.snapshot().logins.dashboard).toMatchObject({ success: 1, mfa_required: 0 })
    await expect(returning(interceptor, handler, challenge)).resolves.toBe(challenge)

    expect(tally.snapshot().logins.dashboard).toMatchObject({ success: 1, mfa_required: 1 })
    expect(tally.snapshot().logins.platform.success).toBe(0)
  })

  // Scenario: each refusal a login can end with. Expected: counted under its outcome, and rethrown as is.
  it.each([
    [AUTH_ERROR_CODES.INVALID_CREDENTIALS, 'invalid_credentials'],
    [AUTH_ERROR_CODES.ACCOUNT_LOCKED, 'locked'],
    [AUTH_ERROR_CODES.ACCOUNT_INACTIVE, 'blocked'],
    [AUTH_ERROR_CODES.ACCOUNT_SUSPENDED, 'blocked'],
    [AUTH_ERROR_CODES.ACCOUNT_BANNED, 'blocked'],
    [AUTH_ERROR_CODES.PENDING_APPROVAL, 'blocked']
  ] as const)('counts %s as %s and rethrows it', async (code, outcome) => {
    const { interceptor, tally } = build()
    const failure = refused(code)

    await expect(throwing(interceptor, handlerFor('login', 'platform'), failure)).rejects.toBe(
      failure
    )

    expect(tally.snapshot().logins.platform[outcome]).toBe(1)
  })

  // Scenario: an end that is not one of the counted outcomes (an unverified address, a plain error).
  // Expected: nothing is counted and the error passes through.
  // Scenario: a dashboard login refused because the account's deletion is scheduled. Expected: counted
  // as `blocked`, like every other refusal of an account that may not act.
  it('counts an account pending deletion as blocked on the dashboard plane', async () => {
    const { interceptor, tally } = build()
    const failure = refused(AUTH_ERROR_CODES.ACCOUNT_PENDING_DELETION)

    await expect(throwing(interceptor, handlerFor('login', 'dashboard'), failure)).rejects.toBe(
      failure
    )

    expect(tally.snapshot().logins.dashboard.blocked).toBe(1)
  })

  it.each([
    { name: 'an unverified address', failure: refused(AUTH_ERROR_CODES.EMAIL_NOT_VERIFIED) },
    { name: 'a plain error', failure: new Error('boom') },
    { name: 'a thrown string', failure: 'a thrown string' },
    { name: 'a body with no error', failure: oddlyShaped({}) },
    { name: 'an error with no code', failure: oddlyShaped({ error: {} }) },
    { name: 'a code that is not a string', failure: oddlyShaped({ error: { code: 7 } }) }
  ])('counts nothing for $name', async ({ failure }) => {
    const { interceptor, tally } = build()

    await expect(throwing(interceptor, handlerFor('login', 'dashboard'), failure)).rejects.toBe(
      failure
    )

    expect(Object.values(tally.snapshot().logins.dashboard).every((count) => count === 0)).toBe(
      true
    )
  })
})

describe('AuthObservabilityInterceptor — refresh and MFA', () => {
  // Scenario: a rotation, then each refusal, one at a time. Expected: rotated, invalid, expired and
  // reuse_detected, the last two only when the refusal was marked; an unmarked refusal is invalid and a
  // refusal with another code is not counted.
  it('counts a rotation and each kind of refused refresh', async () => {
    const { interceptor, tally } = build()
    const handler = handlerFor('refresh', 'dashboard')
    const invalid = () => refused(AUTH_ERROR_CODES.REFRESH_TOKEN_INVALID)
    const counts = () => tally.snapshot().refreshes.dashboard

    await returning(interceptor, handler, { accessToken: 'a' })
    expect(counts()).toEqual({ rotated: 1, reuse_detected: 0, expired: 0, invalid: 0 })
    await throwing(interceptor, handler, invalid()).catch(() => undefined)
    expect(counts()).toEqual({ rotated: 1, reuse_detected: 0, expired: 0, invalid: 1 })
    await throwing(interceptor, handler, observed('expired', invalid())).catch(() => undefined)
    expect(counts()).toEqual({ rotated: 1, reuse_detected: 0, expired: 1, invalid: 1 })
    await throwing(interceptor, handler, observed('reuse_detected', invalid())).catch(
      () => undefined
    )
    expect(counts()).toEqual({ rotated: 1, reuse_detected: 1, expired: 1, invalid: 1 })
    await throwing(interceptor, handler, refused(AUTH_ERROR_CODES.FORBIDDEN)).catch(() => undefined)
    expect(counts()).toEqual({ rotated: 1, reuse_detected: 1, expired: 1, invalid: 1 })
  })

  // Scenario: an MFA challenge that succeeds, a wrong code, a locked account, a token that does not verify and
  // another refusal, one at a time.
  it('counts MFA verifications by outcome', async () => {
    const { interceptor, tally } = build()
    const handler = handlerFor('mfa_verify', 'platform')
    const counts = () => tally.snapshot().mfa.platform

    await returning(interceptor, handler, { accessToken: 'a' })
    expect(counts()).toEqual({ success: 1, invalid: 0, locked: 0 })
    await throwing(interceptor, handler, refused(AUTH_ERROR_CODES.MFA_INVALID_CODE)).catch(
      () => undefined
    )
    expect(counts()).toEqual({ success: 1, invalid: 1, locked: 0 })
    await throwing(interceptor, handler, refused(AUTH_ERROR_CODES.ACCOUNT_LOCKED)).catch(
      () => undefined
    )
    expect(counts()).toEqual({ success: 1, invalid: 1, locked: 1 })
    await throwing(interceptor, handler, refused(AUTH_ERROR_CODES.MFA_TEMP_TOKEN_INVALID)).catch(
      () => undefined
    )
    expect(counts()).toEqual({ success: 1, invalid: 2, locked: 1 })
    await throwing(interceptor, handler, refused(AUTH_ERROR_CODES.FORBIDDEN)).catch(() => undefined)
    expect(counts()).toEqual({ success: 1, invalid: 2, locked: 1 })
  })

  // Scenario: a password-reset route. Expected: traced but counted nowhere.
  it('counts nothing for a password reset', async () => {
    const { interceptor, tally } = build()

    await returning(interceptor, handlerFor('password_reset', 'dashboard'), {})

    expect(JSON.stringify(tally.snapshot())).not.toMatch(/[1-9]/)
  })

  // Scenario: a handler with no decoration reaches the interceptor. Expected: it is passed through untouched.
  it('passes an undecorated handler through', async () => {
    const { interceptor, tally } = build()
    const next: CallHandler = { handle: () => of('plain') }

    await expect(
      lastValueFrom(
        interceptor.intercept(
          contextOf(() => undefined),
          next
        )
      )
    ).resolves.toBe('plain')

    expect(tally.snapshot().logins.dashboard.success).toBe(0)
  })
})

describe('AuthObservabilityInterceptor — the span and its collaborators', () => {
  /** A seam that records the span it was asked for and runs the operation. */
  function recordingTracing(): {
    tracing: AuthTracing
    spans: Array<[string, Record<string, string>]>
  } {
    const spans: Array<[string, Record<string, string>]> = []
    const tracing = new AuthTracing()
    jest.spyOn(tracing, 'span').mockImplementation((name, attributes, run) => {
      spans.push([name, { ...attributes }])
      return run()
    })
    return { tracing, spans }
  }

  // Scenario: one route of each operation. Expected: the span named for it, with the plane as its one
  // attribute.
  it.each([
    ['login', 'dashboard', 'auth.login'],
    ['refresh', 'platform', 'auth.refresh'],
    ['mfa_verify', 'dashboard', 'auth.mfa.verify'],
    ['password_reset', 'dashboard', 'auth.password_reset']
  ] as const)('runs %s on %s inside the span %s', async (operation, plane, name) => {
    const { tracing, spans } = recordingTracing()
    const interceptor = new AuthObservabilityInterceptor(
      new Reflector(),
      new AuthMetricsTally(),
      tracing
    )

    await returning(interceptor, handlerFor(operation, plane), {})

    expect(spans).toEqual([[name, { 'bymax.auth.plane': plane }]])
  })

  // Scenario: a handler whose stream completes without a value. Expected: the call resolves, with no result,
  // and is counted as the success it was.
  it('resolves a handler that completes without a value', async () => {
    const tally = new AuthMetricsTally()
    const interceptor = new AuthObservabilityInterceptor(new Reflector(), tally, new AuthTracing())
    const next: CallHandler = { handle: () => EMPTY }

    await expect(
      lastValueFrom(interceptor.intercept(contextOf(handlerFor('login', 'dashboard')), next), {
        defaultValue: 'none'
      })
    ).resolves.toBeUndefined()

    expect(tally.snapshot().logins.dashboard.success).toBe(1)
  })

  // Scenario: the interceptor is built without the tally, and without the seam. Expected: in each case the
  // handler is passed through untouched, and the collaborator that is present is not used.
  it('passes a handler through when either collaborator is missing', async () => {
    const { tracing, spans } = recordingTracing()
    const tally = new AuthMetricsTally()
    const withoutTally = new AuthObservabilityInterceptor(new Reflector(), undefined, tracing)
    const withoutTracing = new AuthObservabilityInterceptor(new Reflector(), tally, undefined)
    const handler = handlerFor('login', 'dashboard')

    await expect(returning(withoutTally, handler, 'a')).resolves.toBe('a')
    await expect(returning(withoutTracing, handler, 'b')).resolves.toBe('b')

    expect(spans).toEqual([])
    expect(tally.snapshot().logins.dashboard.success).toBe(0)
  })
})

describe('AuthObservabilityInterceptor — a route that serves both planes', () => {
  /** The interceptor, the tally and the shared route's handler, with the span recorded. */
  function shared(): {
    interceptor: AuthObservabilityInterceptor
    tally: AuthMetricsTally
    handler: () => void
    spans: Array<Record<string, string>>
  } {
    const spans: Array<Record<string, string>> = []
    const tracing = new AuthTracing()
    jest.spyOn(tracing, 'span').mockImplementation((_name, attributes, run) => {
      spans.push({ ...attributes })
      return run()
    })
    const tally = new AuthMetricsTally()
    return {
      interceptor: new AuthObservabilityInterceptor(new Reflector(), tally, tracing),
      tally,
      handler: handlerFor('mfa_verify', 'token'),
      spans
    }
  }

  // Scenario: a challenge that ends with a dashboard session and one with a platform session. Expected: each is
  // counted on its own plane, read from the result.
  it('counts a success on the plane of the session the result carries', async () => {
    const { interceptor, tally, handler } = shared()

    await returning(interceptor, handler, { user: { id: 'u' }, accessToken: 'a' })
    expect(tally.snapshot().mfa.dashboard.success).toBe(1)
    expect(tally.snapshot().mfa.platform.success).toBe(0)
    await returning(interceptor, handler, { admin: { id: 'a' }, accessToken: 'a' })

    expect(tally.snapshot().mfa.dashboard.success).toBe(1)
    expect(tally.snapshot().mfa.platform.success).toBe(1)
  })

  // Scenario: a wrong code and a locked account, marked with each plane. Expected: counted on the marked plane.
  it.each(['dashboard', 'platform'] as const)(
    'counts an invalid code and a lockout on the plane the service marked: %s',
    async (plane) => {
      const { interceptor, tally, handler } = shared()
      const other = plane === 'dashboard' ? 'platform' : 'dashboard'

      await throwing(
        interceptor,
        handler,
        onPlane(plane, refused(AUTH_ERROR_CODES.MFA_INVALID_CODE))
      ).catch(() => undefined)
      await throwing(
        interceptor,
        handler,
        onPlane(plane, refused(AUTH_ERROR_CODES.ACCOUNT_LOCKED))
      ).catch(() => undefined)

      expect(tally.snapshot().mfa[plane]).toEqual({ success: 0, invalid: 1, locked: 1 })
      expect(tally.snapshot().mfa[other]).toEqual({ success: 0, invalid: 0, locked: 0 })
    }
  )

  // Scenario: a failure before any plane is known (a token that does not verify), and an unmarked wrong code.
  // Expected: counted on the dashboard, the route's default.
  it('counts a failure with no plane on the dashboard', async () => {
    const { interceptor, tally, handler } = shared()

    await throwing(interceptor, handler, refused(AUTH_ERROR_CODES.MFA_TEMP_TOKEN_INVALID)).catch(
      () => undefined
    )
    await throwing(interceptor, handler, refused(AUTH_ERROR_CODES.MFA_INVALID_CODE)).catch(
      () => undefined
    )

    expect(tally.snapshot().mfa.dashboard).toEqual({ success: 0, invalid: 2, locked: 0 })
    expect(tally.snapshot().mfa.platform).toEqual({ success: 0, invalid: 0, locked: 0 })
  })

  // Scenario: the route's span, and a route of one plane. Expected: the shared route names no plane (it is
  // not known when the span starts), and the one-plane route names its own.
  it('names no plane on the span of a route that learns it from the token', async () => {
    const { interceptor, handler, spans } = shared()
    const platformOnly = handlerFor('mfa_verify', 'platform')

    await returning(interceptor, handler, { admin: {} })
    await returning(interceptor, platformOnly, { admin: {} })

    expect(spans).toEqual([{}, { 'bymax.auth.plane': 'platform' }])
  })

  // Scenario: a marked plane on a route of one plane. Expected: the route's own plane wins.
  it('keeps the plane of a route that names one', async () => {
    const { interceptor, tally } = shared()

    await throwing(
      interceptor,
      handlerFor('mfa_verify', 'platform'),
      onPlane('dashboard', refused(AUTH_ERROR_CODES.MFA_INVALID_CODE))
    ).catch(() => undefined)

    expect(tally.snapshot().mfa.platform.invalid).toBe(1)
    expect(tally.snapshot().mfa.dashboard.invalid).toBe(0)
  })
})
