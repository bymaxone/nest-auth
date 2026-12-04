/**
 * MfaService — removing a second factor survives a store that fails part-way.
 *
 * `disable` and `resetMfa` do three things the owner relies on: they clear the factor, they end
 * every session issued under it, and they tell the owner (the notice and `afterMfaDisabled`). The
 * record lives in the host's repository and the sessions in Redis, so either half can fail alone.
 * A call that failed must leave a retry able to finish ALL of it — the sessions end and the notice
 * and the hook fire, once. A failure that left the factor cleared would make the retry read an
 * account with nothing to remove, so neither of them would ever fire.
 *
 * The repository here is stateful on purpose: a retry reads what the failed call wrote, which is
 * the whole question. Kept apart from `mfa.service.spec.ts` because that file is already over the
 * size limit.
 */

import { createHash } from 'node:crypto'

import { Logger } from '@nestjs/common'
import { Test } from '@nestjs/testing'

import {
  BYMAX_AUTH_EMAIL_PROVIDER,
  BYMAX_AUTH_HOOKS,
  BYMAX_AUTH_OPTIONS,
  GUARDED_PLATFORM_USER_REPOSITORY,
  GUARDED_USER_REPOSITORY
} from '../bymax-auth.constants'
import { encrypt } from '../crypto/aes-gcm'
import { generateHotp, generateTotpSecret } from '../crypto/totp'
import { AUTH_ERROR_CODES } from '../errors/auth-error-codes'
import { AuthRedisService } from '../redis/auth-redis.service'
import { BruteForceService } from './brute-force.service'
import { MFA_COLLABORATORS } from './__tests__/mfa-collaborators'
import { MfaService } from './mfa.service'
import { PasswordService } from './password.service'
import { SessionService } from './session.service'
import { TokenManagerService } from './token-manager.service'

/** TEST FIXTURE ONLY: a structurally valid 32-byte AES-256-GCM key, not a credential. */
const VALID_ENCRYPTION_KEY = Buffer.from('nest-auth-test-encryption-key-32').toString('base64')

/** TEST FIXTURE ONLY: not a real JWT secret. */
const JWT_SECRET = 'nest-auth-test-jwt-secret-32chars+'
const HMAC_KEY = createHash('sha256')
  .update(`bymax-auth:hmac-key:v1:${JWT_SECRET}`, 'utf8')
  .digest('hex')

type Plane = 'dashboard' | 'platform'

const DASHBOARD_BASE = {
  id: 'user-1',
  email: 'user@example.com',
  name: 'Test User',
  role: 'member',
  status: 'active',
  tenantId: 'tenant-1',
  emailVerified: true,
  lastLoginAt: null,
  createdAt: new Date('2026-01-01'),
  passwordHash: 'hash'
}

const PLATFORM_BASE = {
  id: 'admin-1',
  email: 'admin@platform.com',
  name: 'Platform Admin',
  role: 'super-admin',
  status: 'active',
  lastLoginAt: null,
  createdAt: new Date('2026-01-01'),
  updatedAt: new Date('2026-01-01'),
  passwordHash: 'hash'
}

const mockUserRepo = { findById: jest.fn(), updateMfa: jest.fn(), updateLastLogin: jest.fn() }
const mockPlatformUserRepo = {
  findById: jest.fn(),
  updateMfa: jest.fn(),
  updateLastLogin: jest.fn()
}

const mockRedis = {
  get: jest.fn(),
  set: jest.fn(),
  del: jest.fn(),
  getdel: jest.fn(),
  setnx: jest.fn(),
  sadd: jest.fn(),
  srem: jest.fn(),
  expire: jest.fn(),
  setIfAbsent: jest.fn(),
  eval: jest.fn(),
  invalidateUserSessions: jest.fn(),
  bumpUserTokenEpoch: jest.fn()
}

