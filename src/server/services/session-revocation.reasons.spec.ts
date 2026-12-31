/**
 * @fileoverview What each flow that revokes sessions tells `onSessionsRevoked`.
 *
 * @layer Test
 */

import { Logger } from '@nestjs/common'

import { AuthService } from './auth.service'
import { MfaManagementService } from './mfa-management.service'
import { MfaService } from './mfa.service'
import { PasswordResetService } from './password-reset.service'
import { PlatformAuthService } from './platform-auth.service'
import { SessionService } from './session.service'
import { sha256 } from '../crypto/secure-token'
import type { SessionsRevokedEvent } from '../interfaces/auth-hooks.interface'
import { hooksRefOf } from '../__tests__/hooks-ref-of'

let kept: string
let other: string
const account = { userId: 'u1', tenantId: 't1' }
const onSessionsRevoked = jest.fn<void, [SessionsRevokedEvent]>()
const hooks = { onSessionsRevoked }
const redis = {
  revokeSessionsAndBumpEpoch: jest.fn(),
  bumpUserTokenEpoch: jest.fn(),
  eval: jest.fn(),
  smembers: jest.fn(),
  del: jest.fn(),
  srem: jest.fn(),
  readSessionOwner: jest.fn(),
  sismember: jest.fn()
}

/** Builds a service from positional collaborators the test does not need to type. */
function build<T>(Service: new (...args: never[]) => T, ...args: unknown[]): T {
  return new Service(...(args as never[]))
}

/** The events announced, in order. */
const events = (): SessionsRevokedEvent[] => onSessionsRevoked.mock.calls.map(([event]) => event)

// Hashed before the tests and not at load, so a digest that throws fails the tests below rather than the file.
beforeAll(() => {
  kept = sha256('kept')
  other = sha256('other')
})
beforeEach(() => {
  jest.resetAllMocks()
  redis.eval.mockResolvedValue(1)
  redis.readSessionOwner.mockResolvedValue({})
  redis.sismember.mockResolvedValue(true)
  redis.smembers.mockResolvedValue([`rt:${kept}`, `rt:${other}`])
  jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined)
})
afterEach(() => jest.restoreAllMocks())

describe('SessionService', () => {
  const sessions = (): SessionService =>
    build(SessionService, { hmacKey: 'k', jwt: {} }, {}, hooksRefOf(hooks), redis)
  const target = (): typeof account & { sessionHash: string } => ({
    ...account,
    sessionHash: other
  })
  const revoked = (reason: string, sessionIds: string[]) => ({
    userId: 'u1',
    tenantId: 't1',
    plane: 'dashboard',
    reason,
    sessionIds
  })

  // Scenario: one session revoked directly. Expected: one event naming it.
  it('announces a revoked session', async () => {
    await sessions().revokeSession(target())

    expect(events()).toEqual([revoked('session_revoked', [other])])
  })

  // Scenario: the epoch write of a session that names no family is refused. Expected: nothing is
  // removed or announced, so the call is there to be repeated.
  it('announces nothing when the epoch write is refused', async () => {
    redis.bumpUserTokenEpoch.mockRejectedValue(new Error('refused'))

    await expect(sessions().revokeOtherSession(target())).rejects.toThrow('refused')

    expect(redis.eval).not.toHaveBeenCalled()
    expect(events()).toEqual([])
  })

  // Scenario: every other session revoked, with and without a reason given.
  it('announces the others under the reason given', async () => {
    redis.revokeSessionsAndBumpEpoch.mockResolvedValue({ epoch: 1, revoked: [other] })

    await sessions().revokeAllExceptCurrent({ ...account, currentSessionHash: kept })
    await sessions().revokeAllExceptCurrent({
      ...account,
      currentSessionHash: kept,
      reason: 'password_changed'
    })

    expect(events()).toEqual([
      revoked('other_sessions_revoked', [other]),
      revoked('password_changed', [other])
    ])
  })

  // Scenario: there is no other session. Expected: still announced. Why: the epoch advanced.
  it('announces a sweep that found no other session', async () => {
    redis.smembers.mockResolvedValue([`rt:${kept}`])
    redis.revokeSessionsAndBumpEpoch.mockResolvedValue({ epoch: 1, revoked: [] })

    await sessions().revokeAllExceptCurrent({ ...account, currentSessionHash: kept })

    expect(events()).toEqual([revoked('other_sessions_revoked', [])])
  })

  // Scenario: the script fails. Expected: no event. Why: it writes all or nothing, so there is no
  // partial sweep to announce.
  it('announces nothing when the sweep fails', async () => {
    redis.revokeSessionsAndBumpEpoch.mockRejectedValue(new Error('refused'))

    await expect(
      sessions().revokeAllExceptCurrent({ ...account, currentSessionHash: kept })
    ).rejects.toThrow('refused')

    expect(events()).toEqual([])
  })
})

