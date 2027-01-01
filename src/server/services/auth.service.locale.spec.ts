/**
 * @fileoverview The verification code mail carries the account's language when the host's
 * repository can name one, and carries nothing extra when it cannot.
 *
 * @layer Service
 */

import { Test } from '@nestjs/testing'
import type { Request } from 'express'

import {
  BYMAX_AUTH_EMAIL_PROVIDER,
  BYMAX_AUTH_HOOKS,
  BYMAX_AUTH_OPTIONS,
  GUARDED_USER_REPOSITORY
} from '../bymax-auth.constants'
import { AuthRedisService } from '../redis/auth-redis.service'
import { AccountStatusService } from './account-status.service'
import { AuthService } from './auth.service'
import { BruteForceService } from './brute-force.service'
import { OtpService } from './otp.service'
import { PasswordService } from './password.service'
import { SessionService } from './session.service'
import { TokenManagerService } from './token-manager.service'
import { hooksRefProvider } from '../__tests__/hooks-ref-of'

jest.mock('../utils/sleep', () => ({ sleep: jest.fn().mockResolvedValue(undefined) }))

const USER = {
  id: 'user-1',
  email: 'user@example.com',
  name: 'Test User',
  passwordHash: 'scrypt:salt:hash',
  role: 'member',
  status: 'active',
  tenantId: 'tenant-1',
  emailVerified: false,
  mfaEnabled: false,
  lastLoginAt: null,
  createdAt: new Date('2026-01-01')
}

const OPTIONS = {
  tenants: { mode: 'off' },
  jwt: { secret: 'test-jwt-secret-for-hmac-that-is-at-least-32-chars-long' },
  hmacKey: 'a'.repeat(64),
  previousHmacKeys: [],
  emailVerification: { required: true, otpTtlSeconds: 600 },
  blockedStatuses: ['BANNED', 'INACTIVE', 'SUSPENDED'],
  bruteForce: { maxAttempts: 5, windowSeconds: 900 },
  sessions: { enabled: false, defaultMaxSessions: 5, evictionStrategy: 'fifo' }
}

const REQ = { ip: '1.2.3.4', headers: { 'user-agent': 'TestBrowser' } } as Request

/** Lets the detached send run to completion before an assertion reads the provider. */
const flush = async (): Promise<void> => {
  await new Promise((resolve) => setImmediate(resolve))
  await new Promise((resolve) => setImmediate(resolve))
}

describe('AuthService verification mail language', () => {
  const userRepo: {
    findByEmail: jest.Mock
    findById: jest.Mock
    create: jest.Mock
    getLocale?: jest.Mock
  } = {
    findByEmail: jest.fn(),
    findById: jest.fn(),
    create: jest.fn()
  }
  const emailProvider = { sendEmailVerificationOtp: jest.fn() }
  const otpService = { generate: jest.fn(), store: jest.fn(), verify: jest.fn() }
  const redis = { setnx: jest.fn(), get: jest.fn(), set: jest.fn(), del: jest.fn() }
  const passwordService = {
    hash: jest.fn(),
    assertAcceptable: jest.fn(),
    assertNotCompromised: jest.fn(),
    assertLongEnough: jest.fn()
  }
  const tokenManager = { issueTokens: jest.fn(), readEpoch: jest.fn() }
  const hooks = {
    beforeRegister: jest.fn(),
    afterRegister: jest.fn()
  }

  async function build(): Promise<AuthService> {
    const module = await Test.createTestingModule({
      providers: [
        AuthService,
        { provide: BYMAX_AUTH_OPTIONS, useValue: OPTIONS },
        { provide: GUARDED_USER_REPOSITORY, useValue: userRepo },
        { provide: BYMAX_AUTH_EMAIL_PROVIDER, useValue: emailProvider },
        hooksRefProvider(hooks),
        { provide: PasswordService, useValue: passwordService },
        { provide: TokenManagerService, useValue: tokenManager },
        { provide: BruteForceService, useValue: {} },
        { provide: AuthRedisService, useValue: redis },
        { provide: OtpService, useValue: otpService },
        { provide: SessionService, useValue: {} },
        { provide: AccountStatusService, useValue: { invalidate: jest.fn() } }
      ]
    }).compile()
    return module.get(AuthService)
  }

  beforeEach(() => {
    jest.resetAllMocks()
    delete userRepo.getLocale
    hooks.beforeRegister.mockResolvedValue({ allowed: true })
    hooks.afterRegister.mockResolvedValue(undefined)
    userRepo.findByEmail.mockResolvedValue(null)
    userRepo.create.mockResolvedValue(USER)
    passwordService.hash.mockResolvedValue('scrypt:salt:hash')
    passwordService.assertAcceptable.mockResolvedValue(undefined)
    passwordService.assertNotCompromised.mockResolvedValue(undefined)
    tokenManager.issueTokens.mockResolvedValue({
      user: USER,
      accessToken: 'access.jwt',
      rawRefreshToken: 'raw-refresh'
    })
    tokenManager.readEpoch.mockResolvedValue(0)
    otpService.generate.mockReturnValue('123456')
    otpService.store.mockResolvedValue(undefined)
    redis.setnx.mockResolvedValue(true)
    emailProvider.sendEmailVerificationOtp.mockResolvedValue(undefined)
  })

  const dto = {
    email: 'new@example.com',
    password: 'SecureP@ss1',
    name: 'New User',
    tenantId: 'tenant-1'
  }

  it('passes the account language to the register verification mail', async () => {
    userRepo.getLocale = jest.fn().mockResolvedValue('pt-BR')
    const service = await build()

    await service.register(dto, REQ)
    await flush()

    expect(userRepo.getLocale).toHaveBeenCalledWith({ id: USER.id, tenantId: 'tenant-1' })
    expect(emailProvider.sendEmailVerificationOtp).toHaveBeenCalledWith(
      'tenant-1',
      'new@example.com',
      '123456',
      'pt-BR'
    )
  })

  it('passes the account language to the resent verification mail', async () => {
    userRepo.getLocale = jest.fn().mockResolvedValue('pt-BR')
    userRepo.findByEmail.mockResolvedValue({ ...USER })
    const service = await build()

    await service.resendVerificationEmail('tenant-1', 'user@example.com', REQ)
    await flush()

    expect(emailProvider.sendEmailVerificationOtp).toHaveBeenCalledWith(
      'tenant-1',
      'user@example.com',
      '123456',
      'pt-BR'
    )
  })

  it('calls the provider with exactly the old arguments when getLocale is absent', async () => {
    const service = await build()

    await service.register(dto, REQ)
    await flush()

    const { calls } = emailProvider.sendEmailVerificationOtp.mock
    expect(calls).toHaveLength(1)
    expect(calls[0]).toHaveLength(3)
    expect(calls[0]).toStrictEqual(['tenant-1', 'new@example.com', '123456'])
  })
})
