/**
 * @fileoverview With `events.mode: 'required'` every authentication site waits for the store and a
 * failed append fails the action with 503, while the hooks, the revocations and the shape of the
 * path stay what they are in best-effort.
 *
 * @layer Test
 */

import { Logger } from '@nestjs/common'

import { resolveEvents } from '../config/events-options'
import type { ResolvedOptions } from '../config/resolved-options'
import type { AuthEventRecord } from '../interfaces/auth-event-repository.interface'
import type { HookContext } from '../interfaces/auth-hooks.interface'
import { AccountCreator } from '../utils/account-creator'
import { logoutNotice } from '../utils/announce-logout'
import { endReusedFamily } from '../utils/end-reused-family'
import { LoginFailureReporter } from '../utils/login-failure'
import { UNKNOWN_ADDRESS } from '../utils/mask-address'
import { AuthEventsRecorder } from './auth-events.recorder'
import { PlatformAuthService } from './platform-auth.service'
import { hooksRefOf } from '../__tests__/hooks-ref-of'

const CONTEXT = {
  ip: '203.0.113.7',
  userAgent: 'ua',
  sanitizedHeaders: {},
  plane: 'dashboard'
} as HookContext

const recorderOver = (append: jest.Mock, timeoutMs?: number): AuthEventsRecorder => {
  const options = {
    events: resolveEvents({
      enabled: true,
      mode: 'required',
      ...(timeoutMs === undefined ? {} : { timeoutMs })
    })
  } as ResolvedOptions
  const port = {
    append,
    list: jest.fn(),
    countByReason: jest.fn(),
    countByIp: jest.fn(),
    purge: jest.fn()
  }
  return new AuthEventsRecorder(port as never, options)
}
const failing = (): jest.Mock => jest.fn().mockRejectedValue(new Error('store down'))
const hanging = (): jest.Mock => jest.fn(() => new Promise<void>(() => undefined))
const ok = (): jest.Mock => jest.fn().mockResolvedValue(undefined)
const typesOf = (append: jest.Mock): string[] =>
  append.mock.calls.map((call) => (call[0] as AuthEventRecord).type)
const status = async (run: Promise<unknown>): Promise<number> =>
  run.then(
    () => 0,
    (e: unknown) => (e as { getStatus(): number }).getStatus()
  )

/**
 * Drives `run` on fake timers and checks the rule "one wait of `timeoutMs`, not two in a row":
 * nothing has settled one millisecond before the deadline, the answer is 503 at the deadline, and
 * no timer is left pending. Two waits in sequence would still be pending at `timeoutMs`.
 */
const answersAtTheDeadline = async (run: Promise<unknown>, timeoutMs: number): Promise<void> => {
  let answer: number | undefined
  void status(run).then((code) => {
    answer = code
  })
  await jest.advanceTimersByTimeAsync(timeoutMs - 1)
  expect(answer).toBeUndefined()
  await jest.advanceTimersByTimeAsync(1)
  expect(answer).toBe(503)
  expect(jest.getTimerCount()).toBe(0)
}

