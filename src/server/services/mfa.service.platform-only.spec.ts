/**
 * MfaService.challengePlatformOnly — the platform challenge entry point.
 *
 * The challenge consumes the temp token, burns the TOTP code, stores a session, stamps the last
 * login and fires the hooks, so the plane has to be decided before any of that: a dashboard token
 * presented where only a platform one is acceptable is refused with nothing spent. Kept apart from
 * `mfa.service.spec.ts` because it is a separate responsibility and that file is already over the
 * size limit.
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
import { settleDefaults, settleMocks } from '../__tests__/settle-mocks'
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
  ...settleMocks(),
  resetFailures: jest.fn()
}
const mockPasswordService = { hash: jest.fn(), compare: jest.fn() }
const mockEmailProvider = {
  sendMfaEnabledNotification: jest.fn(),
  sendMfaDisabledNotification: jest.fn()
}
const mockHooks = { afterLogin: jest.fn() }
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
  sessions: { enabled: true, defaultMaxSessions: 5, evictionStrategy: 'fifo' }
}

/** Every collaborator through which a challenge could spend something. */
const SIDE_EFFECTS: ReadonlyArray<[string, jest.Mock]> = [
  ['brute-force check', mockBruteForce.isLockedOut],
  ['brute-force failure', mockBruteForce.settleFailure],
  ['brute-force success', mockBruteForce.settleSuccess],
  ['brute-force reset', mockBruteForce.resetFailures],
  ['dashboard user read', mockUserRepo.findById],
  ['platform user read', mockPlatformUserRepo.findById],
  ['redis write', mockRedis.set],
  ['redis claim', mockRedis.setIfAbsent],
  ['TOTP anti-replay claim', mockRedis.setnx],
  ['redis delete', mockRedis.del],
  ['temp token consumption', mockTokenManager.consumeMfaTempToken],
  ['dashboard token issue', mockTokenManager.issueTokens],
  ['platform token issue', mockTokenManager.issuePlatformTokens],
  ['session creation', mockSessionService.createSession],
  ['dashboard last login', mockUserRepo.updateLastLogin],
  ['platform last login', mockPlatformUserRepo.updateLastLogin],
  ['afterLogin hook', mockHooks.afterLogin]
]

