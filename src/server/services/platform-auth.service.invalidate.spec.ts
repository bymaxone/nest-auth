/**
 * @fileoverview `PlatformAuthService.invalidatePlatformAccessTokens`: ends the access tokens of one
 * administrator by advancing the platform token epoch, and leaves the refresh sessions alone.
 *
 * @layer Test
 */

import { Test } from '@nestjs/testing'

import { BYMAX_AUTH_OPTIONS, GUARDED_PLATFORM_USER_REPOSITORY } from '../bymax-auth.constants'
import { AuthRedisService } from '../redis/auth-redis.service'
import { BruteForceService } from './brute-force.service'
import { PasswordService } from './password.service'
import { PlatformAuthService } from './platform-auth.service'
import { TokenManagerService } from './token-manager.service'
import { hooksRefProvider } from '../__tests__/hooks-ref-of'

const redis = { bumpUserTokenEpoch: jest.fn(), revokeSessionsAndBumpEpoch: jest.fn() }

describe('PlatformAuthService.invalidatePlatformAccessTokens', () => {
  let service: PlatformAuthService

  beforeEach(async () => {
    jest.clearAllMocks()
    const module = await Test.createTestingModule({
      providers: [
        hooksRefProvider(null),
        PlatformAuthService,
        { provide: BYMAX_AUTH_OPTIONS, useValue: { platform: { mfa: 'optional' } } },
        { provide: GUARDED_PLATFORM_USER_REPOSITORY, useValue: {} },
        { provide: PasswordService, useValue: {} },
        { provide: TokenManagerService, useValue: {} },
        { provide: BruteForceService, useValue: {} },
        { provide: AuthRedisService, useValue: redis }
      ]
    }).compile()
    service = module.get(PlatformAuthService)
  })

  // Scenario: ending the access tokens of one administrator. Expected: only the platform epoch
  // advances, so the refresh sessions stay. Why: a role change must end the tokens that carry the
  // old role without signing the administrator out.
  it('should advance the platform epoch and leave the sessions', async () => {
    redis.bumpUserTokenEpoch.mockResolvedValue(1)

    await service.invalidatePlatformAccessTokens('admin-1')

    expect(redis.bumpUserTokenEpoch).toHaveBeenCalledWith('admin-1', undefined, 'platform')
    expect(redis.revokeSessionsAndBumpEpoch).not.toHaveBeenCalled()
  })

  // Scenario: the store refuses the advance. Expected: the refusal reaches the caller, since a role
  // change whose old tokens still work must not be reported as done.
  it('should surface a refused advance', async () => {
    redis.bumpUserTokenEpoch.mockRejectedValue(new Error('Redis timeout'))

    await expect(service.invalidatePlatformAccessTokens('admin-1')).rejects.toThrow('Redis timeout')
  })
})
