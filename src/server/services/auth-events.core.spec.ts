/**
 * @fileoverview The authentication core records into the event store: what each site stores, that
 * an unknown and a known identifier take one path, that a lockout is recorded once, and that a
 * store that fails never changes an answer.
 *
 * @layer Test
 */

import { Logger } from '@nestjs/common'

import { resolveEvents } from '../config/events-options'
import type { ResolvedOptions } from '../config/resolved-options'
import type { AuthEventRecord } from '../interfaces/auth-event-repository.interface'
import type { HookContext } from '../interfaces/auth-hooks.interface'
import type { AuthRedisService } from '../redis/auth-redis.service'
import { AccountCreator } from '../utils/account-creator'
import { recordLogin } from '../utils/announce-login'
import { logoutNotice } from '../utils/announce-logout'
import { endReusedFamily } from '../utils/end-reused-family'
import { LoginFailureReporter } from '../utils/login-failure'
import { AuthEventsRecorder } from './auth-events.recorder'
import { PlatformAuthService } from './platform-auth.service'
import { hooksRefOf } from '../__tests__/hooks-ref-of'

const CONTEXT: HookContext = {
  ip: '203.0.113.7',
  userAgent: 'Mozilla/5.0',
  sanitizedHeaders: {},
  plane: 'dashboard'
} as HookContext

/** Every field a record may carry; a secret has no field to land in. */
const RECORD_KEYS = [
  'at',
  'email',
  'id',
  'ip',
  'plane',
  'reason',
  'sessionFamily',
  'tenantId',
  'type',
  'userAgent',
  'userId',
  'via'
]

/** A recorder over a store whose append is `append`. */
function recorderOver(
  append: jest.Mock,
  mode: 'best-effort' | 'required' = 'best-effort'
): AuthEventsRecorder {
  const options = { events: resolveEvents({ enabled: true, mode }) } as ResolvedOptions
  const port = {
    append,
    list: jest.fn(),
    countByReason: jest.fn(),
    countByIp: jest.fn(),
    purge: jest.fn()
  }
  return new AuthEventsRecorder(port as never, options)
}

const settle = async (): Promise<void> => {
  for (let i = 0; i < 4; i++) await new Promise((resolve) => setImmediate(resolve))
}

const appended = (append: jest.Mock): AuthEventRecord[] =>
  append.mock.calls.map((call) => call[0] as AuthEventRecord)

const failing = (): jest.Mock => jest.fn().mockRejectedValue(new Error('store down'))

