/**
 * @fileoverview A completed MFA challenge records one `login` through `mfa` on its own plane, after the
 * claims that prove it and before the session opens, and a refused append in required mode leaves no
 * session behind.
 *
 * @layer Test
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
import { AuthException } from '../errors/auth-exception'
import { markedPlane } from '../observability/observed-outcome'
import { AuthRedisService } from '../redis/auth-redis.service'
import { AuthEventsRecorder } from './auth-events.recorder'
import { BruteForceService } from './brute-force.service'
import { MFA_COLLABORATORS } from './__tests__/mfa-collaborators'
import { MfaService } from './mfa.service'
import { PasswordService } from './password.service'
import { SessionService } from './session.service'
import { TokenManagerService } from './token-manager.service'
import { settleDefaults, settleMocks } from '../__tests__/settle-mocks'
import { hooksRefProvider } from '../__tests__/hooks-ref-of'

/** TEST FIXTURE ONLY: a structurally valid 32-byte AES-256-GCM key, not a credential. */
const VALID_ENCRYPTION_KEY = Buffer.from('nest-auth-test-encryption-key-32').toString('base64')
const JWT_SECRET = 'nest-auth-test-jwt-secret-32chars+'
const HMAC_KEY = createHash('sha256')
  .update(`bymax-auth:hmac-key:v1:${JWT_SECRET}`, 'utf8')
  .digest('hex')

