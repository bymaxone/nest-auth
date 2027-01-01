/**
 * @fileoverview A confirmation link whose record names a tenant, read by a service built with no
 * tenant gate: refused in `enforce` with the link still unconsumed, admitted in the other modes.
 *
 * @layer Test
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
import { EmailChangeService } from './email-change.service'
import { PasswordService } from './password.service'
import { ReauthenticationService } from './reauthentication.service'

const TOKEN = 'a'.repeat(64)
const RECORD = JSON.stringify({
  userId: 'user-1',
  newEmail: 'new@example.com',
  tenantId: 'tenant-1',
  passwordFingerprint: sha256('scrypt:salt:hash')
})

/** The service over doubles, built without a TenantGateService. */
async function build(mode: 'off' | 'observe' | 'enforce') {
  const redis = { get: jest.fn().mockResolvedValue(RECORD), del: jest.fn(), eval: jest.fn() }
  const userRepo = {
    findById: jest.fn().mockRejectedValue(new Error('stop after tenant')),
    updateEmail: jest.fn()
  }
  const module = await Test.createTestingModule({
    providers: [
      EmailChangeService,
      {
        provide: BYMAX_AUTH_OPTIONS,
        useValue: {
          hmacKey: 'test-hmac-key',
          emailChange: { tokenTtlSeconds: 3600 },
          blockedStatuses: [],
          tenants: { mode, reservedLabels: [], cacheTtlSeconds: 30, minDeletionDelayDays: 1 }
        }
      },
      { provide: GUARDED_USER_REPOSITORY, useValue: userRepo },
      { provide: BYMAX_AUTH_EMAIL_PROVIDER, useValue: {} },
      { provide: PasswordService, useValue: {} },
      { provide: AuthRedisService, useValue: redis },
      { provide: BruteForceService, useValue: {} },
      { provide: ReauthenticationService, useValue: {} }
    ]
  }).compile()
  return { service: module.get(EmailChangeService), redis, userRepo }
}

describe('EmailChangeService.confirmChange with no tenant gate', () => {
  it('refuses with FEATURE_NOT_CONFIGURED and leaves the link unconsumed in enforce', async () => {
    // Scenario: a valid link, tenants.mode 'enforce', no TenantGateService built.
    // Expected: FEATURE_NOT_CONFIGURED; the atomic consume, the delete and the account write never run.
    const { service, redis, userRepo } = await build('enforce')

    await expect(service.confirmChange({ token: TOKEN })).rejects.toMatchObject({
      response: { error: { code: AUTH_ERROR_CODES.FEATURE_NOT_CONFIGURED } }
    })

    expect(redis.eval).not.toHaveBeenCalled()
    expect(redis.del).not.toHaveBeenCalled()
    expect(userRepo.updateEmail).not.toHaveBeenCalled()
  })

  it.each(['off', 'observe'] as const)(
    'consumes the link with no gate when the mode is %s',
    async (mode) => {
      // Scenario: a valid link, no gate, a non-enforce mode.
      // Expected: the link is consumed atomically and the flow goes on to read the account.
      const { service, redis, userRepo } = await build(mode)
      redis.eval.mockResolvedValue(1)

      await expect(service.confirmChange({ token: TOKEN })).rejects.toThrow('stop after tenant')

      expect(redis.eval).toHaveBeenCalledTimes(1)
      expect(userRepo.findById).toHaveBeenCalledTimes(1)
    }
  )
})