describe('events.mode required', () => {
  beforeEach(() => {
    for (const level of ['log', 'warn', 'error'] as const)
      jest.spyOn(Logger.prototype, level).mockImplementation(() => undefined)
  })
  afterEach(() => {
    jest.useRealTimers()
    jest.restoreAllMocks()
  })

  // Scenario: a refused login whose append fails. Expected: onLoginFailed fires first, then 503.
  it('fires onLoginFailed before the 503', async () => {
    const hooks = { onLoginFailed: jest.fn(), onLockout: jest.fn() }
    const bruteForce = {
      settleFailure: jest.fn().mockResolvedValue({ crossed: false, locked: false }),
      settleSuccess: jest.fn().mockResolvedValue({ locked: false }),
      isLockedOut: jest.fn().mockResolvedValue(false)
    }
    const reporter = new LoginFailureReporter(
      bruteForce as never,
      hooksRefOf(hooks),
      { bruteForce: { windowSeconds: 900 } } as never,
      new Logger('t'),
      recorderOver(failing())
    )
    const code = await status(reporter.record('bf', { email: 'a@b.co', tenantId: 't1' }, CONTEXT))
    expect([code, hooks.onLoginFailed.mock.calls.length]).toEqual([503, 1])
  })

  // Scenario: the attempt that crosses the threshold, with the store refusing every append.
  // Expected: 503 once, and the counter, onLoginFailed, onLockout and both appends all happened.
  describe('the crossing attempt', () => {
    function crossing(append: jest.Mock, timeoutMs?: number) {
      const hooks = { onLoginFailed: jest.fn(), onLockout: jest.fn() }
      const bruteForce = {
        settleFailure: jest.fn().mockResolvedValue({ crossed: true, locked: false }),
        settleSuccess: jest.fn().mockResolvedValue({ locked: false }),
        isLockedOut: jest.fn().mockResolvedValue(true),
        getRemainingLockoutSeconds: jest.fn().mockResolvedValue(60)
      }
      const reporter = new LoginFailureReporter(
        bruteForce as never,
        hooksRefOf(hooks),
        { bruteForce: { windowSeconds: 900 } } as never,
        new Logger('t'),
        recorderOver(append, timeoutMs)
      )
      const record = (): Promise<void> =>
        reporter.record('bf', { email: 'a@b.co', tenantId: 't1' }, CONTEXT)
      return { hooks, bruteForce, record }
    }

    it('announces the lockout and tries both appends when the store refuses', async () => {
      const append = failing()
      const { hooks, bruteForce, record } = crossing(append)
      expect(await status(record())).toBe(503)
      expect(bruteForce.settleFailure).toHaveBeenCalledTimes(1)
      expect([hooks.onLoginFailed.mock.calls.length, hooks.onLockout.mock.calls.length]).toEqual([
        1, 1
      ])
      expect(typesOf(append)).toEqual(['login_failed', 'lockout'])
    })

    it('answers in about one timeoutMs when the store never answers', async () => {
      jest.useFakeTimers()
      const append = hanging()
      const { hooks, record } = crossing(append, 150)
      await answersAtTheDeadline(record(), 150)
      expect(hooks.onLockout).toHaveBeenCalledTimes(1)
      expect(typesOf(append)).toEqual(['login_failed', 'lockout'])
    })
  })

  // Scenario: an unknown and a known administrator, healthy store. Expected: the same awaited
  // shape and the same append count; with a failing store both answer 503 and issue no token.
  describe('platform login', () => {
    const ADMIN = {
      id: 'admin-1',
      email: 'admin@example.com',
      name: 'Admin',
      passwordHash: 'scrypt:s:h',
      role: 'super_admin',
      status: 'active',
      mfaEnabled: false,
      mfaSecret: null,
      mfaRecoveryCodes: [],
      lastLoginAt: null,
      updatedAt: new Date(0),
      createdAt: new Date(0)
    }
    function build(
      known: boolean,
      matched: boolean,
      append: jest.Mock,
      timeoutMs?: number,
      crossed = false
    ) {
      const issue = jest.fn().mockResolvedValue({ accessToken: 'a' })
      const service = new PlatformAuthService(
        {
          findByEmail: jest.fn().mockResolvedValue(known ? ADMIN : null),
          findById: jest.fn().mockResolvedValue(ADMIN),
          updateLastLogin: jest.fn().mockResolvedValue(undefined)
        } as never,
        {
          compare: jest.fn().mockResolvedValue(matched),
          compareDummy: jest.fn().mockResolvedValue(undefined)
        } as never,
        { readEpoch: jest.fn().mockResolvedValue(0), issuePlatformTokens: issue } as never,
        {
          isLockedOut: jest.fn().mockResolvedValueOnce(false).mockResolvedValue(crossed),
          settleFailure: jest.fn().mockResolvedValue({ crossed: crossed, locked: false }),
          settleSuccess: jest.fn().mockResolvedValue({ locked: false }),
          resetFailures: jest.fn().mockResolvedValue(undefined),
          getRemainingLockoutSeconds: jest.fn().mockResolvedValue(30)
        } as never,
        {} as never,
        { hmacKey: 'k'.repeat(64), previousHmacKeys: [], blockedStatuses: [] } as never,
        hooksRefOf(null),
        recorderOver(append, timeoutMs)
      )
      return { service, issue }
    }
    const login = (s: PlatformAuthService) =>
      s.login({ email: ADMIN.email, password: 'pw-under-test' }, 'ip', 'ua')

    it('answers 503 for an unknown and a known address alike', async () => {
      const [a, b] = [failing(), failing()]
      const codes = [
        await status(login(build(false, false, a).service)),
        await status(login(build(true, false, b).service))
      ]
      expect(codes).toEqual([503, 503])
      expect([a.mock.calls.length, b.mock.calls.length]).toEqual([1, 1])
    })

    // Scenario: the wrong password that crosses the threshold, store refusing or hanging.
    // Expected: 503, and the failure record and the lockout event were both attempted.
    it('tries the failure record and the lockout event when the store refuses', async () => {
      const append = failing()
      expect(await status(login(build(true, false, append, undefined, true).service))).toBe(503)
      expect(typesOf(append)).toEqual(['login_failed', 'lockout'])
    })

    it('answers in about one timeoutMs when the store never answers', async () => {
      jest.useFakeTimers()
      const append = hanging()
      await answersAtTheDeadline(login(build(true, false, append, 150, true).service), 150)
      expect(typesOf(append)).toEqual(['login_failed', 'lockout'])
    })

    it('issues no session when the login record fails, and stores one when it works', async () => {
      const bad = build(true, true, failing())
      expect(await status(login(bad.service))).toBe(503)
      expect(bad.issue).not.toHaveBeenCalled()
      const append = ok()
      const good = build(true, true, append)
      await expect(login(good.service)).resolves.toMatchObject({ accessToken: 'a' })
      expect((append.mock.calls[0]![0] as AuthEventRecord).type).toBe('login')
    })
  })

  // Scenario: a replayed refresh token whose append fails. Expected: the family is revoked and the
  // hook fired before the 503.
  it('revokes the reused family and fires the hook before the 503', async () => {
    const redis = {
      revokeFamily: jest.fn(async () => ({
        removed: 1,
        sessionHashes: ['h'],
        ownerId: 'u1',
        tenantId: 't1'
      })),
      setRevocation: jest.fn(async () => undefined)
    }
    const hooks = { onRefreshTokenReuseDetected: jest.fn() }
    const refusal = await endReusedFamily(
      redis,
      hooks,
      new Logger('t'),
      { accessExpiresIn: '15m' },
      { kind: 'dashboard', outcome: { familyId: 'fam-1' }, ip: 'ip', userAgent: 'ua' },
      recorderOver(failing())
    )
    expect((refusal as { getStatus(): number }).getStatus()).toBe(503)
    expect(redis.revokeFamily).toHaveBeenCalledWith('fam-1')
    expect(hooks.onRefreshTokenReuseDetected).toHaveBeenCalledTimes(1)
  })

  // Scenario: a logout whose append fails. Expected: the hooks fire, then 503; a healthy store gets
  // ip and userAgent as empty strings, which the vocabulary allows.
  it('fires the logout hooks before the 503 and stores the unknown address and an empty userAgent', async () => {
    const hooks = { afterLogout: jest.fn(), onSessionsRevoked: jest.fn() }
    const ended = { userId: 'u1', tenantId: 't1', sessionHash: 'h', familyId: 'fam-1' }
    const code = await status(
      logoutNotice(
        hooks as never,
        new Logger('t'),
        ended,
        'dashboard',
        recorderOver(failing())
      ).completed()
    )
    expect([code, hooks.afterLogout.mock.calls.length]).toEqual([503, 1])
    const append = ok()
    await logoutNotice(null, new Logger('t'), ended, 'dashboard', recorderOver(append)).completed()
    const rows = append.mock.calls.map((call) => call[0] as { type: string })
    expect(rows.find((row) => row.type === 'logout')).toMatchObject({
      type: 'logout',
      ip: UNKNOWN_ADDRESS,
      userAgent: ''
    })
    expect(rows.map((row) => row.type)).toEqual(['sessions_revoked', 'logout'])
  })

  // Scenario: a registration whose append fails. Expected: afterRegister fired, then 503.
  it('fires afterRegister before the 503', async () => {
    const afterRegister = jest.fn()
    const creator = new AccountCreator(
      {
        logger: new Logger('t'),
        hooks: hooksRefOf({ afterRegister }),
        events: recorderOver(failing())
      } as never,
      jest.fn()
    )
    const user = { id: 'u1', email: 'a@b.co', tenantId: 't1' } as never
    const refusal = await creator.announce(user, 't1', CONTEXT)
    expect((refusal as { getStatus(): number }).getStatus()).toBe(503)
    expect(afterRegister).toHaveBeenCalledTimes(1)
  })
})