describe('the flows that end every session', () => {
  const reasons = (): string[] => events().map((event) => event.reason)

  /** An AuthService whose rotation answers for `account`. */
  function auth(user: unknown): AuthService {
    const tokenManager = { reissueTokens: async () => ({ session: account }) }
    const options = { blockedStatuses: ['BANNED'] }
    const repo = { findById: async () => user }
    return build(
      AuthService,
      options,
      repo,
      null,
      hooksRefOf(hooks),
      {},
      tokenManager,
      {},
      redis,
      {},
      {},
      {}
    )
  }

  /** A PlatformAuthService whose rotation answers for administrator `a1`. */
  function platform(admin: unknown): PlatformAuthService {
    const tokenManager = { reissuePlatformTokens: async () => ({ session: { userId: 'a1' } }) }
    const options = { blockedStatuses: ['BANNED'] }
    const repo = { findById: async () => admin }
    return build(PlatformAuthService, repo, {}, tokenManager, {}, redis, options, hooksRefOf(hooks))
  }

  // Scenario: the programmatic call, and a refresh for an account that is gone or blocked.
  // Expected: the first says the sessions were revoked, the others that the account cannot be used.
  it('tells the dashboard reasons apart', async () => {
    await auth(null).revokeAllSessions(account)
    await expect(auth(null).refresh('t', 'ip', 'ua')).rejects.toThrow()
    await expect(auth({ id: 'u1', status: 'BANNED' }).refresh('t', 'ip', 'ua')).rejects.toThrow()

    expect(reasons()).toEqual([
      'all_sessions_revoked',
      'account_unavailable',
      'account_unavailable'
    ])
    expect(events()[0]).toMatchObject({ ...account, plane: 'dashboard' })
  })

  // Scenario: the same three on the platform plane. Expected: the same reasons, no tenant.
  it('tells the platform reasons apart', async () => {
    await platform(null).revokeAllPlatformSessions('a1')
    await expect(platform(null).refresh('t', 'ip', 'ua')).rejects.toThrow()
    await expect(
      platform({ id: 'a1', status: 'BANNED' }).refresh('t', 'ip', 'ua')
    ).rejects.toThrow()

    expect(events()).toStrictEqual(
      ['all_sessions_revoked', 'account_unavailable', 'account_unavailable'].map((reason) => ({
        userId: 'a1',
        plane: 'platform',
        reason
      }))
    )
  })

  // Scenario: a password change with no session to keep, and a completed reset.
  it('names a password change and a password reset', async () => {
    const reset = build(
      PasswordResetService,
      {},
      { updatePassword: async () => undefined, findById: async () => null },
      null,
      hooksRefOf(hooks),
      {},
      { hash: async () => 'hash' },
      redis,
      {},
      {}
    )

    await reset['endOtherSessions']('u1', 't1', undefined)
    await reset['applyPasswordReset'](
      { userId: 'u1', tenantId: 't1', email: 'user@example.com' },
      'new-password',
      { ip: '', userAgent: '' }
    )

    expect(events()).toMatchObject([
      { ...account, plane: 'dashboard', reason: 'password_changed' },
      { ...account, plane: 'dashboard', reason: 'password_reset' }
    ])
  })

  // Scenario: a second factor turned on and off, on each plane. Expected: the tenant is named on
  // the dashboard plane only.
  it('names a second factor turned on and off', async () => {
    const records = { transition: async () => true }
    const enable = build(
      MfaService,
      {},
      {},
      null,
      redis,
      {},
      {},
      {},
      {},
      {},
      {},
      {},
      {},
      hooksRefOf(hooks)
    )
    const disable = build(MfaManagementService, {}, null, redis, {}, records, {}, hooksRefOf(hooks))

    await enable['endSessionsForNewFactor']('u1', 't1', 'dashboard', '', '')
    await enable['endSessionsForNewFactor']('a1', undefined, 'platform', '', '')
    await disable['removeFactor'](
      { userId: 'u1', tenantId: 't1', context: 'dashboard' },
      () => undefined,
      () => Promise.resolve(),
      { ip: '', userAgent: '' }
    )
    await disable['removeFactor'](
      { userId: 'a1', tenantId: undefined, context: 'platform' },
      () => undefined,
      () => Promise.resolve(),
      { ip: '', userAgent: '' }
    )

    expect(events()).toStrictEqual([
      { userId: 'u1', plane: 'dashboard', reason: 'mfa_enabled', tenantId: 't1' },
      { userId: 'a1', plane: 'platform', reason: 'mfa_enabled' },
      { userId: 'u1', plane: 'dashboard', reason: 'mfa_disabled', tenantId: 't1' },
      { userId: 'u1', plane: 'dashboard', reason: 'mfa_disabled', tenantId: 't1' },
      { userId: 'a1', plane: 'platform', reason: 'mfa_disabled' },
      { userId: 'a1', plane: 'platform', reason: 'mfa_disabled' }
    ])
  })

  // Scenario: a removal whose locked transition wrote, and one whose transition found the factor
  // already cleared by another call. Expected: only the first announces, and `onSessionsRevoked`
  // is told of each sweep, two after a write and one otherwise. Why: the announcement is what the
  // owner is told by, so a call that did not clear the factor must not repeat it, while every
  // revocation reaches the hook.
  it.each([
    ['wrote', true, 1, 2],
    ['abandoned', false, 0, 1]
  ] as const)(
    'announces a removal only when the transition %s',
    async (_label, wrote, told, sweeps) => {
      const records = { transition: async () => wrote }
      const disable = build(
        MfaManagementService,
        {},
        null,
        redis,
        {},
        records,
        {},
        hooksRefOf(hooks)
      )
      const announce = jest.fn()
      const record = jest.fn(() => Promise.resolve())

      await disable['removeFactor'](
        { userId: 'u1', tenantId: 't1', context: 'dashboard' },
        announce,
        record,
        { ip: '', userAgent: '' }
      )

      expect(announce).toHaveBeenCalledTimes(told)
      expect(record).toHaveBeenCalledTimes(told)
      expect(events()).toStrictEqual(
        Array.from({ length: sweeps }, () => ({
          userId: 'u1',
          plane: 'dashboard',
          reason: 'mfa_disabled',
          tenantId: 't1'
        }))
      )
    }
  )
})

