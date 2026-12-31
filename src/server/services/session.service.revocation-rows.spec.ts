/**
 * @fileoverview SessionService and the `sessions_revoked` row: the eviction that a login causes, and the
 * revocations a signed-in account asks for, each stored beside `onSessionsRevoked`.
 *
 * A refused row in `events.mode: 'required'` answers 503 after the revocation was made. For the login
 * that means the session it just stored is ended too, so no token reaches a caller whose event was
 * refused. Kept apart from `session.service.spec.ts`, which is over the size limit.
 *
 * @layer Test
 */

import { createHash } from 'node:crypto'

import { Logger } from '@nestjs/common'

import { expectEvent } from '../__tests__/log-events'
import { AuthEventsRecorder } from './auth-events.recorder'
import { SessionService } from './session.service'
import { resolveEvents } from '../config/events-options'
import type { ResolvedOptions } from '../config/resolved-options'
import { AuthException } from '../errors/auth-exception'
import type { AuthEventRecord } from '../interfaces/auth-event-repository.interface'
import { hooksRefOf } from '../__tests__/hooks-ref-of'

const USER = {
  id: 'user-1',
  email: 'user@example.com',
  name: 'User',
  role: 'member',
  status: 'active',
  tenantId: 'tenant-1',
  emailVerified: true,
  mfaEnabled: false,
  lastLoginAt: null,
  createdAt: new Date('2026-01-01')
}
const PARAMS = {
  userId: 'user-1',
  tenantId: 'tenant-1',
  rawRefreshToken: 'raw-refresh',
  ip: '1.2.3.4',
  userAgent: 'jest'
}
const CREATED = `rt:${createHash('sha256').update(PARAMS.rawRefreshToken, 'utf8').digest('hex')}`

