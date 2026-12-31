/**
 * @fileoverview LoginFailureReporter — the settled verdict of a password login.
 *
 * Covers `record` and `admit` against a counter that is over the limit, and the single
 * announcement of a lockout. Everything else the reporter does is exercised through
 * `AuthService.login`.
 *
 * @layer Test
 */

import { AUTH_ERROR_CODES } from '../errors/auth-error-codes'
import { AuthException } from '../errors/auth-exception'
import { LoginFailureReporter } from './login-failure'
import { hooksRefOf } from '../__tests__/hooks-ref-of'

const WHO = { email: 'a@example.com', tenantId: 't1' }
const CONTEXT = { ip: '1.2.3.4', userAgent: 'jest', sanitizedHeaders: {} }

function build(
  settled: { crossed: boolean; locked: boolean },
  admitted = { locked: false },
  seconds = 420,
  events: { settle: jest.Mock } | null = null
) {
  const bruteForce = {
    settleFailure: jest.fn().mockResolvedValue(settled),
    settleSuccess: jest.fn().mockResolvedValue(admitted),
    getRemainingLockoutSeconds: jest.fn().mockResolvedValue(seconds)
  }
  const hooks = { onLoginFailed: jest.fn(), onLockout: jest.fn() }
  const logger = { warn: jest.fn(), log: jest.fn(), error: jest.fn() }
  const reporter = new LoginFailureReporter(
    bruteForce as never,
    hooksRefOf(hooks),
    { bruteForce: { maxAttempts: 5, windowSeconds: 900 } },
    logger as never,
    events as never
  )
  return { reporter, bruteForce, hooks, logger }
}

/** The error code of a refused promise. */
async function refusal(promise: Promise<unknown>): Promise<{ code: string; retry: unknown }> {
  const err = await promise.then(
    () => null,
    (e: unknown) => e
  )
  const body = (err as AuthException).getResponse() as {
    error: { code: string; details?: { retryAfterSeconds?: unknown } }
  }
  return { code: body.error.code, retry: body.error.details?.retryAfterSeconds }
}

/** The one `onLoginFailed` a locked answer makes: `locked_out`, and no user id. */
function expectLockedOut(hooks: { onLoginFailed: jest.Mock }): void {
  expect(hooks.onLoginFailed).toHaveBeenCalledTimes(1)
  const details = hooks.onLoginFailed.mock.calls[0]?.[0] as Record<string, unknown>
  expect(details).toMatchObject({ reason: 'locked_out', email: WHO.email })
  expect(details).not.toHaveProperty('userId')
}

describe('LoginFailureReporter', () => {
  /**
   * Scenario: a wrong password finds the counter over the limit. Expected: `account_locked` with
   * the seconds left, one `onLoginFailed` with `locked_out` that names no account, and no lockout
   * announcement.
   */
  it('answers a failure over the limit as locked, announcing no lockout', async () => {
    const { reporter, hooks } = build({ crossed: false, locked: true })

    const { code, retry } = await refusal(reporter.record('bf', WHO, CONTEXT))

    expect(code).toBe(AUTH_ERROR_CODES.ACCOUNT_LOCKED)
    expect(retry).toBe(420)
    expectLockedOut(hooks)
    expect(hooks.onLockout).not.toHaveBeenCalled()
  })

  /**
   * Scenario: the failure that reaches the limit. Expected: it is an ordinary refusal for the
   * caller, and `onLockout` runs once.
   */
  it('announces the lockout once, on the crossing failure', async () => {
    const { reporter, hooks } = build({ crossed: true, locked: false })

    await reporter.record('bf', WHO, CONTEXT)
    await Promise.resolve()

    expect(hooks.onLockout).toHaveBeenCalledTimes(1)
  })

  /**
   * Scenario: a right password finds the counter at the limit. Expected: `account_locked`, and
   * the counter is asked for, not reset.
   */
  it('refuses a right password found at the limit', async () => {
    const { reporter, bruteForce, hooks } = build(
      { crossed: false, locked: false },
      { locked: true }
    )

    const { code, retry } = await refusal(reporter.admit('bf', WHO, CONTEXT))

    expect(code).toBe(AUTH_ERROR_CODES.ACCOUNT_LOCKED)
    expect(retry).toBe(420)
    expectLockedOut(hooks)
    expect(bruteForce.settleSuccess).toHaveBeenCalledWith('bf', { reset: false })
  })

  /** Scenario: a right password under the limit. Expected: nothing thrown. */
  it('lets a right password under the limit through', async () => {
    const { reporter } = build({ crossed: false, locked: false })

    await expect(reporter.admit('bf', WHO, CONTEXT)).resolves.toBeUndefined()
  })

  /**
   * Scenario: a wrong password under the limit while the store refuses the `login_failed` append
   * (`events.mode: 'required'` raises it). Expected: `record` raises, and the refusal line was
   * already written, because it goes out before the appends.
   */
  it('writes the refusal line before a refused append raises', async () => {
    const events = { settle: jest.fn().mockRejectedValue(new Error('store down')) }
    const { reporter, logger } = build({ crossed: false, locked: false }, undefined, 420, events)

    await expect(reporter.record('bf', WHO, CONTEXT, { logRefusal: true })).rejects.toThrow()

    expect(logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ event: 'AUTH_LOGIN_INVALID_CREDENTIALS', plane: 'dashboard' })
    )
  })

  /** Scenario: the same wrong password over the limit. Expected: locked, and no refusal line. */
  it('writes no refusal line for an attempt over the limit', async () => {
    const { reporter, logger } = build({ crossed: false, locked: true })

    await refusal(reporter.record('bf', WHO, CONTEXT, { logRefusal: true }))

    expect(logger.warn).not.toHaveBeenCalledWith(
      expect.objectContaining({ event: 'AUTH_LOGIN_INVALID_CREDENTIALS' })
    )
  })

  /** Scenario: no `logRefusal` (the unknown-address path). Expected: no refusal line is written. */
  it('writes no refusal line unless asked to', async () => {
    const { reporter, logger } = build({ crossed: false, locked: false })

    await reporter.record('bf', WHO, CONTEXT)

    expect(logger.warn).not.toHaveBeenCalled()
  })

  /**
   * Scenario: the counter is gone by the time its lifetime is read, so the TTL is 0. Expected:
   * the hook still runs, since the lock happened, and carries 0.
   */
  it('fires onLockout with 0 seconds when the lock has already ended', async () => {
    const { reporter, hooks } = build({ crossed: true, locked: false }, undefined, 0)

    await reporter.record('bf', WHO, CONTEXT)
    await new Promise((resolve) => setImmediate(resolve))

    expect(hooks.onLockout).toHaveBeenCalledWith(
      expect.objectContaining({ retryAfterSeconds: 0 }),
      CONTEXT
    )
  })
})