describe('PlatformAuthService logout', () => {
  /** A service whose refresh session belongs to `a1` and whose blacklist write is refused. */
  function service(removed: boolean, refused = true): PlatformAuthService {
    const store = {
      readSessionOwner: async () => ({ userId: 'a1' }),
      setRevocation: async () => {
        if (refused) throw new Error('refused')
      },
      del: async () => removed,
      srem: async () => 1
    }
    const tokens = { verifyPlatformIgnoringExpiry: () => ({ jti: 'j', exp: 9_999_999_999 }) }
    const options = { hmacKey: 'k', jwt: { accessExpiresIn: '15m' } }
    return build(PlatformAuthService, {}, {}, tokens, {}, store, options, hooksRefOf(hooks))
  }

  // Scenario: the session is deleted and another write is refused. Expected: announced. Without a
  // deleted session there is nothing to announce.
  it.each([
    [true, 1],
    [false, 0]
  ])('announces a removed session once, removed=%s', async (removed, count) => {
    await expect(service(removed).logout('access', 'raw')).rejects.toThrow('refused')

    expect(events()).toHaveLength(count)
  })

  // Scenario: a completed logout, whether or not the delete reports a removed key. Expected: one.
  it.each([true, false])('announces a completed logout once, removed=%s', async (removed) => {
    await service(removed, false).logout('access', 'raw')

    expect(events()).toHaveLength(1)
  })
})
