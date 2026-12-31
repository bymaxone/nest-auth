/**
 * MfaService.disable and MfaService.resetMfa under `platform.mfa: 'required'`.
 *
 * Layer: unit.
 * Goal: the policy lives in the service, so a host route that calls the exported service gets the
 * same answer as the built-in endpoint. Kept apart from `mfa.service.spec.ts` because that file is
 * already over the size limit.
 */

import { createHash } from 'node:crypto'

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
import { AuthException } from '../errors/auth-exception'
import { AuthRedisService } from '../redis/auth-redis.service'
import { BruteForceService } from './brute-force.service'
import { MFA_COLLABORATORS } from './__tests__/mfa-collaborators'
import { MfaChallengeService } from './mfa-challenge.service'
import { MfaService } from './mfa.service'
import { PasswordService } from './password.service'
import { SessionService } from './session.service'
import { TokenManagerService } from './token-manager.service'
import { hooksRefProvider } from '../__tests__/hooks-ref-of'

/** TEST FIXTURE ONLY: a structurally valid 32-byte AES-256-GCM key, not a credential. */
const VALID_ENCRYPTION_KEY = Buffer.from('nest-auth-test-encryption-key-32').toString('base64')

/** TEST FIXTURE ONLY: not a real JWT secret. */
const JWT_SECRET = 'nest-auth-test-jwt-secret-32chars+'
const HMAC_KEY = createHash('sha256')
  .update(`bymax-auth:hmac-key:v1:${JWT_SECRET}`, 'utf8')
  .digest('hex')

const PLATFORM_ADMIN = {
  id: 'admin-1',
  email: 'admin@platform.com',
  name: 'Platform Admin',
  role: 'super-admin',
  status: 'active',
  lastLoginAt: null,
  createdAt: new Date('2026-01-01'),
  updatedAt: new Date('2026-01-01'),
  passwordHash: 'hash',
  mfaEnabled: true,
  mfaRecoveryCodes: ['$scrypt$hashed$code1']
}

const PLATFORM_RESULT = {
  admin: { id: 'admin-1' },
  accessToken: 'platform.access.jwt',
  rawRefreshToken: 'platform-refresh'
}

const DASHBOARD_TOKEN = {
  userId: 'user-1',
  context: 'dashboard' as const,
  tenantId: 'tenant-1',
  jti: 'jti-dashboard'
}

const PLATFORM_TOKEN = { userId: 'admin-1', context: 'platform' as const, jti: 'jti-platform' }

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
  revokeSessionsAndBumpEpoch: jest.fn(),
  bumpUserTokenEpoch: jest.fn()
}
const mockTokenManager = {
  verifyMfaTempToken: jest.fn(),
  consumeMfaTempToken: jest.fn(),
  issueTokens: jest.fn(),
  issuePlatformTokens: jest.fn()
}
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
const mockHooks = { afterLogin: jest.fn(), afterMfaDisabled: jest.fn() }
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
  sessions: { enabled: true, defaultMaxSessions: 5, evictionStrategy: 'fifo' },
  platform: { mfa: 'required' as 'optional' | 'required' }
}

/** Every collaborator through which a disable could read, spend or remove something. */
const SIDE_EFFECTS: ReadonlyArray<[string, jest.Mock]> = [
  ['platform account read', mockPlatformUserRepo.findById],
  ['dashboard account read', mockUserRepo.findById],
  ['brute-force check', mockBruteForce.isLockedOut],
  ['brute-force failure', mockBruteForce.recordFailure],
  ['TOTP anti-replay claim', mockRedis.setnx],
  ['factor removal', mockPlatformUserRepo.updateMfa],
  ['session end', mockRedis.revokeSessionsAndBumpEpoch],
  ['disabled notice', mockEmailProvider.sendMfaDisabledNotification],
  ['afterMfaDisabled hook', mockHooks.afterMfaDisabled]
]

describe('MfaService under platform.mfa required', () => {
  let service: MfaService

  beforeEach(async () => {
    jest.resetAllMocks()
    mockOptions.platform.mfa = 'required'
    mockRedis.get.mockResolvedValue(null)
    mockRedis.set.mockResolvedValue(undefined)
    mockRedis.del.mockResolvedValue(true)
    mockRedis.setIfAbsent.mockResolvedValue(true)
    mockBruteForce.isLockedOut.mockResolvedValue(false)
    mockPlatformUserRepo.findById.mockResolvedValue(PLATFORM_ADMIN)
    mockPlatformUserRepo.updateMfa.mockResolvedValue(undefined)
    mockRedis.revokeSessionsAndBumpEpoch.mockResolvedValue(undefined)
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
        hooksRefProvider(mockHooks)
      ]
    }).compile()

    service = module.get(MfaService)
  })

  // Scenario: a host route calls the exported service to disable a platform administrator's factor
  // while the platform requires one. Expected: auth.forbidden before anything is read or spent.
  // Why: the policy is the service's, not the built-in controller's, so no route can bypass it.
  it('should refuse disable on the platform plane with nothing read, spent or removed', async () => {
    await expect(
      service.disable('admin-1', '123456', '1.2.3.4', 'ua', 'platform')
    ).rejects.toMatchObject({ response: { error: { code: AUTH_ERROR_CODES.FORBIDDEN } } })

    for (const [, collaborator] of SIDE_EFFECTS) expect(collaborator).not.toHaveBeenCalled()
  })

  // Scenario: the same call on the dashboard plane under the platform's policy. Expected: it
  // reaches the account read. Why: the policy is the platform's, and a dashboard user keeps the
  // self-service exit.
  it('should leave the dashboard plane alone', async () => {
    mockUserRepo.findById.mockResolvedValue(null)

    await expect(
      service.disable('user-1', '123456', '1.2.3.4', 'ua', 'dashboard', 'tenant-1')
    ).rejects.toMatchObject({ response: { error: { code: AUTH_ERROR_CODES.TOKEN_INVALID } } })

    expect(mockUserRepo.findById).toHaveBeenCalledTimes(1)
  })

  // Scenario: platform.mfa is 'optional'. Expected: disable reaches the account read. Why: the
  // refusal exists only while the platform requires a second factor.
  it('should let the platform plane reach the account while the policy is optional', async () => {
    mockOptions.platform.mfa = 'optional'
    mockPlatformUserRepo.findById.mockResolvedValue(null)

    await expect(
      service.disable('admin-1', '123456', '1.2.3.4', 'ua', 'platform')
    ).rejects.toMatchObject({ response: { error: { code: AUTH_ERROR_CODES.TOKEN_INVALID } } })

    expect(mockPlatformUserRepo.findById).toHaveBeenCalledTimes(1)
  })

  // Scenario: an operator resets a platform administrator who lost the factor, under 'required'.
  // Expected: the factor is removed and every session ends. Why: this is the administrative way
  // out for a lost authenticator; the account then has to enrol again to get past the guard.
  it('should still let an operator reset a platform factor', async () => {
    await service.resetMfa('admin-1', 'platform', undefined)

    expect(mockPlatformUserRepo.updateMfa).toHaveBeenCalledTimes(1)
    expect(mockRedis.revokeSessionsAndBumpEpoch).toHaveBeenCalled()
  })
})