describe('authentication core events', () => {
  beforeEach(() => {
    for (const level of ['log', 'warn', 'error'] as const)
      jest.spyOn(Logger.prototype, level).mockImplementation(() => undefined)
  })
  afterEach(() => jest.restoreAllMocks())

  describe('dashboard login failures', () => {
    function reporter(append: jest.Mock, locked: boolean, hooks: object | null = null) {
      const bruteForce = {
        settleFailure: jest.fn().mockResolvedValue({ crossed: locked, locked: false }),
        settleSuccess: jest.fn().mockResolvedValue({ locked: false }),
        isLockedOut: jest.fn().mockResolvedValue(locked),
        getRemainingLockoutSeconds: jest.fn().mockResolvedValue(60)
      }
      const options = { bruteForce: { windowSeconds: 900 } }
      return new LoginFailureReporter(
        bruteForce as never,
        hooksRefOf(hooks),
        options as never,
        new Logger('t'),
        recorderOver(append)
      )
    }

    // Scenario: an unknown address and a known one. Expected: each appends one login_failed
    // with the same reason and the same keys, so the store tells them apart by nothing but userId.
    it('records an unknown and a known identifier on one path', async () => {
      const unknown = jest.fn().mockResolvedValue(undefined)
      const known = jest.fn().mockResolvedValue(undefined)
      await reporter(unknown, false).record('bf', { email: 'a@b.co', tenantId: 't1' }, CONTEXT)
      await reporter(known, false).record(
        'bf',
        { email: 'a@b.co', tenantId: 't1', userId: 'u1' },
        CONTEXT
      )
      await settle()
      expect(appended(unknown)).toHaveLength(1)
      expect(appended(known)).toHaveLength(1)
      const [a, b] = [appended(unknown)[0]!, appended(known)[0]!]
      expect(Object.keys(a).sort()).toEqual(RECORD_KEYS)
      expect(Object.keys(b).sort()).toEqual(RECORD_KEYS)
      expect({ ...a, id: '', at: '', userId: null }).toEqual({ ...b, id: '', at: '', userId: null })
      expect([a.userId, b.userId]).toEqual([null, 'u1'])
      expect(a.reason).toBe('invalid_credentials')
    })

    // Scenario: the attempt that crosses the threshold, then a refusal of the locked account.
    // Expected: exactly one lockout record on the crossing, none on the next attempt.
    it('records the lockout once, on the attempt that crosses', async () => {
      const append = jest.fn().mockResolvedValue(undefined)
      const r = reporter(append, true)
      await r.record('bf', { email: 'a@b.co', tenantId: 't1', userId: 'u1' }, CONTEXT)
      await settle()
      expect(appended(append).map((e) => e.type)).toEqual(['login_failed', 'lockout'])
      await r.emit({ email: 'a@b.co', tenantId: 't1', userId: 'u1', reason: 'locked_out' }, CONTEXT)
      await settle()
      expect(appended(append).map((e) => e.type)).toEqual([
        'login_failed',
        'lockout',
        'login_failed'
      ])
    })

    // Scenario: the remaining time cannot be read after the failure that reached the threshold, with
    // a lockout hook registered. Expected: the event is written, the hook fires with the configured
    // window as an upper bound, the call returns.
    it('records the lockout and names the configured window when the time is unreadable', async () => {
      const append = jest.fn().mockResolvedValue(undefined)
      const hooks = { onLockout: jest.fn() }
      const r = reporter(append, true, hooks)
      const bruteForce = Reflect.get(r, 'bruteForce') as { getRemainingLockoutSeconds: jest.Mock }
      bruteForce.getRemainingLockoutSeconds.mockRejectedValue(new Error('down'))
      await expect(
        r.record('bf', { email: 'a@b.co', tenantId: 't1', userId: 'u1' }, CONTEXT)
      ).resolves.toBeUndefined()
      await settle()
      expect(appended(append).map((e) => e.type)).toEqual(['login_failed', 'lockout'])
      expect(hooks.onLockout).toHaveBeenCalledTimes(1)
      expect(hooks.onLockout).toHaveBeenCalledWith(
        expect.objectContaining({ retryAfterSeconds: 900 }),
        CONTEXT
      )
    })

    // Scenario: two failures past the threshold at the same moment, only one of which reached it.
    // Expected: one lockout event and one hook call between them, for the failure that reached it.
    it('writes one lockout event for concurrent failures past the threshold', async () => {
      const append = jest.fn().mockResolvedValue(undefined)
      const hooks = { onLockout: jest.fn() }
      const r = reporter(append, true, hooks)
      const bruteForce = Reflect.get(r, 'bruteForce') as { settleFailure: jest.Mock }
      bruteForce.settleFailure
        .mockResolvedValueOnce({ crossed: true, locked: false })
        .mockResolvedValueOnce({ crossed: false, locked: true })
      const who = { email: 'a@b.co', tenantId: 't1', userId: 'u1' }
      const [crossing, over] = await Promise.allSettled([
        r.record('bf', who, CONTEXT),
        r.record('bf', who, CONTEXT)
      ])
      expect(crossing.status).toBe('fulfilled')
      expect(over).toMatchObject({
        status: 'rejected',
        reason: { response: { error: { code: 'auth.account_locked' } } }
      })
      await settle()
      expect(appended(append).filter((e) => e.type === 'lockout')).toHaveLength(1)
      expect(hooks.onLockout).toHaveBeenCalledTimes(1)
    })

    // Scenario: an owner that records nothing. Expected: the same refusal path runs without a recorder.
    it('counts the failure without a recorder', async () => {
      const bruteForce = {
        settleFailure: jest.fn().mockResolvedValue({ crossed: false, locked: false }),
        settleSuccess: jest.fn().mockResolvedValue({ locked: false })
      }
      const options = { bruteForce: { windowSeconds: 900 } }
      const plain = new LoginFailureReporter(
        bruteForce as never,
        hooksRefOf(null),
        options as never,
        new Logger('t')
      )
      await plain.record('bf', { email: 'a@b.co', tenantId: 't1' }, CONTEXT)
      expect(bruteForce.settleFailure).toHaveBeenCalledTimes(1)
    })

    // Scenario: a store that rejects every append. Expected: record() resolves and both hooks fire.
    it('keeps the answer and the hooks when the append fails', async () => {
      const hooks = { onLoginFailed: jest.fn(), onLockout: jest.fn() }
      const r = reporter(failing(), true, hooks)
      await expect(
        r.record('bf', { email: 'a@b.co', tenantId: 't1', userId: 'u1' }, CONTEXT)
      ).resolves.toBeUndefined()
      await settle()
      expect(hooks.onLoginFailed).toHaveBeenCalledTimes(1)
      expect(hooks.onLockout).toHaveBeenCalledTimes(1)
    })
  })

  describe('login, register and logout', () => {
    // Scenario: a password login. Expected: one record of the declared fields, no secret field.
    it('records a login with the declared fields only', async () => {
      const append = jest.fn().mockResolvedValue(undefined)
      await recordLogin(recorderOver(append), 'u1', 't1', 'a@b.co', '203.0.113.7', 'ua')
      await settle()
      const [event] = appended(append)
      expect(Object.keys(event!).sort()).toEqual(RECORD_KEYS)
      expect(event).toMatchObject({ type: 'login', userId: 'u1', via: 'password', reason: null })
    })

    // Scenario: the store fails during login. Expected: the call returns and nothing is raised.
    it('does not raise when the login append fails', async () => {
      await expect(
        recordLogin(recorderOver(failing()), 'u1', 't1', 'a@b.co', 'ip', 'ua')
      ).resolves.toBeUndefined()
      await settle()
    })

    // Scenario: a registration through the password route and one through provisioning.
    // Expected: one record each, `via` telling them apart, and afterRegister still fires.
    it('records a registration with its route and still fires afterRegister', async () => {
      const append = jest.fn().mockRejectedValueOnce(new Error('down')).mockResolvedValue(undefined)
      const afterRegister = jest.fn()
      const creator = new AccountCreator(
        {
          logger: new Logger('t'),
          hooks: hooksRefOf({ afterRegister }),
          events: recorderOver(append)
        } as never,
        jest.fn()
      )
      const user = { id: 'u1', email: 'a@b.co', tenantId: 't1' } as never
      await creator.announce(user, 't1', CONTEXT)
      await creator.announce(user, 't1', CONTEXT, 'admin')
      await settle()
      expect(afterRegister).toHaveBeenCalledTimes(2)
      expect(appended(append).map((e) => [e.type, e.via])).toEqual([
        ['register', 'password'],
        ['register', 'admin']
      ])
    })

    // Scenario: a repository that returns the address in another spelling than it was given.
    // Expected: the register record carries the address as login normalizes it, so one account is one
    // address across its records.
    it('records the normalized address on a registration', async () => {
      const append = jest.fn().mockResolvedValue(undefined)
      const creator = new AccountCreator(
        { logger: new Logger('t'), hooks: hooksRefOf(null), events: recorderOver(append) } as never,
        jest.fn()
      )
      await creator.announce(
        { id: 'u1', email: 'Admin@Example.com', tenantId: 't1' } as never,
        't1',
        CONTEXT
      )
      await settle()
      expect(appended(append)).toMatchObject([{ type: 'register', email: 'admin@example.com' }])
    })

    // Scenario: a logout of a record that names no owner, tenant or family, on the platform plane.
    // Expected: nulls and an empty tenant, never an empty string for an account.
    it('records an anonymous platform logout without an owner', async () => {
      const append = jest.fn().mockResolvedValue(undefined)
      const ended = { userId: '', tenantId: undefined, sessionHash: 'h' }
      await logoutNotice(null, new Logger('t'), ended, 'platform', recorderOver(append)).completed()
      await settle()
      expect(appended(append)).toMatchObject([
        { type: 'logout', plane: 'platform', tenantId: '', userId: null, sessionFamily: null }
      ])
    })

    // Scenario: a logout, whose request context the notice does not hold. Expected: the recorder is
    // handed an empty address and agent, which it stores as the unknown address.
    it('hands the recorder no address and no agent for a logout', async () => {
      const settleEvent = jest.fn().mockResolvedValue(undefined)
      const ended = { userId: 'u1', tenantId: 't1', sessionHash: 'h' }
      await logoutNotice(null, new Logger('t'), ended, 'dashboard', {
        settle: settleEvent
      } as never).completed()
      expect(settleEvent).toHaveBeenCalledWith(expect.objectContaining({ ip: '', userAgent: '' }))
    })

    // Scenario: a completed logout whose append fails. Expected: afterLogout and the revocation
    // hook still fire; with a healthy store the record carries the family and no secret.
    it('records a logout and keeps its hooks when the append fails', async () => {
      const hooks = { afterLogout: jest.fn(), onSessionsRevoked: jest.fn() }
      const ended = { userId: 'u1', tenantId: 't1', sessionHash: 'h', familyId: 'fam-1' }
      await logoutNotice(
        hooks as never,
        new Logger('t'),
        ended,
        'dashboard',
        recorderOver(failing())
      ).completed()
      await settle()
      expect(hooks.afterLogout).toHaveBeenCalledTimes(1)
      expect(hooks.onSessionsRevoked).toHaveBeenCalledTimes(1)

      const append = jest.fn().mockResolvedValue(undefined)
      await logoutNotice(
        null,
        new Logger('t'),
        ended,
        'dashboard',
        recorderOver(append)
      ).completed()
      await settle()
      const event = appended(append).find((row) => row.type === 'logout')
      expect(Object.keys(event!).sort()).toEqual(RECORD_KEYS)
      expect(event).toMatchObject({ type: 'logout', sessionFamily: 'fam-1', userId: 'u1' })
    })
  })

  describe('refresh token reuse', () => {
    const family = {
      kind: 'dashboard' as const,
      outcome: { familyId: 'fam-1' },
      ip: 'ip',
      userAgent: 'ua'
    }
    const store = (): Pick<AuthRedisService, 'revokeFamily' | 'setRevocation'> => ({
      revokeFamily: jest.fn(async () => ({
        removed: 1,
        sessionHashes: ['h'],
        ownerId: 'u1',
        tenantId: 't1'
      })),
      setRevocation: jest.fn(async () => undefined)
    })

    // Scenario: a replay with a healthy store. Expected: one record naming the family and the owner.
    it('records the reuse with the family', async () => {
      const append = jest.fn().mockResolvedValue(undefined)
      await endReusedFamily(
        store(),
        null,
        new Logger('t'),
        { accessExpiresIn: '15m' },
        family,
        recorderOver(append)
      )
      await settle()
      const event = appended(append).find((row) => row.type === 'refresh_token_reuse')
      expect(Object.keys(event!).sort()).toEqual(RECORD_KEYS)
      expect(event).toMatchObject({
        type: 'refresh_token_reuse',
        sessionFamily: 'fam-1',
        userId: 'u1'
      })
    })

    // Scenario: a platform family whose record names no tenant. Expected: an empty tenant.
    it('records a platform reuse with an empty tenant', async () => {
      const append = jest.fn().mockResolvedValue(undefined)
      const redis = {
        ...store(),
        revokeFamily: jest.fn(async () => ({ removed: 1, sessionHashes: ['h'], ownerId: 'a1' }))
      }
      await endReusedFamily(
        redis,
        null,
        new Logger('t'),
        { accessExpiresIn: '15m' },
        { ...family, kind: 'platform' },
        recorderOver(append)
      )
      await settle()
      expect(appended(append).filter((row) => row.type === 'refresh_token_reuse')).toMatchObject([
        { type: 'refresh_token_reuse', plane: 'platform', tenantId: '', userId: 'a1' }
      ])
    })

    // Scenario: the append fails. Expected: the family is still revoked and the reuse hook fires.
    it('still ends the family and tells the hook when the append fails', async () => {
      const redis = store()
      const hooks = { onRefreshTokenReuseDetected: jest.fn() }
      await expect(
        endReusedFamily(
          redis,
          hooks,
          new Logger('t'),
          { accessExpiresIn: '15m' },
          family,
          recorderOver(failing())
        )
      ).resolves.toBeUndefined()
      await settle()
      expect(redis.revokeFamily).toHaveBeenCalledWith('fam-1')
      expect(hooks.onRefreshTokenReuseDetected).toHaveBeenCalledTimes(1)
    })
  })

  describe('platform login', () => {
    const ADMIN = {
      id: 'admin-1',
      email: 'admin@example.com',
      name: 'Admin',
      passwordHash: 'scrypt:salt:hash',
      role: 'super_admin',
      status: 'active',
      mfaEnabled: false,
      mfaSecret: null,
      mfaRecoveryCodes: [],
      lastLoginAt: null,
      updatedAt: new Date('2026-01-01'),
      createdAt: new Date('2026-01-01')
    }

    function build(opts: {
      known: boolean
      matched: boolean
      locked: boolean[]
      append: jest.Mock
      blocked?: boolean
      crosses?: boolean
      stored?: typeof ADMIN
    }) {
      const locks = [...opts.locked]
      const stored = opts.stored ?? ADMIN
      return new PlatformAuthService(
        {
          findByEmail: jest.fn().mockResolvedValue(opts.known ? stored : null),
          findById: jest.fn().mockResolvedValue(stored),
          updateLastLogin: jest.fn().mockResolvedValue(undefined)
        } as never,
        {
          compare: jest.fn().mockResolvedValue(opts.matched),
          compareDummy: jest.fn().mockResolvedValue(undefined)
        } as never,
        {
          readEpoch: jest.fn().mockResolvedValue(0),
          issuePlatformTokens: jest.fn().mockResolvedValue({ accessToken: 'a' })
        } as never,
        {
          isLockedOut: jest.fn(async () => locks.shift() ?? false),
          settleFailure: jest
            .fn()
            .mockResolvedValue({ crossed: opts.crosses === true, locked: false }),
          settleSuccess: jest.fn().mockResolvedValue({ locked: false }),
          resetFailures: jest.fn().mockResolvedValue(undefined),
          getRemainingLockoutSeconds: jest.fn().mockResolvedValue(30)
        } as never,
        {} as never,
        {
          hmacKey: 'k'.repeat(64),
          previousHmacKeys: [],
          blockedStatuses: opts.blocked === true ? ['active'] : []
        } as never,
        hooksRefOf(null),
        recorderOver(opts.append)
      )
    }

    const attempt = (service: PlatformAuthService): Promise<unknown> =>
      service
        .login({ email: ADMIN.email, password: 'pw-under-test' }, '203.0.113.7', 'ua')
        .catch((e: unknown) => e)

    // Scenario: an unknown administrator and a known one with a wrong password. Expected: one
    // login_failed each, the same reason and keys, no lockout.
    it('records an unknown and a known administrator on one path', async () => {
      const unknown = jest.fn().mockResolvedValue(undefined)
      const known = jest.fn().mockResolvedValue(undefined)
      await attempt(
        build({ known: false, matched: false, locked: [false, false], append: unknown })
      )
      await attempt(build({ known: true, matched: false, locked: [false, false], append: known }))
      await settle()
      const [a, b] = [appended(unknown), appended(known)]
      expect(a.map((e) => e.type)).toEqual(['login_failed'])
      expect(b.map((e) => e.type)).toEqual(['login_failed'])
      expect(Object.keys(a[0]!).sort()).toEqual(Object.keys(b[0]!).sort())
      expect([a[0]!.reason, b[0]!.reason]).toEqual(['invalid_credentials', 'invalid_credentials'])
      expect(a[0]).toMatchObject({ plane: 'platform', tenantId: '', userId: null })
    })

    // Scenario: the attempt that crosses the threshold, then the next one against the locked
    // account. Expected: one lockout on the crossing, none on the next (a locked_out refusal).
    it('records the lockout once', async () => {
      const append = jest.fn().mockResolvedValue(undefined)
      await attempt(build({ known: true, matched: false, locked: [false], crosses: true, append }))
      await attempt(build({ known: true, matched: false, locked: [true], append }))
      await settle()
      expect(appended(append).map((e) => [e.type, e.reason])).toEqual([
        ['login_failed', 'invalid_credentials'],
        ['lockout', null],
        ['login_failed', 'locked_out']
      ])
    })

    // Scenario: a correct password for an administrator whose status is blocked. Expected: one
    // login_failed carrying the reason account_blocked, and no login.
    it('records a blocked administrator with the account_blocked reason', async () => {
      const append = jest.fn().mockResolvedValue(undefined)
      await attempt(build({ known: true, matched: true, locked: [false], append, blocked: true }))
      await settle()
      expect(appended(append).map((e) => [e.type, e.reason])).toEqual([
        ['login_failed', 'account_blocked']
      ])
    })

    // Scenario: an unknown address that crosses the threshold. Expected: the lockout names no account.
    it('records the lockout of an unknown address without an account', async () => {
      const append = jest.fn().mockResolvedValue(undefined)
      await attempt(build({ known: false, matched: false, locked: [false], crosses: true, append }))
      await settle()
      expect(appended(append)).toMatchObject([
        { type: 'login_failed' },
        { type: 'lockout', userId: null, plane: 'platform', tenantId: '' }
      ])
    })

    // Scenario: the lock state cannot be read once the failure was counted and crossed the threshold.
    // Expected: the refusal is the same one and the lockout event is still written, because it does
    // not depend on reading the lock back.
    it('records the lockout when the lock state is unreadable', async () => {
      const append = jest.fn().mockResolvedValue(undefined)
      const service = build({ known: true, matched: false, locked: [false], crosses: true, append })
      const bruteForce = Reflect.get(service, 'bruteForce') as { isLockedOut: jest.Mock }
      bruteForce.isLockedOut.mockResolvedValueOnce(false).mockRejectedValue(new Error('down'))
      const error = await attempt(service)
      expect((error as { getStatus(): number }).getStatus()).toBe(401)
      await settle()
      expect(appended(append).map((e) => e.type)).toEqual(['login_failed', 'lockout'])
    })

    // Scenario: two failures that both land past the threshold, one after the other. Expected: no
    // lockout event for either, because neither is the one that reached it.
    it('records no lockout for a failure past the threshold', async () => {
      const append = jest.fn().mockResolvedValue(undefined)
      await attempt(build({ known: true, matched: false, locked: [false], append }))
      await attempt(build({ known: true, matched: false, locked: [false], append }))
      await settle()
      expect(appended(append).map((e) => e.type)).toEqual(['login_failed', 'login_failed'])
    })

    // Scenario: an administrator stored as `Admin@Example.com` signs in, fails a password and
    // reaches the lockout threshold. Expected: the three events carry the one normalized address
    // the port documents, so an exact-match filter on it finds the sign-in as well as the failures.
    it('records the normalized address on the login, the failure and the lockout', async () => {
      const append = jest.fn().mockResolvedValue(undefined)
      const stored = { ...ADMIN, email: 'Admin@Example.com' }
      const credentials = { email: ' ADMIN@example.com ', password: 'pw-under-test' }
      await build({ known: true, matched: true, locked: [false], append, stored }).login(
        credentials,
        '203.0.113.7',
        'ua'
      )
      await build({
        known: true,
        matched: false,
        locked: [false],
        append,
        stored,
        crosses: true
      })
        .login(credentials, '203.0.113.7', 'ua')
        .catch((e: unknown) => e)
      await settle()
      expect(appended(append).map((e) => [e.type, e.email])).toEqual([
        ['login', 'admin@example.com'],
        ['login_failed', 'admin@example.com'],
        ['lockout', 'admin@example.com']
      ])
    })

    // Scenario: a good password. Expected: the login is recorded with via password; with a store
    // that fails the same call still returns its result.
    it('records a login, and returns it when the append fails', async () => {
      const append = jest.fn().mockResolvedValue(undefined)
      await expect(
        build({ known: true, matched: true, locked: [false], append }).login(
          { email: ADMIN.email, password: 'pw-under-test' },
          '203.0.113.7',
          'ua'
        )
      ).resolves.toMatchObject({ accessToken: 'a' })
      await settle()
      expect(appended(append)).toMatchObject([
        { type: 'login', via: 'password', userId: 'admin-1', plane: 'platform', tenantId: '' }
      ])

      const result = await build({
        known: true,
        matched: true,
        locked: [false],
        append: failing()
      }).login({ email: ADMIN.email, password: 'pw-under-test' }, '203.0.113.7', 'ua')
      expect(result).toMatchObject({ accessToken: 'a' })
      await settle()
    })
  })
})
