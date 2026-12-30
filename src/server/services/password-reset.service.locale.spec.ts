/**
 * @fileoverview The password-reset mails carry the account's language when the host's repository
 * can name one, and a lookup that fails never holds a mail back.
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
import { BruteForceService } from './brute-force.service'
import { ReauthenticationService } from './reauthentication.service'
import { OtpService } from './otp.service'
import { PasswordResetService } from './password-reset.service'
import { PasswordService } from './password.service'
import { SessionService } from './session.service'
import { storedResetRecord } from './__tests__/reset-record-fixtures'

jest.mock('../utils/sleep', () => ({ sleep: jest.fn().mockResolvedValue(undefined) }))

const OPTIONS = {
  passwordReset: {
    method: 'token' as const,
    tokenTtlSeconds: 3600,
    otpLength: 6,
    otpTtlSeconds: 300
  },
  blockedStatuses: ['banned', 'suspended'],
  jwt: { secret: 'test-secret-32-characters-minimum', accessCookieMaxAgeMs: 900_000 },
  hmacKey: 'a'.repeat(64),
  previousHmacKeys: []
}

const REQ = { ip: '1.2.3.4', headers: { 'user-agent': 'TestBrowser' } } as Request

const ACCOUNT = { id: 'u1', email: 'user@example.com', status: 'active', tenantId: 'tenant1' }

/** Lets the detached send run to completion before an assertion reads the provider. */
const flush = async (): Promise<void> => {
  await new Promise((resolve) => setImmediate(resolve))
  await new Promise((resolve) => setImmediate(resolve))
}

describe('PasswordResetService mail language', () => {
  const userRepo: {
    findByEmail: jest.Mock
    findById: jest.Mock
    updatePassword: jest.Mock
    getLocale?: jest.Mock
  } = { findByEmail: jest.fn(), findById: jest.fn(), updatePassword: jest.fn() }
  const emailProvider = {
    sendPasswordResetToken: jest.fn(),
    sendPasswordResetOtp: jest.fn(),
    sendPasswordChangedNotification: jest.fn()
  }
  const otpService = { generate: jest.fn(), store: jest.fn(), verify: jest.fn() }
  const passwordService = {
    hash: jest.fn(),
    assertAcceptable: jest.fn(),
    assertNotCompromised: jest.fn()
  }
  const redis = {
    set: jest.fn(),
    get: jest.fn(),
    del: jest.fn(),
    getdel: jest.fn(),
    setnx: jest.fn(),
    revokeSessionsAndBumpEpoch: jest.fn(),
    bumpUserTokenEpoch: jest.fn()
  }

  async function build(method: 'token' | 'otp' = 'token'): Promise<PasswordResetService> {
    const module = await Test.createTestingModule({
      providers: [
        PasswordResetService,
        {
          provide: BYMAX_AUTH_OPTIONS,
          useValue: { ...OPTIONS, passwordReset: { ...OPTIONS.passwordReset, method } }
        },
        { provide: GUARDED_USER_REPOSITORY, useValue: userRepo },
        { provide: BYMAX_AUTH_EMAIL_PROVIDER, useValue: emailProvider },
        { provide: BYMAX_AUTH_HOOKS, useValue: null },
        { provide: OtpService, useValue: otpService },
        { provide: PasswordService, useValue: passwordService },
        { provide: AuthRedisService, useValue: redis },
        { provide: SessionService, useValue: {} },
        { provide: BruteForceService, useValue: {} },
        { provide: ReauthenticationService, useValue: { assertReauthenticated: jest.fn() } }
      ]
    }).compile()
    return module.get(PasswordResetService)
  }

  beforeEach(() => {
    jest.resetAllMocks()
    delete userRepo.getLocale
    userRepo.findByEmail.mockResolvedValue(ACCOUNT)
    userRepo.findById.mockResolvedValue(ACCOUNT)
    userRepo.updatePassword.mockResolvedValue(undefined)
    emailProvider.sendPasswordResetToken.mockResolvedValue(undefined)
    emailProvider.sendPasswordResetOtp.mockResolvedValue(undefined)
    emailProvider.sendPasswordChangedNotification.mockResolvedValue(undefined)
    otpService.generate.mockReturnValue('123456')
    otpService.store.mockResolvedValue(undefined)
    passwordService.hash.mockResolvedValue('$hashed$')
    passwordService.assertAcceptable.mockResolvedValue(undefined)
    redis.set.mockResolvedValue(undefined)
    redis.setnx.mockResolvedValue(true)
    redis.getdel.mockResolvedValue(storedResetRecord())
    redis.revokeSessionsAndBumpEpoch.mockResolvedValue(undefined)
    redis.bumpUserTokenEpoch.mockResolvedValue(1)
  })

  const forgot = { email: 'user@example.com', tenantId: 'tenant1' }

  it('passes the account language to the reset token mail', async () => {
    userRepo.getLocale = jest.fn().mockResolvedValue('pt-BR')
    const service = await build('token')

    await service.initiateReset(forgot, REQ)
    await flush()

    expect(userRepo.getLocale).toHaveBeenCalledWith({ id: 'u1', tenantId: 'tenant1' })
    expect(emailProvider.sendPasswordResetToken).toHaveBeenCalledWith(
      'tenant1',
      'user@example.com',
      expect.stringMatching(/^[0-9a-f]+$/),
      'pt-BR'
    )
  })

  it('passes the account language to the reset OTP mail', async () => {
    userRepo.getLocale = jest.fn().mockResolvedValue('pt-BR')
    const service = await build('otp')

    await service.initiateReset(forgot, REQ)
    await flush()

    expect(emailProvider.sendPasswordResetOtp).toHaveBeenCalledWith(
      'tenant1',
      'user@example.com',
      '123456',
      'pt-BR'
    )
  })

  it('passes the account language to the password-changed notice after a reset', async () => {
    userRepo.getLocale = jest.fn().mockResolvedValue('pt-BR')
    const service = await build('token')

    await service.resetPassword(
      {
        email: 'user@example.com',
        tenantId: 'tenant1',
        newPassword: 'NewPassword123!',
        token: 'tok'
      },
      REQ
    )
    await flush()

    expect(emailProvider.sendPasswordChangedNotification).toHaveBeenCalledWith(
      'tenant1',
      'user@example.com',
      'pt-BR'
    )
  })

  it('still sends the token mail with three arguments when getLocale rejects', async () => {
    userRepo.getLocale = jest.fn().mockRejectedValue(new Error('locale store down'))
    const service = await build('token')

    await service.initiateReset(forgot, REQ)
    await flush()

    const { calls } = emailProvider.sendPasswordResetToken.mock
    expect(calls).toHaveLength(1)
    expect(calls[0]).toHaveLength(3)
  })
})