describe('MfaService.challengePlatformOnly', () => {
  let service: MfaService
  let challengeFlow: MfaChallengeService

  beforeEach(async () => {
    jest.resetAllMocks()
    mockRedis.get.mockResolvedValue(null)
    mockRedis.set.mockResolvedValue(undefined)
    mockRedis.del.mockResolvedValue(true)
    mockRedis.setIfAbsent.mockResolvedValue(true)
    mockRedis.setnx.mockResolvedValue(true)
    mockBruteForce.isLockedOut.mockResolvedValue(false)
    settleDefaults(mockBruteForce)
    mockBruteForce.resetFailures.mockResolvedValue(undefined)
    mockTokenManager.consumeMfaTempToken.mockResolvedValue(true)
    mockPlatformUserRepo.updateLastLogin.mockResolvedValue(undefined)
    mockHooks.afterLogin.mockResolvedValue(undefined)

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
    challengeFlow = module.get(MfaChallengeService)
  })

  // Scenario: the temp token names the dashboard plane, and the code is a valid one. Expected:
  // PLATFORM_AUTH_REQUIRED, with the token read once and not one of the collaborators that spend
  // anything touched. Why: a refusal that arrives after the challenge has run leaves an orphan
  // session, a login stamp, hook calls and a spent token behind it.
  it('should refuse a dashboard-plane temp token with nothing spent', async () => {
    mockTokenManager.verifyMfaTempToken.mockResolvedValue(DASHBOARD_TOKEN)

    await expect(
      service.challengePlatformOnly('dashboard.temp.jwt', '123456', '1.2.3.4', 'ua')
    ).rejects.toMatchObject({
      response: { error: { code: AUTH_ERROR_CODES.PLATFORM_AUTH_REQUIRED } }
    })

    expect(mockTokenManager.verifyMfaTempToken).toHaveBeenCalledTimes(1)
    expect(mockTokenManager.verifyMfaTempToken).toHaveBeenCalledWith('dashboard.temp.jwt')
    for (const [, collaborator] of SIDE_EFFECTS) expect(collaborator).not.toHaveBeenCalled()
  })

  // Scenario: the token does not verify. Expected: the verifier's own error, nothing else.
  it('should propagate a temp token verification error with nothing spent', async () => {
    const error = new AuthException(AUTH_ERROR_CODES.MFA_TEMP_TOKEN_INVALID)
    mockTokenManager.verifyMfaTempToken.mockRejectedValue(error)

    await expect(
      service.challengePlatformOnly('bad.temp.jwt', '123456', '1.2.3.4', 'ua')
    ).rejects.toBe(error)

    for (const [, collaborator] of SIDE_EFFECTS) expect(collaborator).not.toHaveBeenCalled()
  })

  // Scenario: a platform token and a valid code. Expected: the platform result. The token is read
  // twice, once to decide the plane and once by the challenge itself, and the token is consumed
  // exactly once. Why: the plane is a signed claim, so the two reads cannot disagree.
  it('should complete a platform-plane challenge', async () => {
    const { base32 } = generateTotpSecret()
    const code = generateHotp(base32, Math.floor(Date.now() / 1000 / 30))
    mockTokenManager.verifyMfaTempToken.mockResolvedValue(PLATFORM_TOKEN)
    mockPlatformUserRepo.findById.mockResolvedValue({
      ...PLATFORM_ADMIN,
      mfaSecret: encrypt(base32, VALID_ENCRYPTION_KEY)
    })
    mockTokenManager.issuePlatformTokens.mockResolvedValue(PLATFORM_RESULT)

    const result = await service.challengePlatformOnly('platform.temp.jwt', code, '1.2.3.4', 'ua')

    expect(result).toBe(PLATFORM_RESULT)
    expect(mockTokenManager.verifyMfaTempToken).toHaveBeenCalledTimes(2)
    expect(mockTokenManager.verifyMfaTempToken).toHaveBeenNthCalledWith(1, 'platform.temp.jwt')
    expect(mockTokenManager.consumeMfaTempToken).toHaveBeenCalledTimes(1)
    expect(mockTokenManager.consumeMfaTempToken).toHaveBeenCalledWith('jti-platform')
  })

  // Scenario: the token reads as a platform one but the challenge answers with a dashboard-shaped
  // result. Expected: PLATFORM_AUTH_REQUIRED, and nothing of that result is returned. Why: the
  // plane was verified, so the two disagreeing is a fault to refuse, not a result to pass on.
  it('should refuse a dashboard-shaped result for a platform-plane token', async () => {
    mockTokenManager.verifyMfaTempToken.mockResolvedValue(PLATFORM_TOKEN)
    const challenge = jest
      .spyOn(challengeFlow, 'challenge')
      .mockResolvedValue({ user: { id: 'user-1' } } as never)

    await expect(
      service.challengePlatformOnly('platform.temp.jwt', '123456', '1.2.3.4', 'ua')
    ).rejects.toMatchObject({
      response: { error: { code: AUTH_ERROR_CODES.PLATFORM_AUTH_REQUIRED } }
    })

    expect(challenge).toHaveBeenCalledTimes(1)
  })

  // Scenario: a platform-plane temp token reaches the dashboard-only entry point with a valid code.
  // Expected: MFA_TEMP_TOKEN_INVALID with the token read once and nothing spent. Why: the dashboard
  // route would otherwise answer a platform session's tokens in a body.
  it('should refuse a platform-plane temp token on the dashboard-only entry with nothing spent', async () => {
    mockTokenManager.verifyMfaTempToken.mockResolvedValue(PLATFORM_TOKEN)

    await expect(
      service.challengeDashboardOnly('platform.temp.jwt', '123456', '1.2.3.4', 'ua')
    ).rejects.toMatchObject({
      response: { error: { code: AUTH_ERROR_CODES.MFA_TEMP_TOKEN_INVALID } }
    })

    expect(mockTokenManager.verifyMfaTempToken).toHaveBeenCalledTimes(1)
    expect(mockTokenManager.verifyMfaTempToken).toHaveBeenCalledWith('platform.temp.jwt')
    for (const [, collaborator] of SIDE_EFFECTS) expect(collaborator).not.toHaveBeenCalled()
  })

  // Scenario: the token does not verify. Expected: the verifier's own error, nothing spent.
  it('should propagate a verification error on the dashboard-only entry with nothing spent', async () => {
    const error = new AuthException(AUTH_ERROR_CODES.MFA_TEMP_TOKEN_INVALID)
    mockTokenManager.verifyMfaTempToken.mockRejectedValue(error)

    await expect(
      service.challengeDashboardOnly('bad.temp.jwt', '123456', '1.2.3.4', 'ua')
    ).rejects.toBe(error)

    for (const [, collaborator] of SIDE_EFFECTS) expect(collaborator).not.toHaveBeenCalled()
  })

  // Scenario: a dashboard token and the challenge answers a dashboard result. Expected: the result
  // is returned, and the token is read twice, once for the plane and once by the challenge.
  it('should complete a dashboard-plane challenge on the dashboard-only entry', async () => {
    mockTokenManager.verifyMfaTempToken.mockResolvedValue(DASHBOARD_TOKEN)
    const dashboardResult = { user: { id: 'user-1' } }
    const challenge = jest
      .spyOn(challengeFlow, 'challenge')
      .mockResolvedValue(dashboardResult as never)

    const result = await service.challengeDashboardOnly('dash.temp.jwt', '123456', '1.2.3.4', 'ua')

    expect(result).toBe(dashboardResult)
    expect(challenge).toHaveBeenCalledTimes(1)
    expect(mockTokenManager.verifyMfaTempToken).toHaveBeenCalledWith('dash.temp.jwt')
  })

  // Scenario: the token reads as a dashboard one but the challenge answers a platform-shaped
  // result. Expected: MFA_TEMP_TOKEN_INVALID and nothing of that result is returned.
  it('should refuse a platform-shaped result for a dashboard-plane token', async () => {
    mockTokenManager.verifyMfaTempToken.mockResolvedValue(DASHBOARD_TOKEN)
    jest.spyOn(challengeFlow, 'challenge').mockResolvedValue(PLATFORM_RESULT as never)

    await expect(
      service.challengeDashboardOnly('dash.temp.jwt', '123456', '1.2.3.4', 'ua')
    ).rejects.toMatchObject({
      response: { error: { code: AUTH_ERROR_CODES.MFA_TEMP_TOKEN_INVALID } }
    })
  })
  // Scenario: a flow that opens no session asks for the proof. Expected: the sign-in challenge's
  // own check runs for that account, under the configured MFA options.
  it('should hand a proof request to the sign-in challenge flow', async () => {
    const prove = jest.spyOn(challengeFlow, 'proveDashboardCode').mockResolvedValue(undefined)

    await service.proveCode('user-1', 'tenant-1', '123456')

    expect(prove).toHaveBeenCalledWith('user-1', 'tenant-1', '123456', mockOptions.mfa)
  })
})
