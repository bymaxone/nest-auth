/**
 * @fileoverview The event store wired into the dashboard `AuthService` and the platform logout, in
 * `events.mode: 'required'`: each site hands the store the record it owns, in the order that lets a
 * refused append stop the action, and the answer is the 503 of the refused append.
 *
 * Built over the real recorder, so a site that passed no recorder, or ran its append after the
 * action it must precede, shows up here as a missing record or a session that was written.
 *
 * @layer Test
 */

import { Logger } from '@nestjs/common'
import type { Request } from 'express'

import { AuthEventsRecorder } from './auth-events.recorder'
import { AuthService } from './auth.service'
import { PlatformAuthService } from './platform-auth.service'
import { resolveEvents } from '../config/events-options'
import type { ResolvedOptions } from '../config/resolved-options'
import { AUTH_ERROR_CODES } from '../errors/auth-error-codes'
import { AuthException } from '../errors/auth-exception'
import type { AuthEventRecord } from '../interfaces/auth-event-repository.interface'
import { hooksRefOf } from '../__tests__/hooks-ref-of'

const HASH = 'scrypt:salt:hash'
const USER = {
  id: 'user-1',
  email: 'user@example.com',
  name: 'Test User',
  passwordHash: HASH,
  role: 'member',
  status: 'active',
  tenantId: 'tenant-1',
  emailVerified: true,
  mfaEnabled: false,
  lastLoginAt: null,
  createdAt: new Date('2026-01-01')
}
const REQUEST = { ip: '1.2.3.4', headers: { 'user-agent': 'jest' } } as Partial<Request> as Request
const LOGIN = { email: USER.email, password: 'pw', tenantId: USER.tenantId }

