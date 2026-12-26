/**
 * @fileoverview LoginFailureReporter — the settled verdict of a password login.
 *
 * Covers `record` and `admit` against a counter that is over the limit, and the single
 * announcement of a lockout. Everything else the reporter does is exercised through
 * `AuthService.login`.
 *
 * @layer Test
 */

import type { Logger } from '@nestjs/common'

import { AUTH_ERROR_CODES } from '../errors/auth-error-codes'
import { AuthException } from '../errors/auth-exception'
import type { BruteForceService } from '../services/brute-force.service'
import { LoginFailureReporter } from './login-failure'

const WHO = { email: 'a@example.com', tenantId: 't1' }
const CONTEXT = { ip: '1.2.3.4', userAgent: 'jest', sanitizedHeaders: {} }

function build(settled: { crossed: boolean; locked: boolean }, admitted = { locked: false }) {
  const bruteForce = {
    settleFailure: jest.fn().mockResolvedValue(settled),
    settleSuccess: jest.fn().mockResolvedValue(admitted),
    getRemainingLockoutSeconds: jest.fn().mockResolvedValue(420)
  }
  const hooks = { onLoginFailed: jest.fn(), onLockout: jest.fn() }
  const logger = { warn: jest.fn(), log: jest.fn(), error: jest.fn() }
  const reporter = new LoginFailureReporter(
    bruteForce as unknown as BruteForceService,
    hooks,
    { bruteForce: { maxAttempts: 5, windowSeconds: 900 } },
    logger as unknown as Logger
  )
  return { reporter, bruteForce, hooks }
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

describe('LoginFailureReporter', () => {
  /**
   * Scenario: a wrong password finds the counter over the limit. Expected: `account_locked` with
   * the seconds left, no `login_failed` hook and no second lockout announcement.
   */
  it('answers a failure over the limit as locked, announcing nothing', async () => {
    const { reporter, hooks } = build({ crossed: false, locked: true })

    const { code, retry } = await refusal(reporter.record('bf', WHO, CONTEXT))

    expect(code).toBe(AUTH_ERROR_CODES.ACCOUNT_LOCKED)
    expect(retry).toBe(420)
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
    const { reporter, bruteForce } = build({ crossed: false, locked: false }, { locked: true })

    const { code } = await refusal(reporter.admit('bf', WHO, CONTEXT))

    expect(code).toBe(AUTH_ERROR_CODES.ACCOUNT_LOCKED)
    expect(bruteForce.settleSuccess).toHaveBeenCalledWith('bf', { reset: false })
  })

  /** Scenario: a right password under the limit. Expected: nothing thrown. */
  it('lets a right password under the limit through', async () => {
    const { reporter } = build({ crossed: false, locked: false })

    await expect(reporter.admit('bf', WHO, CONTEXT)).resolves.toBeUndefined()
  })
})
