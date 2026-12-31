/**
 * MfaService.setup for an account whose stored "no password" is an empty string.
 *
 * Layer: unit, over the real re-proof service.
 * Goal: the set-password route and the address change read an empty hash as "none", so the MFA
 * enrolment gate reads it the same way on the dashboard plane. The platform plane has no
 * passwordless account, so an empty hash there stays refused. Kept apart from `mfa.service.spec.ts`
 * because that file is already over the size limit.
 */

import { createHash } from 'node:crypto'

import { Test } from '@nestjs/testing'

import {
  BYMAX_AUTH_EMAIL_PROVIDER,
  BYMAX_AUTH_OPTIONS,
  GUARDED_PLATFORM_USER_REPOSITORY,
  GUARDED_USER_REPOSITORY
} from '../bymax-auth.constants'
import { hooksRefProvider } from '../__tests__/hooks-ref-of'
import { settleDefaults, settleMocks } from '../__tests__/settle-mocks'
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

const SID = '11111111-2222-4333-8444-555555555555'
const PASSWORD = 'correct horse battery staple'

const DASHBOARD_ACCOUNT = {
  id: 'user-1',
  email: 'user@example.com',
  name: 'User',
  role: 'MEMBER',
  status: 'ACTIVE',
  tenantId: 'tenant-1',
  emailVerified: true,
  lastLoginAt: null,
  createdAt: new Date('2026-01-01'),
  updatedAt: new Date('2026-01-01'),
  passwordHash: '',
  mfaEnabled: false,
  mfaRecoveryCodes: []
}

const PLATFORM_ACCOUNT = {
  id: 'admin-1',
  email: 'admin@platform.com',
  name: 'Platform Admin',
  role: 'super-admin',
  status: 'active',
  lastLoginAt: null,
  createdAt: new Date('2026-01-01'),
  updatedAt: new Date('2026-01-01'),
  passwordHash: '',
  mfaEnabled: false,
  mfaRecoveryCodes: []
}

const mockUserRepo = { findById: jest.fn(), updateMfa: jest.fn() }
const mockPlatformUserRepo = { findById: jest.fn(), updateMfa: jest.fn() }
const mockRedis = { get: jest.fn(), set: jest.fn(), del: jest.fn(), setIfAbsent: jest.fn() }
const mockPasswordService = { hash: jest.fn(), compare: jest.fn() }
const mockBruteForce = { isLockedOut: jest.fn(), ...settleMocks(), resetFailures: jest.fn() }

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
  sessions: { enabled: true, defaultMaxSessions: 5, evictionStrategy: 'fifo' }
}

/** Answer the recent-authentication marker and nothing else. */
function onlyRecentAuth(present: boolean) {
  return async (key: string) => (present && key.startsWith('ra:') ? '1' : null)
}

describe('MfaService.setup for an account that stores an empty hash', () => {
  let service: MfaService

  beforeEach(async () => {
    jest.resetAllMocks()
    mockRedis.get.mockResolvedValue(null)
    mockRedis.set.mockResolvedValue(undefined)
    mockRedis.del.mockResolvedValue(true)
    mockRedis.setIfAbsent.mockResolvedValue(true)
    mockBruteForce.isLockedOut.mockResolvedValue(false)
    settleDefaults(mockBruteForce)
    mockUserRepo.findById.mockResolvedValue(DASHBOARD_ACCOUNT)
    mockPlatformUserRepo.findById.mockResolvedValue(PLATFORM_ACCOUNT)

    const module = await Test.createTestingModule({
      providers: [
        MfaService,
        ...MFA_COLLABORATORS,
        { provide: BYMAX_AUTH_OPTIONS, useValue: mockOptions },
        { provide: GUARDED_USER_REPOSITORY, useValue: mockUserRepo },
        { provide: GUARDED_PLATFORM_USER_REPOSITORY, useValue: mockPlatformUserRepo },
        { provide: AuthRedisService, useValue: mockRedis },
        { provide: TokenManagerService, useValue: {} },
        { provide: BruteForceService, useValue: mockBruteForce },
        { provide: PasswordService, useValue: mockPasswordService },
        { provide: SessionService, useValue: {} },
        { provide: BYMAX_AUTH_EMAIL_PROVIDER, useValue: {} },
        hooksRefProvider({})
      ]
    }).compile()

    service = module.get(MfaService)
  })

  // Scenario: the account stores an empty string for "no password". Expected: it is proved by a
  // recent sign-in, as an account with a null hash is, and a password is never compared. Why: the
  // set-password route and the address change read the empty string as "none", so the gate must too.
  it('proves the account by its recent sign-in', async () => {
    mockRedis.get.mockImplementation(onlyRecentAuth(true))

    await expect(
      service.setup('user-1', 'dashboard', undefined, 'tenant-1', SID)
    ).resolves.toMatchObject({ secret: expect.any(String) })
    expect(mockPasswordService.compare).not.toHaveBeenCalled()
  })

  it('asks the account for a recent sign-in', async () => {
    mockRedis.get.mockImplementation(onlyRecentAuth(false))

    await expect(
      service.setup('user-1', 'dashboard', undefined, 'tenant-1', SID)
    ).rejects.toMatchObject({
      response: { error: { code: AUTH_ERROR_CODES.REAUTHENTICATION_REQUIRED } }
    })
  })

  // Scenario: a platform administrator whose record holds an empty hash, with a recent sign-in.
  // Expected: refused, and never moved to the recent-sign-in proof. Why: the platform plane has
  // no passwordless account; a hash is mandatory there.
  it('refuses a platform administrator even after a recent sign-in', async () => {
    mockRedis.get.mockImplementation(onlyRecentAuth(true))
    mockPasswordService.compare.mockResolvedValue(false)

    await expect(service.setup('admin-1', 'platform', PASSWORD)).rejects.toMatchObject({
      response: { error: { code: AUTH_ERROR_CODES.INVALID_CREDENTIALS } }
    })
    expect(mockRedis.setIfAbsent).not.toHaveBeenCalled()
  })
})