const mockTokenManager = { issueTokens: jest.fn(), issuePlatformTokens: jest.fn() }
const mockBruteForce = {
  isLockedOut: jest.fn(),
  recordFailure: jest.fn(),
  resetFailures: jest.fn()
}
const mockPasswordService = { hash: jest.fn(), compare: jest.fn() }
const mockEmailProvider = {
  sendMfaEnabledNotification: jest.fn(),
  sendMfaDisabledNotification: jest.fn()
}
const mockHooks = {
  afterMfaEnabled: jest.fn(),
  afterMfaDisabled: jest.fn(),
  afterMfaRecoveryCodesRegenerated: jest.fn(),
  onSessionsRevoked: jest.fn()
}
const mockSessionService = { createSession: jest.fn(), revokeSession: jest.fn() }

const mockOptions = {
  jwt: { secret: JWT_SECRET },
  hmacKey: HMAC_KEY,
  previousHmacKeys: [],
  blockedStatuses: ['BANNED', 'INACTIVE', 'SUSPENDED'],
  mfa: {
    encryptionKey: VALID_ENCRYPTION_KEY,
    issuer: 'TestApp',
    totpWindow: 1,
    recoveryCodeCount: 2
  },
  sessions: { enabled: false, defaultMaxSessions: 5, evictionStrategy: 'fifo' }
}

/** The repository for a plane, and the id and tenant argument the service is called with. */
function planeInputs(plane: Plane) {
  return plane === 'dashboard'
    ? { repo: mockUserRepo, userId: 'user-1', tenantId: 'tenant-1' as string | undefined }
    : { repo: mockPlatformUserRepo, userId: 'admin-1', tenantId: undefined }
}

/**
 * Gives the plane's repository one enrolled record that `updateMfa` really rewrites, so a later
 * read sees what an earlier call wrote.
 *
 * @returns The live record, for the assertions on what the store holds at the end.
 */
function storedAccount(plane: Plane, encryptedSecret: string): Record<string, unknown> {
  const { repo } = planeInputs(plane)
  const record: Record<string, unknown> = {
    ...(plane === 'dashboard' ? DASHBOARD_BASE : PLATFORM_BASE),
    mfaEnabled: true,
    mfaSecret: encryptedSecret,
    mfaRecoveryCodes: ['$scrypt$hashed$code1']
  }
  repo.findById.mockImplementation(() => Promise.resolve({ ...record }))
  // The two contracts differ: the platform write is `(id, data)`, the dashboard one a single
  // `{ id, tenantId, data }`.
  repo.updateMfa.mockImplementation((first: unknown, second?: unknown) => {
    const write = plane === 'platform' ? second : (first as { data: unknown }).data
    Object.assign(record, write as Record<string, unknown>)
    return Promise.resolve()
  })
  return record
}

/** Lets the detached notice and hook run. */
async function settleDetached(): Promise<void> {
  await new Promise((resolve) => setImmediate(resolve))
}

/** The store refusals a removal can meet after the factor has been read, one per row. */
const FAILURES = [
  ['the session deletion', () => mockRedis.invalidateUserSessions],
  ['the token-epoch bump', () => mockRedis.bumpUserTokenEpoch],
  ['the record write', (plane: Plane) => planeInputs(plane).repo.updateMfa]
] as const

const PLANES = ['dashboard', 'platform'] as const