const TOKENS = {
  dashboard: {
    userId: 'user-1',
    context: 'dashboard' as const,
    tenantId: 'tenant-1',
    jti: 'jti-d'
  },
  platform: { userId: 'admin-1', context: 'platform' as const, jti: 'jti-p' }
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
  revokeSessionsAndBumpEpoch: jest.fn(),
  bumpUserTokenEpoch: jest.fn()
}
const mockTokenManager = {
  verifyMfaTempToken: jest.fn(),
  consumeMfaTempToken: jest.fn(),
  issueTokens: jest.fn(),
  issuePlatformTokens: jest.fn()
}
const mockSessions = { createSession: jest.fn(), revokeSession: jest.fn() }
const mockBruteForce = {
  isLockedOut: jest.fn(),
  resetFailures: jest.fn(),
  ...settleMocks()
}
const mockOptions = {
  tenants: { mode: 'off' },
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

/** The error a challenge rejects with. */
async function refusalOf(call: Promise<unknown>): Promise<AuthException> {
  const error: unknown = await call.then(
    () => undefined,
    (rejected: unknown) => rejected
  )
  if (!(error instanceof AuthException)) throw new Error('expected an AuthException')
  return error
}

/** The code an exception answers with. */
function codeOf(error: AuthException): unknown {
  return (error.getResponse() as { error: { code: string } }).error.code
}

describe('MfaService.challenge — the login and failure records', () => {
  let service: MfaService
  const settleEvent = jest.fn()

  beforeEach(async () => {
    jest.resetAllMocks()
    mockRedis.get.mockResolvedValue(null)
    mockRedis.set.mockResolvedValue(undefined)
    mockRedis.del.mockResolvedValue(true)
    mockRedis.setIfAbsent.mockResolvedValue(true)
    mockRedis.setnx.mockResolvedValue(true)
    mockBruteForce.isLockedOut.mockResolvedValue(false)
    settleDefaults(mockBruteForce)
    mockTokenManager.consumeMfaTempToken.mockResolvedValue(true)
    settleEvent.mockResolvedValue(undefined)
    mockTokenManager.issueTokens.mockResolvedValue({ rawRefreshToken: 'r', accessToken: 'a' })
    mockTokenManager.issuePlatformTokens.mockResolvedValue({
      rawRefreshToken: 'r',
      accessToken: 'a'
    })

    service = await compile({ settle: settleEvent })
  })

  /** The service with `recorder` as the event recorder, or none when it is `null`. */
  async function compile(recorder: unknown): Promise<MfaService> {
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
        { provide: PasswordService, useValue: { hash: jest.fn(), compare: jest.fn() } },
        { provide: SessionService, useValue: mockSessions },
        { provide: BYMAX_AUTH_EMAIL_PROVIDER, useValue: {} },
        hooksRefProvider({}),
        { provide: AuthEventsRecorder, useValue: recorder }
      ]
    }).compile()
    return module.get(MfaService)
  }

  /** Arranges the account of the plane, with a TOTP secret the submitted code will not match. */
  function arrange(
    plane: 'dashboard' | 'platform',
    base32 = generateTotpSecret().base32,
    email: string | null = 'A@Example.com'
  ): void {
    const account = {
      id: plane === 'dashboard' ? 'user-1' : 'admin-1',
      ...(plane === 'dashboard' ? { tenantId: 'tenant-1' } : {}),
      email,
      name: 'A',
      role: 'member',
      status: 'active',
      mfaEnabled: true,
      mfaSecret: encrypt(base32, VALID_ENCRYPTION_KEY),
      mfaRecoveryCodes: [],
      passwordHash: 'hash',
      lastLoginAt: null,
      createdAt: new Date('2026-01-01'),
      updatedAt: new Date('2026-01-01')
    }
    mockTokenManager.verifyMfaTempToken.mockResolvedValue(TOKENS[plane])
    ;(plane === 'dashboard' ? mockUserRepo : mockPlatformUserRepo).findById.mockResolvedValue(
      account
    )
  }

  /** A valid TOTP code for the arranged secret. */
  function validCode(base32: string): string {
    return generateHotp(base32, Math.floor(Date.now() / 1000 / 30))
  }

  // Scenario: a valid code on each plane. Expected: one login record via mfa with the plane's tenant, the
  // address as the account holds it (the recorder normalizes it) and the request's address and agent.
  it.each([
    ['dashboard', 'tenant-1', 'user-1'],
    ['platform', '', 'admin-1']
  ] as const)('records one mfa login on %s', async (plane, tenantId, userId) => {
    const { base32 } = generateTotpSecret()
    arrange(plane, base32)

    await service.challenge('temp.jwt', validCode(base32), '1.2.3.4', 'ua')

    expect(settleEvent).toHaveBeenCalledTimes(1)
    expect(settleEvent).toHaveBeenCalledWith({
      type: 'login',
      plane,
      tenantId,
      userId,
      via: 'mfa',
      email: 'A@Example.com',
      ip: '1.2.3.4',
      userAgent: 'ua'
    })
  })

  // Scenario: a wrong code on each plane. Expected: one mfa_challenge_failed for the account and no
  // login, so a sign-in that never happened leaves no login row.
  it.each([
    ['dashboard', 'tenant-1', 'user-1'],
    ['platform', '', 'admin-1']
  ] as const)(
    'records one mfa_challenge_failed and no login on %s',
    async (plane, tenantId, userId) => {
      arrange(plane)

      await refusalOf(service.challenge('temp.jwt', '000000', '1.2.3.4', 'ua'))

      expect(settleEvent.mock.calls.map((call) => call[0] as unknown)).toEqual([
        {
          type: 'mfa_challenge_failed',
          plane,
          tenantId,
          userId,
          email: 'A@Example.com',
          ip: '1.2.3.4',
          userAgent: 'ua'
        }
      ])
      expect(mockTokenManager.issueTokens).not.toHaveBeenCalled()
    }
  )

  // Scenario: required mode refuses the append of a failed challenge. Expected: the failure was
  // already counted, no session opens, the invalid-code line was logged, and the caller gets
  // service_unavailable in place of the invalid-code refusal.
  it('counts and logs a wrong code before the store refuses its append', async () => {
    arrange('dashboard')
    settleEvent.mockRejectedValue(new AuthException(AUTH_ERROR_CODES.SERVICE_UNAVAILABLE))
    const logged = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined)

    const error = await refusalOf(service.challenge('temp.jwt', '000000', 'ip', 'ua'))

    expect(codeOf(error)).toBe(AUTH_ERROR_CODES.SERVICE_UNAVAILABLE)
    expect(mockBruteForce.settleFailure).toHaveBeenCalledTimes(1)
    expect(logged).toHaveBeenCalledWith(expect.objectContaining({ event: 'AUTH_MFA_CODE_INVALID' }))
    expect(mockTokenManager.issueTokens).not.toHaveBeenCalled()
  })

  // Scenario: the account is locked out of the challenge. Expected: the attempt is refused before
  // the code is read, so nothing is recorded.
  it('records nothing for a locked-out challenge', async () => {
    arrange('dashboard')
    mockBruteForce.isLockedOut.mockResolvedValue(true)

    const error = await refusalOf(service.challenge('temp.jwt', '000000', 'ip', 'ua'))

    expect(codeOf(error)).toBe(AUTH_ERROR_CODES.ACCOUNT_LOCKED)
    expect(settleEvent).not.toHaveBeenCalled()
  })

  // Scenario: a code that passes but the store refuses the append, as required mode does. Expected: the
  // refusal reaches the caller and no session was issued.
  it('opens no session when the append is refused', async () => {
    const { base32 } = generateTotpSecret()
    arrange('dashboard', base32)
    settleEvent.mockRejectedValue(new AuthException(AUTH_ERROR_CODES.SERVICE_UNAVAILABLE))

    const error = await refusalOf(service.challenge('temp.jwt', validCode(base32), 'ip', 'ua'))

    expect(codeOf(error)).toBe(AUTH_ERROR_CODES.SERVICE_UNAVAILABLE)
    expect(mockTokenManager.issueTokens).not.toHaveBeenCalled()
  })

  // Scenario: the account has no stored address, which the repository contract allows. Expected: the
  // challenge completes, and the login is recorded with no address.
  it('records the login of an account with no address, with email null', async () => {
    const { base32 } = generateTotpSecret()
    arrange('dashboard', base32, null)

    await service.challenge('temp.jwt', validCode(base32), '1.2.3.4', 'ua')

    expect(settleEvent).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'login', email: null })
    )
    expect(mockTokenManager.issueTokens).toHaveBeenCalledTimes(1)
  })

  // Scenario: the same account and no recorder at all. Expected: the challenge completes and the
  // temp token and the recovery code the sign-in spent are not wasted on a TypeError.
  it('completes the challenge of an account with no address when nothing records', async () => {
    const { base32 } = generateTotpSecret()
    arrange('dashboard', base32, null)
    service = await compile(null)

    await service.challenge('temp.jwt', validCode(base32), '1.2.3.4', 'ua')

    expect(settleEvent).not.toHaveBeenCalled()
    expect(mockTokenManager.issueTokens).toHaveBeenCalledTimes(1)
  })

  // Scenario: the session store answers 503 for a valid code, because the row of an eviction was refused.
  // Expected: the challenge raises that 503 and the caller gets no tokens.
  it('raises the 503 of a refused session instead of returning tokens', async () => {
    const { base32 } = generateTotpSecret()
    arrange('dashboard', base32)
    const refusal = new AuthException(AUTH_ERROR_CODES.SERVICE_UNAVAILABLE)
    mockSessions.createSession.mockRejectedValue(refusal)

    await expect(service.challenge('temp.jwt', validCode(base32), '1.2.3.4', 'ua')).rejects.toBe(
      refusal
    )

    expect(mockSessions.createSession).toHaveBeenCalledTimes(1)
  })
})
