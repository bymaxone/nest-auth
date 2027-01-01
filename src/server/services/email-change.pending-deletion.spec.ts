/**
 * EmailChangeService.confirmChange — an account scheduled for deletion keeps its address.
 *
 * A scheduled deletion holds the account the way a suspension does: the recovery address of an
 * account about to be removed is not changed from a link minted earlier. Kept apart from
 * `email-change.service.spec.ts`, which is at the size limit.
 *
 * @layer Service
 */

import { Test } from '@nestjs/testing'

import {
  BYMAX_AUTH_EMAIL_PROVIDER,
  BYMAX_AUTH_OPTIONS,
  GUARDED_USER_REPOSITORY
} from '../bymax-auth.constants'
import { sha256 } from '../crypto/secure-token'
import { AUTH_ERROR_CODES } from '../errors/auth-error-codes'
import { AuthRedisService } from '../redis/auth-redis.service'
import { BruteForceService } from './brute-force.service'
import { ReauthenticationService } from './reauthentication.service'
import { EmailChangeService } from './email-change.service'
import { PasswordService } from './password.service'
import { hooksRefProvider } from '../__tests__/hooks-ref-of'

const PASSWORD_HASH = 'scrypt:salt:hash'
const USER = {
  id: 'user-1',
  email: 'old@example.com',
  passwordHash: PASSWORD_HASH,
  status: 'active',
  tenantId: 'tenant-1'
}
const TOKEN = 'a'.repeat(64)

const userRepo = { findById: jest.fn(), updateEmail: jest.fn(), getLocale: jest.fn() }
const emailProvider = {
  sendEmailChangeVerification: jest.fn(),
  sendEmailChangedNotification: jest.fn()
}
const redis = { get: jest.fn(), del: jest.fn(), eval: jest.fn() }

describe('EmailChangeService.confirmChange for an account pending deletion', () => {
  let service: EmailChangeService

  beforeEach(async () => {
    jest.resetAllMocks()
    userRepo.findById.mockResolvedValue({ ...USER, deletionScheduledAt: new Date() })
    redis.get.mockResolvedValue(
      JSON.stringify({
        userId: 'user-1',
        newEmail: 'new@example.com',
        tenantId: 'tenant-1',
        passwordFingerprint: sha256(PASSWORD_HASH)
      })
    )
    redis.eval.mockResolvedValue(1)
    const module = await Test.createTestingModule({
      providers: [
        hooksRefProvider(null),
        EmailChangeService,
        {
          provide: BYMAX_AUTH_OPTIONS,
          useValue: {
            hmacKey: 'test-hmac-key',
            tenants: { mode: 'off' },
            emailChange: { tokenTtlSeconds: 3600 },
            blockedStatuses: ['BANNED']
          }
        },
        { provide: GUARDED_USER_REPOSITORY, useValue: userRepo },
        { provide: BYMAX_AUTH_EMAIL_PROVIDER, useValue: emailProvider },
        { provide: PasswordService, useValue: {} },
        { provide: AuthRedisService, useValue: redis },
        { provide: BruteForceService, useValue: {} },
        { provide: ReauthenticationService, useValue: { assertReauthenticated: jest.fn() } }
      ]
    }).compile()
    service = module.get(EmailChangeService)
  })

  it('refuses the confirmation', async () => {
    await expect(service.confirmChange({ token: TOKEN })).rejects.toMatchObject({
      response: { error: { code: AUTH_ERROR_CODES.ACCOUNT_PENDING_DELETION } }
    })
    expect(userRepo.updateEmail).not.toHaveBeenCalled()
    expect(emailProvider.sendEmailChangedNotification).not.toHaveBeenCalled()
  })
})