/** A recorder over `append`, in the mode given. */
function recorderOver(append: jest.Mock, mode: 'required' | 'best-effort'): AuthEventsRecorder {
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

/** A service whose index holds `members`, with the recorder under test. */
function build(
  hooks: Record<string, jest.Mock>,
  members: string[],
  append: jest.Mock,
  mode: 'required' | 'best-effort' = 'required'
) {
  const options = Object.assign({} as ResolvedOptions, {
    jwt: { refreshExpiresInDays: 7, accessExpiresIn: '15m' },
    hmacKey: 'test-hmac-key',
    previousHmacKeys: [],
    sessions: { enabled: true, defaultMaxSessions: 1 }
  })
  const redis = {
    set: jest.fn().mockResolvedValue(undefined),
    pruneExpiredGraceMembers: jest.fn().mockResolvedValue(undefined),
    smembers: jest.fn().mockResolvedValue(members),
    get: jest.fn().mockResolvedValue(null),
    del: jest.fn().mockResolvedValue(true),
    srem: jest.fn().mockResolvedValue(1),
    setRevocation: jest.fn().mockResolvedValue(undefined),
    eval: jest.fn().mockResolvedValue(1),
    sismember: jest.fn().mockResolvedValue(true),
    revokeFamily: jest.fn().mockResolvedValue({ removed: 0, sessionHashes: [], ownerId: '' }),
    readSessionOwner: jest.fn().mockResolvedValue({}),
    bumpUserTokenEpoch: jest.fn().mockResolvedValue(1),
    revokeSessionsAndBumpEpoch: jest
      .fn()
      .mockResolvedValue({ epoch: 2, revoked: ['other-hash-1', 'other-hash-2'] })
  }
  const userRepo = { findById: jest.fn().mockResolvedValue(USER) }
  const service = new SessionService(
    options,
    userRepo as never,
    hooksRefOf(hooks),
    redis as never,
    recorderOver(append, mode)
  )
  return { service, redis }
}

const rowsOf = (append: jest.Mock): AuthEventRecord[] =>
  append.mock.calls.map((call) => call[0] as AuthEventRecord)

describe('SessionService and the sessions_revoked row', () => {
  beforeEach(() => {
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined)
    jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined)
  })
  afterEach(() => jest.restoreAllMocks())

  // Scenario: a login over the limit, with no hooks at all. Expected: the eviction is stored as one
  // `sessions_revoked` row naming the request, the family-less session and the reason.
  it('stores the eviction of a login even when the host has no hook', async () => {
    const append = jest.fn().mockResolvedValue(undefined)
    const { service } = build({}, ['rt:old-session', CREATED], append)

    await service.createSession(PARAMS)

    expect(rowsOf(append)).toMatchObject([
      {
        type: 'sessions_revoked',
        plane: 'dashboard',
        tenantId: 'tenant-1',
        userId: 'user-1',
        reason: 'session_evicted',
        ip: '1.2.3.4',
        userAgent: 'jest',
        sessionFamily: null
      }
    ])
  })

  // Scenario: the row of the eviction is refused in required mode. Expected: 503, the session the login
  // just stored is ended, nothing announces it as a new session.
  it('ends the new session and answers 503 when the eviction row is refused', async () => {
    const append = jest.fn().mockRejectedValue(new Error('store down'))
    const hooks = { onNewSession: jest.fn(), onSessionsRevoked: jest.fn() }
    const { service, redis } = build(hooks, ['rt:old-session', CREATED], append)

    const error: unknown = await service.createSession(PARAMS).then(
      () => undefined,
      (rejected: unknown) => rejected
    )

    expect(error).toBeInstanceOf(AuthException)
    expect((error as AuthException).getStatus()).toBe(503)
    expect(redis.eval).toHaveBeenCalledWith(expect.any(String), expect.arrayContaining([CREATED]), [
      CREATED
    ])
    expect(hooks.onNewSession).not.toHaveBeenCalled()
    expect(hooks.onSessionsRevoked).toHaveBeenCalledTimes(1)
    expect(append).toHaveBeenCalledTimes(1)
  })

  // Scenario: the refused row, and the removal of the new session fails as well. Expected: still 503, the
  // failed removal is logged and does not replace it.
  it('answers the 503 even when the new session cannot be ended', async () => {
    const append = jest.fn().mockRejectedValue(new Error('store down'))
    const { service, redis } = build({}, ['rt:old-session', CREATED], append)
    redis.eval.mockRejectedValue(new Error('eval refused'))
    const logged = jest.spyOn(Logger.prototype, 'error')

    const error: unknown = await service.createSession(PARAMS).then(
      () => undefined,
      (rejected: unknown) => rejected
    )

    expect((error as AuthException).getStatus()).toBe(503)
    expectEvent(logged, 'AUTH_STORE_FAILED', { operation: 'session_cleanup', detail: '<error>' })
  })

  // Scenario: the same refusal in best-effort mode. Expected: the login answers, the session stays.
  it('keeps the new session when the store refuses in best-effort mode', async () => {
    const append = jest.fn().mockRejectedValue(new Error('store down'))
    const hooks = { onNewSession: jest.fn() }
    const { service, redis } = build(hooks, ['rt:old-session', CREATED], append, 'best-effort')

    await expect(service.createSession(PARAMS)).resolves.toEqual(expect.any(String))

    expect(redis.eval).not.toHaveBeenCalled()
  })

  const HASH = 'a'.repeat(64)
  const OWNED = { userId: 'user-1', tenantId: 'tenant-1', sessionHash: HASH }

  // Scenario: the owner ends one session, or one of the others, with a healthy store. Expected: one row
  // per call, under the reason `session_revoked`, naming the account and the tenant.
  it.each([
    ['revokeSession', (s: SessionService) => s.revokeSession(OWNED)],
    ['revokeOtherSession', (s: SessionService) => s.revokeOtherSession(OWNED)]
  ])('stores one sessions_revoked row, reason session_revoked, for %s', async (_name, call) => {
    const append = jest.fn().mockResolvedValue(undefined)
    const { service } = build({}, [`rt:${HASH}`], append)

    await call(service)

    expect(rowsOf(append)).toMatchObject([
      {
        type: 'sessions_revoked',
        plane: 'dashboard',
        tenantId: 'tenant-1',
        userId: 'user-1',
        reason: 'session_revoked'
      }
    ])
  })

  // Scenario: the same calls with a refused row. Expected: 503, and the removal the method makes ran
  // before the row was appended (`eval` for a session, the epoch sweep for the others).
  it.each([
    ['revokeSession', (s: SessionService) => s.revokeSession(OWNED), 'eval'],
    ['revokeOtherSession', (s: SessionService) => s.revokeOtherSession(OWNED), 'eval'],
    [
      'revokeAllExceptCurrent',
      (s: SessionService) =>
        s.revokeAllExceptCurrent({
          userId: 'user-1',
          tenantId: 'tenant-1',
          currentSessionHash: HASH
        }),
      'revokeSessionsAndBumpEpoch'
    ]
  ] as const)(
    'answers 503 to %s when its row is refused, after %s ran',
    async (_name, call, ran) => {
      const append = jest.fn().mockRejectedValue(new Error('store down'))
      const { service, redis } = build({}, [`rt:${HASH}`], append)

      const error: unknown = await call(service).then(
        () => undefined,
        (rejected: unknown) => rejected
      )

      expect((error as AuthException).getStatus()).toBe(503)
      const other = ran === 'eval' ? 'revokeSessionsAndBumpEpoch' : 'eval'
      expect(redis[ran]).toHaveBeenCalledTimes(1)
      expect(redis[other]).not.toHaveBeenCalled()
      expect(append).toHaveBeenCalledTimes(1)
      expect(redis[ran].mock.invocationCallOrder[0]).toBeLessThan(
        append.mock.invocationCallOrder[0]!
      )
    }
  )

  // Scenario: an account ends every session but the current one, naming a reason. Expected: one row with
  // that reason, and the default reason when none is named.
  it.each([
    [undefined, 'other_sessions_revoked'],
    ['password_changed', 'password_changed']
  ])('stores one row for revokeAllExceptCurrent with reason %s', async (named, reason) => {
    const append = jest.fn().mockResolvedValue(undefined)
    const { service } = build({}, [`rt:${HASH}`], append)

    await service.revokeAllExceptCurrent({
      userId: 'user-1',
      tenantId: 'tenant-1',
      currentSessionHash: HASH,
      ...(named === undefined ? {} : { reason: named as 'password_changed' })
    })

    expect(rowsOf(append)).toMatchObject([{ type: 'sessions_revoked', userId: 'user-1', reason }])
  })

  // Scenario: the others are revoked with no tenant. Expected: a validation refusal before anything
  // is read or removed in Redis, and no row. Why: a later check could refuse the same tenant, so
  // the assertion is on what never ran.
  it('refuses an empty tenant before it reads or removes anything', async () => {
    const append = jest.fn().mockResolvedValue(undefined)
    const { service, redis } = build({}, [`rt:${HASH}`], append)

    const error: unknown = await service
      .revokeAllExceptCurrent({ userId: 'user-1', tenantId: '', currentSessionHash: HASH })
      .then(
        () => undefined,
        (rejected: unknown) => rejected
      )

    expect(error).toBeInstanceOf(AuthException)
    expect((error as AuthException).getStatus()).toBe(400)
    for (const call of Object.values(redis)) expect(call).not.toHaveBeenCalled()
    expect(append).not.toHaveBeenCalled()
  })

  // Scenario: the tenant and the session hash are both invalid. Expected: the 400 names the tenant,
  // the first guard of the method, and nothing is read or removed in Redis and no row is stored. Why:
  // with a valid hash a later guard refuses the same tenant with the same answer, so only the order
  // of the two guards tells the method's own check from that one.
  it('names the tenant first when the tenant and the session hash are both invalid', async () => {
    const append = jest.fn().mockResolvedValue(undefined)
    const { service, redis } = build({}, [`rt:${HASH}`], append)

    const error: unknown = await service
      .revokeAllExceptCurrent({ userId: 'user-1', tenantId: '', currentSessionHash: 'not-a-hash' })
      .then(
        () => undefined,
        (rejected: unknown) => rejected
      )

    expect(error).toBeInstanceOf(AuthException)
    expect((error as AuthException).getResponse()).toMatchObject({
      error: {
        details: [{ field: 'tenantId', message: 'tenantId is required to name a session index' }]
      }
    })
    for (const call of Object.values(redis)) expect(call).not.toHaveBeenCalled()
    expect(append).not.toHaveBeenCalled()
  })
})
