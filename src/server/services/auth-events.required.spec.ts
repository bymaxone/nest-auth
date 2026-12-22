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

const CONTEXT = {
  ip: '203.0.113.7',
  userAgent: 'ua',
  sanitizedHeaders: {},
  plane: 'dashboard'
} as HookContext

const recorderOver = (append: jest.Mock): AuthEventsRecorder => {
  const options = { events: resolveEvents({ enabled: true, mode: 'required' }) } as ResolvedOptions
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
const ok = (): jest.Mock => jest.fn().mockResolvedValue(undefined)
const status = async (run: Promise<unknown>): Promise<number> =>
  run.then(
    () => 0,
    (e: unknown) => (e as { getStatus(): number }).getStatus()
  )

describe('events.mode required', () => {
  beforeEach(() => {
    for (const level of ['log', 'warn', 'error'] as const)
      jest.spyOn(Logger.prototype, level).mockImplementation(() => undefined)
  })
  afterEach(() => jest.restoreAllMocks())

  // Scenario: a refused login whose append fails. Expected: onLoginFailed fires first, then 503.
  it('fires onLoginFailed before the 503', async () => {
    const hooks = { onLoginFailed: jest.fn(), onLockout: jest.fn() }
    const bruteForce = {
      recordFailure: jest.fn().mockResolvedValue(undefined),
      isLockedOut: jest.fn().mockResolvedValue(false)
    }
    const reporter = new LoginFailureReporter(
      bruteForce as never,
      hooks as never,
      { bruteForce: { windowSeconds: 900 } } as never,
      new Logger('t'),
      recorderOver(failing())
    )
    const code = await status(reporter.record('bf', { email: 'a@b.co', tenantId: 't1' }, CONTEXT))
    expect([code, hooks.onLoginFailed.mock.calls.length]).toEqual([503, 1])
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
    function build(known: boolean, matched: boolean, append: jest.Mock) {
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
          isLockedOut: jest.fn().mockResolvedValue(false),
          recordFailure: jest.fn().mockResolvedValue(undefined),
          resetFailures: jest.fn().mockResolvedValue(undefined),
          getRemainingLockoutSeconds: jest.fn().mockResolvedValue(30)
        } as never,
        {} as never,
        { hmacKey: 'k'.repeat(64), previousHmacKeys: [], blockedStatuses: [] } as never,
        null,
        recorderOver(append)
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
    const code = await status(
      endReusedFamily(
        redis,
        hooks,
        new Logger('t'),
        { accessExpiresIn: '15m' },
        { kind: 'dashboard', outcome: { familyId: 'fam-1' }, ip: 'ip', userAgent: 'ua' },
        recorderOver(failing())
      )
    )
    expect(code).toBe(503)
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
    expect(append.mock.calls[0]![0]).toMatchObject({
      type: 'logout',
      ip: UNKNOWN_ADDRESS,
      userAgent: ''
    })
  })

  // Scenario: a registration whose append fails. Expected: afterRegister fired, then 503.
  it('fires afterRegister before the 503', async () => {
    const afterRegister = jest.fn()
    const creator = new AccountCreator(
      {
        logger: new Logger('t'),
        hooks: { afterRegister },
        events: recorderOver(failing())
      } as never,
      jest.fn()
    )
    const user = { id: 'u1', email: 'a@b.co', tenantId: 't1' } as never
    expect(await status(creator.announce(user, 't1', CONTEXT))).toBe(503)
    expect(afterRegister).toHaveBeenCalledTimes(1)
  })
})