/** A required-mode recorder over `append`. */
function recorderOver(append: jest.Mock): AuthEventsRecorder {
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

const refusing = (): jest.Mock => jest.fn().mockRejectedValue(new Error('store down'))
const accepting = (): jest.Mock => jest.fn().mockResolvedValue(undefined)
const typesOf = (append: jest.Mock): string[] =>
  append.mock.calls.map((call) => (call[0] as AuthEventRecord).type)

/** The HTTP status a rejected call answers with, or 0 when it resolved. */
async function statusOf(call: Promise<unknown>): Promise<number> {
  const error: unknown = await call.then(
    () => undefined,
    (rejected: unknown) => rejected
  )
  if (error === undefined) return 0
  if (!(error instanceof AuthException)) throw error as Error
  return error.getStatus()
}

/** The status and `code` a rejected call answers with. */
async function failureOf(call: Promise<unknown>): Promise<{ status: number; code: unknown }> {
  const error: unknown = await call.then(
    () => undefined,
    (rejected: unknown) => rejected
  )
  if (!(error instanceof AuthException)) throw error as Error
  const body = error.getResponse() as { error?: { code?: unknown } }
  return { status: error.getStatus(), code: body.error?.code }
}

/** What the repository and the password service answer for a sign-in or a sign-up. */
function accounts(options: {
  matched: boolean
  fresh?: boolean
  account?: Record<string, unknown> | null
}) {
  const found =
    options.fresh === true ? null : options.account === undefined ? USER : options.account
  const userRepo = {
    findByEmail: jest.fn().mockResolvedValue(found),
    findById: jest.fn().mockResolvedValue(found),
    create: jest.fn((data: Record<string, unknown>) =>
      Promise.resolve({ ...USER, id: 'new-1', status: 'active', ...data })
    ),
    updateLastLogin: jest.fn().mockResolvedValue(undefined)
  }
  const passwords = {
    compare: jest.fn().mockResolvedValue(options.matched),
    compareDummy: jest.fn().mockResolvedValue(false),
    needsRehash: jest.fn().mockReturnValue(false),
    assertAcceptable: jest.fn().mockResolvedValue(undefined),
    hash: jest.fn().mockResolvedValue('hashed')
  }
  return { userRepo, passwords }
}

/** The token, brute-force, store and session doubles of a dashboard service. */
function infrastructure(crosses: boolean) {
  const tokens = {
    readEpoch: jest.fn().mockResolvedValue(0),
    reissueTokens: jest.fn(),
    issueTokens: jest
      .fn()
      .mockResolvedValue({ user: { id: USER.id }, accessToken: 'a', rawRefreshToken: 'r' }),
    verifyIgnoringExpiry: jest.fn().mockReturnValue({ jti: 'jti-1', sub: USER.id, exp: 9e9 })
  }
  const bruteForce = {
    isLockedOut: jest.fn().mockResolvedValue(false),
    settleFailure: jest.fn().mockResolvedValue({ crossed: crosses, locked: false }),
    settleSuccess: jest.fn().mockResolvedValue({ locked: false }),
    resetFailures: jest.fn().mockResolvedValue(undefined),
    getRemainingLockoutSeconds: jest.fn().mockResolvedValue(30)
  }
  const redis = {
    readSessionOwner: jest.fn().mockResolvedValue({ userId: USER.id, tenantId: USER.tenantId }),
    get: jest.fn().mockResolvedValue(null),
    set: jest.fn().mockResolvedValue(undefined),
    del: jest.fn().mockResolvedValue(undefined),
    setRevocation: jest.fn().mockResolvedValue(undefined),
    srem: jest.fn().mockResolvedValue(undefined),
    setnx: jest.fn().mockResolvedValue(true),
    revokeSessionsAndBumpEpoch: jest.fn().mockResolvedValue(undefined)
  }
  const sessions = { createSession: jest.fn().mockResolvedValue(undefined) }
  return { tokens, bruteForce, redis, sessions }
}

const RESOLVED = {
  tenants: { mode: 'off' },
  registration: 'open',
  emailVerification: { required: false, otpTtlSeconds: 600 },
  blockedStatuses: ['BANNED'],
  hmacKey: 'a'.repeat(64),
  previousHmacKeys: [],
  roles: { hierarchy: { MEMBER: [] } },
  jwt: { accessExpiresIn: '15m' },
  sessions: { enabled: true, defaultMaxSessions: 5, evictionStrategy: 'fifo' },
  bruteForce: { maxAttempts: 5, windowSeconds: 900 }
} as never

/** A dashboard service over mocks, whose recorder is the one under test. */
function build(options: {
  append: jest.Mock
  matched: boolean
  crosses?: boolean
  fresh?: boolean
  account?: Record<string, unknown> | null
  verification?: boolean
}) {
  const { userRepo, passwords } = accounts(options)
  const { tokens, bruteForce, redis, sessions } = infrastructure(options.crosses === true)
  const resolved =
    options.verification === true
      ? ({
          ...(RESOLVED as object),
          emailVerification: { required: true, otpTtlSeconds: 600 }
        } as never)
      : RESOLVED
  const service = new AuthService(
    resolved,
    userRepo as never,
    null,
    hooksRefOf(null),
    passwords as never,
    tokens as never,
    bruteForce as never,
    redis as never,
    { verify: jest.fn() } as never,
    sessions as never,
    { invalidate: jest.fn().mockResolvedValue(undefined) } as never,
    recorderOver(options.append)
  )
  return { service, userRepo, tokens, sessions, redis, bruteForce }
}

describe('AuthService with events.mode required', () => {
  beforeEach(() => {
    for (const level of ['log', 'warn', 'error'] as const)
      jest.spyOn(Logger.prototype, level).mockImplementation(() => undefined)
  })
  afterEach(() => jest.restoreAllMocks())

  // Scenario: a sign-in whose login append is refused. Expected: 503, and no token was issued and no
  // session written, because the record is stored before the session exists.
  it('answers 503 to a login whose append is refused, with no session written', async () => {
    const append = refusing()
    const { service, tokens, sessions } = build({ append, matched: true })

    expect(await statusOf(service.login(LOGIN, REQUEST))).toBe(503)

    expect(typesOf(append)).toEqual(['login'])
    expect(tokens.issueTokens).not.toHaveBeenCalled()
    expect(sessions.createSession).not.toHaveBeenCalled()
  })

  // Scenario: the session store answers 503 because the row of an eviction was refused. Expected: the
  // sign-in raises that 503 and the caller gets no tokens.
  it('raises the 503 of a refused session and returns no tokens', async () => {
    const append = accepting()
    const { service, sessions } = build({ append, matched: true })
    const refusal = new AuthException(AUTH_ERROR_CODES.SERVICE_UNAVAILABLE)
    sessions.createSession.mockRejectedValue(refusal)

    await expect(service.login(LOGIN, REQUEST)).rejects.toBe(refusal)

    expect(sessions.createSession).toHaveBeenCalledTimes(1)
  })

  // Scenario: the same sign-in with a healthy store. Expected: one login record and a session.
  it('stores one login record and opens the session when the store answers', async () => {
    const append = accepting()
    const { service, tokens } = build({ append, matched: true })

    await service.login(LOGIN, REQUEST)

    expect(append).toHaveBeenCalledTimes(1)
    expect(append.mock.calls[0]![0]).toMatchObject({
      type: 'login',
      plane: 'dashboard',
      userId: USER.id,
      tenantId: USER.tenantId
    })
    expect(tokens.issueTokens).toHaveBeenCalledTimes(1)
  })

  // Scenario: a wrong password. Expected: one login_failed record naming the account, and no lockout.
  it('stores login_failed for a wrong password', async () => {
    const append = accepting()
    const { service } = build({ append, matched: false })

    const refused = await service.login(LOGIN, REQUEST).catch((e: unknown) => e)

    expect((refused as AuthException).getStatus()).toBe(401)
    expect(typesOf(append)).toEqual(['login_failed'])
    expect(append.mock.calls[0]![0]).toMatchObject({
      reason: 'invalid_credentials',
      userId: USER.id
    })
  })

  // Scenario: the wrong password that crosses the threshold. Expected: login_failed, then lockout once.
  it('stores the lockout once on the attempt that crosses the threshold', async () => {
    const append = accepting()
    const { service } = build({ append, matched: false, crosses: true })

    await service.login(LOGIN, REQUEST).catch(() => undefined)

    expect(typesOf(append)).toEqual(['login_failed', 'lockout'])
  })

  // Scenario: a logout of a live session. Expected: one logout record naming the owner.
  it('stores a logout record', async () => {
    const append = accepting()
    const { service } = build({ append, matched: true })

    expect(await service.logout('access', 'raw-refresh')).toBe(USER.id)

    expect(typesOf(append)).toEqual(['sessions_revoked', 'logout'])
    expect(append.mock.calls[1]![0]).toMatchObject({
      plane: 'dashboard',
      userId: USER.id,
      tenantId: USER.tenantId
    })
  })

  // Scenario: a registration whose append is refused. Expected: AuthService.register answers 503, and the
  // append was tried exactly once, as a `register` record.
  it('answers 503 to a register whose append is refused', async () => {
    const append = refusing()
    const { service, userRepo } = build({ append, matched: true, fresh: true })

    const status = await statusOf(
      service.register(
        { email: 'new@example.com', password: 'SecureP@ss1', name: 'New', tenantId: 'tenant-1' },
        REQUEST
      )
    )

    expect(status).toBe(503)
    expect(userRepo.create).toHaveBeenCalledTimes(1)
    expect(typesOf(append)).toEqual(['register'])
  })

  // Scenario: the same registration with a healthy store. Expected: the answer carries the new session.
  it('stores one register record and answers with the session when the store answers', async () => {
    const append = accepting()
    const { service } = build({ append, matched: true, fresh: true })

    const result = await service.register(
      { email: 'new@example.com', password: 'SecureP@ss1', name: 'New', tenantId: 'tenant-1' },
      REQUEST
    )

    expect(result).toMatchObject({ accessToken: 'a' })
    expect(typesOf(append)).toEqual(['register'])
  })
})

describe('AuthService refusals with events.mode required', () => {
  beforeEach(() => {
    for (const level of ['log', 'warn', 'error'] as const)
      jest.spyOn(Logger.prototype, level).mockImplementation(() => undefined)
  })
  afterEach(() => jest.restoreAllMocks())

  // Scenario: a logout whose append is refused. Expected: 503, after the `sessions_revoked` and `logout` appends
  // were tried; the answer waits for the store, it does not report success first.
  it('answers 503 to a logout whose append is refused', async () => {
    const append = refusing()
    const { service } = build({ append, matched: true })

    expect(await statusOf(service.logout('access', 'raw-refresh'))).toBe(503)

    expect(typesOf(append)).toEqual(['sessions_revoked', 'logout'])
  })

  // Scenario: an attempt on a locked identifier. Expected: with a refusing store the answer is 503 and one
  // login_failed was tried with reason locked_out; with a healthy store it is ACCOUNT_LOCKED with the wait.
  it('records locked_out before it answers a locked sign-in, and 503 when the append is refused', async () => {
    const refused = refusing()
    const first = build({ append: refused, matched: true })
    first.bruteForce.isLockedOut.mockResolvedValue(true)
    expect(await statusOf(first.service.login(LOGIN, REQUEST))).toBe(503)
    expect(typesOf(refused)).toEqual(['login_failed'])
    expect(refused.mock.calls[0]![0]).toMatchObject({ reason: 'locked_out' })

    const stored = accepting()
    const second = build({ append: stored, matched: true })
    second.bruteForce.isLockedOut.mockResolvedValue(true)
    const locked = (await second.service
      .login(LOGIN, REQUEST)
      .catch((e: unknown) => e)) as AuthException
    expect(locked.getResponse()).toMatchObject({ error: { details: { retryAfterSeconds: 30 } } })
    expect(typesOf(stored)).toEqual(['login_failed'])
    expect(stored.mock.calls[0]![0]).toMatchObject({ reason: 'locked_out' })
  })

  // Scenario: each refusal a sign-in can end in, over a store that refuses. Expected: 503, and the one record
  // the refusal owns, with its reason, was tried: the refusal is stored before it is answered.
  it.each([
    ['a wrong password', { matched: false }, 'invalid_credentials'],
    ['an unknown address', { matched: true, account: null }, 'invalid_credentials'],
    [
      'a blocked account',
      { matched: true, account: { ...USER, status: 'BANNED' } },
      'account_blocked'
    ],
    [
      'an unverified address',
      { matched: true, account: { ...USER, emailVerified: false }, verification: true },
      'email_not_verified'
    ]
  ])('answers 503 when the append of %s is refused', async (_name, options, reason) => {
    const append = refusing()
    const { service } = build({ append, ...options })

    expect(await statusOf(service.login(LOGIN, REQUEST))).toBe(503)

    expect(typesOf(append)).toEqual(['login_failed'])
    expect(append.mock.calls[0]![0]).toMatchObject({ reason })
  })
})

describe('AuthService sweeps with events.mode required', () => {
  beforeEach(() => {
    for (const level of ['log', 'warn', 'error'] as const)
      jest.spyOn(Logger.prototype, level).mockImplementation(() => undefined)
  })
  afterEach(() => jest.restoreAllMocks())

  // Scenario: a sign-out everywhere whose row is refused. Expected: the sweep ran before the row was
  // attempted, and the answer is the 503 of the refused row.
  it('answers 503 to a revoke-all whose row is refused, after the sweep ran', async () => {
    const append = refusing()
    const { service, redis } = build({ append, matched: true })

    expect(
      await statusOf(service.revokeAllSessions({ userId: USER.id, tenantId: USER.tenantId }))
    ).toBe(503)

    expect(redis.revokeSessionsAndBumpEpoch).toHaveBeenCalledTimes(1)
    expect(redis.revokeSessionsAndBumpEpoch.mock.invocationCallOrder[0]).toBeLessThan(
      append.mock.invocationCallOrder[0]!
    )
    expect(append.mock.calls[0]![0]).toMatchObject({
      type: 'sessions_revoked',
      reason: 'all_sessions_revoked',
      userId: USER.id,
      tenantId: USER.tenantId
    })
  })

  // Scenario: a refresh of a session whose account is gone, with a healthy store. Expected: the sweep
  // ran, one row was stored, and the answer is a 401 TOKEN_INVALID.
  it('stores the row of an account_unavailable sweep and still answers 401 TOKEN_INVALID', async () => {
    const append = accepting()
    const { service, tokens, redis, userRepo } = build({ append, matched: true })
    tokens.reissueTokens.mockResolvedValue({
      session: { userId: USER.id, tenantId: USER.tenantId }
    })
    userRepo.findById.mockResolvedValue(null)

    const answer = await failureOf(service.refresh('raw', '203.0.113.7', 'ua'))

    expect(answer).toEqual({ status: 401, code: AUTH_ERROR_CODES.TOKEN_INVALID })

    expect(redis.revokeSessionsAndBumpEpoch).toHaveBeenCalledTimes(1)
    expect(append).toHaveBeenCalledTimes(1)
    expect(append.mock.calls[0]![0]).toMatchObject({
      type: 'sessions_revoked',
      reason: 'account_unavailable',
      ip: '203.0.113.7',
      userAgent: 'ua'
    })
  })

  // Scenario: the account is blocked when its session refreshes. Expected: the sweep's row carries the
  // request, and the caller gets the gate's ACCOUNT_BANNED, not a 503 from a healthy store.
  it('stores the request on the row of a blocked account and answers ACCOUNT_BANNED', async () => {
    const append = accepting()
    const { service, tokens, userRepo } = build({ append, matched: true })
    tokens.reissueTokens.mockResolvedValue({
      session: { userId: USER.id, tenantId: USER.tenantId }
    })
    userRepo.findById.mockResolvedValue({ ...USER, status: 'BANNED' })

    expect((await failureOf(service.refresh('raw', '203.0.113.7', 'ua'))).code).toBe(
      AUTH_ERROR_CODES.ACCOUNT_BANNED
    )

    expect(append.mock.calls[0]![0]).toMatchObject({
      reason: 'account_unavailable',
      ip: '203.0.113.7',
      userAgent: 'ua'
    })
  })

  // Scenario: the same refresh, the row refused. Expected: revocation, then the append, then the 503 in place
  // of the invalid-token error.
  it('answers 503 instead of TOKEN_INVALID when the account_unavailable row is refused', async () => {
    const order: string[] = []
    const append = jest.fn(() => {
      order.push('append')
      return Promise.reject(new Error('store down'))
    })
    const { service, tokens, redis, userRepo } = build({ append, matched: true })
    redis.revokeSessionsAndBumpEpoch.mockImplementation(() => {
      order.push('sweep')
      return Promise.resolve(undefined)
    })
    tokens.reissueTokens.mockResolvedValue({
      session: { userId: USER.id, tenantId: USER.tenantId }
    })
    userRepo.findById.mockResolvedValue(null)

    expect(await statusOf(service.refresh('raw', '203.0.113.7', 'ua'))).toBe(503)

    expect(order).toEqual(['sweep', 'append'])
  })
})

describe('PlatformAuthService.logout with events.mode required', () => {
  beforeEach(() => {
    for (const level of ['log', 'warn', 'error'] as const)
      jest.spyOn(Logger.prototype, level).mockImplementation(() => undefined)
  })
  afterEach(() => jest.restoreAllMocks())

  /** A platform service whose recorder is over `append`. */
  function platform(append: jest.Mock): PlatformAuthService {
    const redis = {
      readSessionOwner: jest.fn().mockResolvedValue({ userId: 'admin-1', tenantId: undefined }),
      get: jest.fn().mockResolvedValue(null),
      set: jest.fn().mockResolvedValue(undefined),
      del: jest.fn().mockResolvedValue(undefined),
      setRevocation: jest.fn().mockResolvedValue(undefined),
      srem: jest.fn().mockResolvedValue(undefined),
      revokeSessionsAndBumpEpoch: jest.fn().mockResolvedValue(undefined)
    }
    const tokens = { verifyIgnoringExpiry: jest.fn().mockReturnValue({ jti: 'j', exp: 9e9 }) }
    return new PlatformAuthService(
      {} as never,
      {} as never,
      tokens as never,
      {} as never,
      redis as never,
      {
        hmacKey: 'k'.repeat(64),
        previousHmacKeys: [],
        jwt: { accessExpiresIn: '15m' },
        sessions: { enabled: false }
      } as never,
      hooksRefOf(null),
      recorderOver(append)
    )
  }

  // Scenario: an operator signs out and the append is refused. Expected: the call waits for the append and
  // answers 503; a healthy store gets one platform logout record.
  it('waits for the append and answers 503 when it is refused', async () => {
    const refused = refusing()
    expect(await statusOf(platform(refused).logout('access', 'raw-refresh'))).toBe(503)
    expect(typesOf(refused)).toEqual(['sessions_revoked', 'logout'])

    const stored = accepting()
    await platform(stored).logout('access', 'raw-refresh')
    expect(stored.mock.calls[1]![0]).toMatchObject({ type: 'logout', plane: 'platform' })
  })

  /** A platform service whose refresh finds `admin` (or none) after the rotation. */
  function platformRefresh(append: jest.Mock, admin: Record<string, unknown> | null) {
    const redis = { revokeSessionsAndBumpEpoch: jest.fn().mockResolvedValue(undefined) }
    return new PlatformAuthService(
      { findById: jest.fn().mockResolvedValue(admin) } as never,
      {} as never,
      {
        reissuePlatformTokens: jest.fn().mockResolvedValue({ session: { userId: 'admin-1' } })
      } as never,
      {} as never,
      redis as never,
      { hmacKey: 'k'.repeat(64), previousHmacKeys: [], blockedStatuses: ['BANNED'] } as never,
      hooksRefOf(null),
      recorderOver(append)
    )
  }

  // Scenario: a platform refresh of a deleted or blocked administrator. Expected: the sweep's row carries
  // the request; a refused row answers 503 in place of the original error.
  it.each([
    ['a deleted administrator', null],
    ['a blocked administrator', { id: 'admin-1', status: 'BANNED' }]
  ])(
    'stores the request on the row of %s and answers 503 when it is refused',
    async (_n, admin) => {
      const stored = accepting()
      expect(
        await statusOf(platformRefresh(stored, admin).refresh('raw', '203.0.113.7', 'ua'))
      ).not.toBe(503)
      expect(stored.mock.calls[0]![0]).toMatchObject({
        type: 'sessions_revoked',
        plane: 'platform',
        reason: 'account_unavailable',
        ip: '203.0.113.7',
        userAgent: 'ua'
      })

      expect(
        await statusOf(platformRefresh(refusing(), admin).refresh('raw', '203.0.113.7', 'ua'))
      ).toBe(503)
    }
  )

  // Scenario: an operator ends their other sessions, naming none to keep, and the row is refused. Expected: the
  // answer is 503; a healthy store gets one platform row with the reason and no tenant.
  it('answers 503 to a revoke-others whose row is refused, with the row stored when it is not', async () => {
    const refused = refusing()
    expect(
      await statusOf(platform(refused).revokeOtherPlatformSessions('admin-1', undefined))
    ).toBe(503)
    expect(typesOf(refused)).toEqual(['sessions_revoked'])

    const stored = accepting()
    await platform(stored).revokeOtherPlatformSessions('admin-1', undefined)
    expect(stored.mock.calls[0]![0]).toMatchObject({
      type: 'sessions_revoked',
      plane: 'platform',
      tenantId: '',
      userId: 'admin-1',
      reason: 'other_sessions_revoked'
    })
  })

  // Scenario: an append that answers late. Expected: the logout does not resolve before it does.
  it('does not resolve before a slow append has answered', async () => {
    const releases: Array<() => void> = []
    const release = (): void => releases.forEach((answer) => answer())
    const slow = jest.fn(
      () =>
        new Promise<void>((resolve) => {
          releases.push(resolve)
        })
    )
    let done = false
    const call = platform(slow)
      .logout('access', 'raw-refresh')
      .then(() => {
        done = true
      })

    await new Promise((resolve) => setImmediate(resolve))
    expect(done).toBe(false)
    release()
    await call
    expect(done).toBe(true)
  })
})

describe('PlatformAuthService.login refusals with events.mode required', () => {
  beforeEach(() => {
    for (const level of ['log', 'warn', 'error'] as const)
      jest.spyOn(Logger.prototype, level).mockImplementation(() => undefined)
  })
  afterEach(() => jest.restoreAllMocks())

  const ADMIN = {
    id: 'admin-1',
    email: 'admin@example.com',
    name: 'Admin',
    passwordHash: HASH,
    role: 'SUPER_ADMIN',
    status: 'active',
    mfaEnabled: false,
    lastLoginAt: null,
    createdAt: new Date('2026-01-01')
  }

  /** A platform service over a locked or blocked administrator and a recorder over `append`. */
  function platformLogin(append: jest.Mock, state: { locked: boolean; status: string }) {
    const admin = { ...ADMIN, status: state.status }
    return new PlatformAuthService(
      {
        findByEmail: jest.fn().mockResolvedValue(admin),
        findById: jest.fn().mockResolvedValue(admin),
        updateLastLogin: jest.fn().mockResolvedValue(undefined)
      } as never,
      { compare: jest.fn().mockResolvedValue(true), compareDummy: jest.fn() } as never,
      { readEpoch: jest.fn().mockResolvedValue(0) } as never,
      {
        isLockedOut: jest.fn().mockResolvedValue(state.locked),
        getRemainingLockoutSeconds: jest.fn().mockResolvedValue(30),
        resetFailures: jest.fn().mockResolvedValue(undefined),
        settleSuccess: jest.fn().mockResolvedValue({ locked: false })
      } as never,
      {} as never,
      {
        hmacKey: 'k'.repeat(64),
        previousHmacKeys: [],
        blockedStatuses: ['BANNED']
      } as never,
      hooksRefOf(null),
      recorderOver(append)
    )
  }

  // Scenario: the two refusals of a platform sign-in that are not a wrong password, over a store that
  // refuses. Expected: 503 and the one login_failed with the refusal's reason was tried.
  it.each([
    ['a locked identifier', { locked: true, status: 'active' }, 'locked_out'],
    ['a blocked administrator', { locked: false, status: 'BANNED' }, 'account_blocked']
  ])('answers 503 when the append of %s is refused', async (_name, state, reason) => {
    const append = refusing()

    const status = await statusOf(
      platformLogin(append, state).login({ email: ADMIN.email, password: 'pw' }, '1.2.3.4', 'jest')
    )

    expect(status).toBe(503)
    expect(typesOf(append)).toEqual(['login_failed'])
    expect(append.mock.calls[0]![0]).toMatchObject({ reason, plane: 'platform' })
  })
})