describe('logoutNotice rows with events.mode required', () => {
  beforeEach(() => {
    for (const level of ['log', 'warn', 'error'] as const)
      jest.spyOn(Logger.prototype, level).mockImplementation(() => undefined)
  })
  afterEach(() => jest.restoreAllMocks())

  const ended = { userId: 'u1', tenantId: 't1', sessionHash: 'h', familyId: 'fam-1' }

  // Scenario: a logout with no hook. Expected: a sessions_revoked row naming the family, then the logout row.
  it('stores the sessions_revoked row of a logout when no hook is installed', async () => {
    const append = ok()

    await logoutNotice(null, new Logger('t'), ended, 'dashboard', recorderOver(append)).completed()

    expect(typesOf(append)).toEqual(['sessions_revoked', 'logout'])
    expect(append.mock.calls[0]![0]).toMatchObject({
      reason: 'logout',
      sessionFamily: 'fam-1',
      userId: 'u1',
      tenantId: 't1'
    })
  })

  // Scenario: the sign-in also ended another session. Expected: a second sessions_revoked row, before the logout row.
  it('stores a second sessions_revoked row when the sign-in ends another session', async () => {
    const append = ok()
    const notice = logoutNotice(null, new Logger('t'), ended, 'dashboard', recorderOver(append))

    notice.signInEnded(['h', 'other'])
    await notice.completed()

    expect(typesOf(append)).toEqual(['sessions_revoked', 'sessions_revoked', 'logout'])
  })

  // Scenario: only the sessions_revoked row is refused. Expected: the logout row was still attempted and
  // completed() answers 503.
  it('raises the refusal of the revocation row after the logout row was attempted', async () => {
    const append: jest.Mock = jest.fn((row: { type: string }) =>
      row.type === 'sessions_revoked' ? Promise.reject(new Error('store down')) : Promise.resolve()
    )

    expect(
      await status(
        logoutNotice(null, new Logger('t'), ended, 'dashboard', recorderOver(append)).completed()
      )
    ).toBe(503)
    expect(typesOf(append)).toEqual(['sessions_revoked', 'logout'])
  })

  // Scenario: the platform plane. Expected: no tenant on the row.
  it('stores the platform row with no tenant', async () => {
    const append = ok()

    await logoutNotice(
      null,
      new Logger('t'),
      { userId: 'a1', tenantId: undefined, sessionHash: 'h' },
      'platform',
      recorderOver(append)
    ).completed()

    expect(append.mock.calls[0]![0]).toMatchObject({ plane: 'platform', tenantId: '' })
  })
})