describe('MfaService — a removal retried after a store failure', () => {
  let service: MfaService

  beforeEach(async () => {
    jest.resetAllMocks()
    jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined)
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined)
    jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined)

    mockRedis.get.mockResolvedValue(null)
    mockRedis.set.mockResolvedValue(undefined)
    mockRedis.del.mockResolvedValue(true)
    mockRedis.setnx.mockResolvedValue(true)
    mockRedis.expire.mockResolvedValue(undefined)
    mockRedis.setIfAbsent.mockResolvedValue(true)
    mockRedis.eval.mockResolvedValue(1)
    mockRedis.invalidateUserSessions.mockResolvedValue(undefined)
    mockRedis.bumpUserTokenEpoch.mockResolvedValue(1)
    mockBruteForce.isLockedOut.mockResolvedValue(false)
    mockBruteForce.recordFailure.mockResolvedValue(undefined)
    mockBruteForce.resetFailures.mockResolvedValue(undefined)
    mockEmailProvider.sendMfaDisabledNotification.mockResolvedValue(undefined)
    mockHooks.afterMfaDisabled.mockResolvedValue(undefined)

    const module = await Test.createTestingModule({
      providers: [
        MfaService,
        ...MFA_COLLABORATORS,
        { provide: BYMAX_AUTH_OPTIONS, useValue: mockOptions },
        { provide: GUARDED_USER_REPOSITORY, useValue: mockUserRepo },
        { provide: GUARDED_PLATFORM_USER_REPOSITORY, useValue: mockPlatformUserRepo },
        { provide: AuthRedisService, useValue: mockRedis },
        { provide: TokenManagerService, useValue: mockTokenManager },
        { provide: BruteForceService, useValue: mockBruteForce },
        { provide: PasswordService, useValue: mockPasswordService },
        { provide: SessionService, useValue: mockSessionService },
        { provide: BYMAX_AUTH_EMAIL_PROVIDER, useValue: mockEmailProvider },
        { provide: BYMAX_AUTH_HOOKS, useValue: mockHooks }
      ]
    }).compile()

    service = module.get(MfaService)
  })

  afterEach(() => {
    jest.restoreAllMocks()
  })

  /** A TOTP secret and a code that is valid for it right now. */
  function totpFixture(): { code: string; encryptedSecret: string } {
    const { base32 } = generateTotpSecret()
    return {
      code: generateHotp(base32, Math.floor(Date.now() / 1000 / 30)),
      encryptedSecret: encrypt(base32, VALID_ENCRYPTION_KEY)
    }
  }

  /** What a completed removal leaves behind, however many calls it took. */
  function expectRemovalCompleted(record: Record<string, unknown>): void {
    expect(record['mfaEnabled']).toBe(false)
    expect(record['mfaSecret']).toBeNull()
    expect(record['mfaRecoveryCodes']).toBeNull()
    expect(mockEmailProvider.sendMfaDisabledNotification).toHaveBeenCalledTimes(1)
    expect(mockHooks.afterMfaDisabled).toHaveBeenCalledTimes(1)
    // The successful attempt ended the sessions and advanced the epoch; the last call of each is
    // the one that went through.
    expect(mockRedis.invalidateUserSessions).toHaveBeenCalled()
    expect(mockRedis.bumpUserTokenEpoch).toHaveBeenCalled()
  }

  /** What a failed attempt must leave behind: the factor intact, the owner not yet told. */
  async function expectNothingAnnounced(record: Record<string, unknown>): Promise<void> {
    await settleDetached()
    expect(record['mfaEnabled']).toBe(true)
    expect(mockEmailProvider.sendMfaDisabledNotification).not.toHaveBeenCalled()
    expect(mockHooks.afterMfaDisabled).not.toHaveBeenCalled()
  }

  describe.each(PLANES)('on the %s plane', (plane) => {
    // Scenario: an administrator's reset meets a store that refuses once, then works. Expected:
    // the failed call reports the failure and leaves the factor in place; the repeat ends the
    // sessions, clears the factor, and the notice and the hook fire exactly once. Why: a repeat
    // that found the factor already gone would end the sessions and tell no one, so the owner
    // would never learn the factor was removed — the notice is what makes a support-desk
    // takeover detectable.
    it.each(FAILURES)('resetMfa completes on a retry after %s fails', async (_label, failing) => {
      const { userId, tenantId } = planeInputs(plane)
      const record = storedAccount(plane, 'PLACEHOLDER_ENCRYPTED_SECRET')
      failing(plane).mockRejectedValueOnce(new Error('store unavailable'))

      await expect(service.resetMfa(userId, plane, tenantId)).rejects.toThrow('store unavailable')
      await expectNothingAnnounced(record)

      await expect(service.resetMfa(userId, plane, tenantId)).resolves.toBeUndefined()
      await settleDetached()

      expectRemovalCompleted(record)
    })

    // Scenario: the owner disables MFA and the store refuses once. Expected: the same, with the
    // code sent again on the repeat. Why: a repeat that found the factor gone would be refused with
    // MFA_NOT_ENABLED, so the owner's own request would end with sessions alive and no notice.
    it.each(FAILURES)('disable completes on a retry after %s fails', async (_label, failing) => {
      const { userId, tenantId } = planeInputs(plane)
      const { code, encryptedSecret } = totpFixture()
      const record = storedAccount(plane, encryptedSecret)
      failing(plane).mockRejectedValueOnce(new Error('store unavailable'))

      await expect(
        service.disable(userId, code, '1.2.3.4', 'Browser', plane, tenantId)
      ).rejects.toThrow('store unavailable')
      await expectNothingAnnounced(record)

      await expect(
        service.disable(userId, code, '1.2.3.4', 'Browser', plane, tenantId)
      ).resolves.toBeUndefined()
      await settleDetached()

      expectRemovalCompleted(record)
    })
  })

  describe.each(PLANES)(
    'on the %s plane, with a sign-in or a second removal in flight',
    (plane) => {
      /** Both entry points, as the call each one makes for the account of the plane. */
      const removals = (code: string): ReadonlyArray<readonly [string, () => Promise<void>]> => {
        const { userId, tenantId } = planeInputs(plane)
        return [
          ['resetMfa', (): Promise<void> => service.resetMfa(userId, plane, tenantId)],
          [
            'disable',
            (): Promise<void> =>
              service.disable(userId, code, '1.2.3.4', 'Browser', plane, tenantId)
          ]
        ]
      }

      // Scenario: the owner (or whoever holds the factor) completes a sign-in after the sessions
      // ended and before the factor is cleared. The token is issued under the factor still enabled,
      // at the epoch the first sweep left. Expected: when the call returns no session is live and no
      // access token is valid at the current epoch. Why: nothing else ends that session, so a removal
      // that swept only once would leave a login that outlived the factor's removal.
      it.each([0, 1])('ends a sign-in made between the sweep and the clear (%#)', async (which) => {
        const { code, encryptedSecret } = totpFixture()
        const record = storedAccount(plane, encryptedSecret)
        const { repo } = planeInputs(plane)
        let epoch = 0
        const liveSessions = new Set<string>()
        const liveTokenEpochs: number[] = []
        mockRedis.invalidateUserSessions.mockImplementation(() => {
          liveSessions.clear()
          return Promise.resolve()
        })
        mockRedis.bumpUserTokenEpoch.mockImplementation(() => Promise.resolve(++epoch))
        const write = repo.updateMfa.getMockImplementation() as (
          ...args: unknown[]
        ) => Promise<void>
        repo.updateMfa.mockImplementation((...args: unknown[]) => {
          liveSessions.add('late-session')
          liveTokenEpochs.push(epoch)
          return write(...args)
        })

        const [, call] = removals(code)[which] as readonly [string, () => Promise<void>]
        await call()

        expect(record['mfaEnabled']).toBe(false)
        expect([...liveSessions]).toEqual([])
        expect(liveTokenEpochs.filter((issuedAt) => issuedAt === epoch)).toEqual([])
      })

      // Scenario: two removals of one account overlap; the second read the factor as enabled before
      // the first finished, and its locked re-read finds it gone. Expected: one notice and one hook
      // in all. Why: the owner is told once of one removal, and a duplicate reads as two separate
      // events to anyone alerting on it.
      it.each([0, 1])('tells the owner once when two removals overlap (%#)', async (which) => {
        const { code, encryptedSecret } = totpFixture()
        const record = storedAccount(plane, encryptedSecret)
        const { repo } = planeInputs(plane)
        const enabledCopy = { ...record }
        const [, call] = removals(code)[which] as readonly [string, () => Promise<void>]

        await call()
        repo.findById.mockResolvedValueOnce({ ...enabledCopy })
        await call()
        await settleDetached()

        expect(mockEmailProvider.sendMfaDisabledNotification).toHaveBeenCalledTimes(1)
        expect(mockHooks.afterMfaDisabled).toHaveBeenCalledTimes(1)
      })

      // Scenario: the sweep after the clear is the call the store refuses. Expected: the call fails,
      // the factor is off, and the owner and the host were already told once. Why: the notice goes
      // out before that sweep, so a refusal of it cannot lose the notice; announcing after it would
      // leave the owner uninformed of a removal that happened.
      it.each([0, 1])(
        'has told the owner when the sweep after the clear is refused (%#)',
        async (which) => {
          const { code, encryptedSecret } = totpFixture()
          const record = storedAccount(plane, encryptedSecret)
          mockRedis.invalidateUserSessions
            .mockResolvedValueOnce(undefined)
            .mockRejectedValueOnce(new Error('store unavailable'))
          const [, call] = removals(code)[which] as readonly [string, () => Promise<void>]

          await expect(call()).rejects.toThrow('store unavailable')
          await settleDetached()

          expect(record['mfaEnabled']).toBe(false)
          expect(mockEmailProvider.sendMfaDisabledNotification).toHaveBeenCalledTimes(1)
          expect(mockHooks.afterMfaDisabled).toHaveBeenCalledTimes(1)
        }
      )

      // Scenario: another MFA transition holds the account's lock when the removal reaches it.
      // Expected: the call fails with MFA_STATE_CONFLICT, the factor stays, nothing is announced, and
      // the repeat once the lock is free removes the factor and tells the owner once. Why: the
      // sessions end before the lock is taken, so a refused lock must leave the removal repeatable
      // rather than half done; it does end the sessions, which is the price of that order.
      it.each([0, 1])('is repeatable after the lock is refused (%#)', async (which) => {
        const { code, encryptedSecret } = totpFixture()
        const record = storedAccount(plane, encryptedSecret)
        mockRedis.setIfAbsent.mockImplementation((key: string) =>
          Promise.resolve(!key.startsWith('mfalock:'))
        )
        const [, call] = removals(code)[which] as readonly [string, () => Promise<void>]

        await expect(call()).rejects.toMatchObject({
          response: { error: { code: AUTH_ERROR_CODES.MFA_STATE_CONFLICT } }
        })
        await expectNothingAnnounced(record)
        expect(mockRedis.invalidateUserSessions).toHaveBeenCalledTimes(1)

        mockRedis.setIfAbsent.mockResolvedValue(true)
        await call()
        await settleDetached()

        expectRemovalCompleted(record)
      })
    }
  )

  // Scenario: a removal with nothing failing. Expected: the sessions end before the record is
  // cleared. Why: that order is what keeps the factor in place whenever ending them fails, and so
  // what lets a retry finish the job; a later refactor that moved the clear first would bring back
  // the lost notice without any other test noticing.
  it.each([
    ['resetMfa', (): Promise<void> => service.resetMfa('user-1', 'dashboard', 'tenant-1')],
    [
      'disable',
      (code: string): Promise<void> =>
        service.disable('user-1', code, '1.2.3.4', 'Browser', 'dashboard', 'tenant-1')
    ]
  ] as const)('%s ends the sessions before it clears the factor', async (_name, call) => {
    const { code, encryptedSecret } = totpFixture()
    storedAccount('dashboard', encryptedSecret)

    await call(code)

    const [ended] = mockRedis.invalidateUserSessions.mock.invocationCallOrder
    const [bumped] = mockRedis.bumpUserTokenEpoch.mock.invocationCallOrder
    const [cleared] = mockUserRepo.updateMfa.mock.invocationCallOrder
    expect(ended).toBeLessThan(cleared as number)
    expect(bumped).toBeLessThan(cleared as number)
  })
})
