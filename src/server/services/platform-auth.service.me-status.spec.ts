/**
 * @fileoverview `PlatformAuthService.getMeStatus`: the safe projection of the administrator plus
 * `mfaEnrollmentRequired`, computed from the current policy and the stored account.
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

const ADMIN = {
  id: 'admin-1',
  email: 'admin@example.com',
  name: 'Super Admin',
  passwordHash: 'scrypt:salt:hash',
  role: 'super_admin',
  status: 'active',
  mfaEnabled: false,
  mfaSecret: undefined,
  mfaRecoveryCodes: undefined,
  lastLoginAt: null,
  updatedAt: new Date('2026-01-01'),
  createdAt: new Date('2026-01-01')
}
const ENROLLED = { ...ADMIN, mfaEnabled: true, mfaSecret: 'enc', mfaRecoveryCodes: ['h1'] }

const repo = { findById: jest.fn() }
const options = { platform: { mfa: 'optional' as 'optional' | 'required' } }
import { hooksRefProvider } from '../__tests__/hooks-ref-of'

describe('PlatformAuthService.getMeStatus', () => {
  let service: PlatformAuthService

  beforeEach(async () => {
    jest.clearAllMocks()
    const module = await Test.createTestingModule({
      providers: [
        PlatformAuthService,
        { provide: BYMAX_AUTH_OPTIONS, useValue: options },
        { provide: GUARDED_PLATFORM_USER_REPOSITORY, useValue: repo },
        { provide: PasswordService, useValue: {} },
        { provide: TokenManagerService, useValue: {} },
        { provide: BruteForceService, useValue: {} },
        { provide: AuthRedisService, useValue: {} },
        hooksRefProvider(null)
      ]
    }).compile()
    service = module.get(PlatformAuthService)
  })

  // Scenario: every policy against an enrolled and an unenrolled administrator. Expected: the flag
  // is true only for 'required' with no second factor, and no credential field is answered.
  it.each([
    ['required', ADMIN, true],
    ['required', ENROLLED, false],
    ['optional', ADMIN, false],
    ['optional', ENROLLED, false]
  ] as const)(
    'under platform.mfa %s answers mfaEnrollmentRequired %s',
    async (policy, admin, flag) => {
      options.platform.mfa = policy
      repo.findById.mockResolvedValue(admin)

      const result = await service.getMeStatus('admin-1')

      expect(result.mfaEnrollmentRequired).toBe(flag)
      expect(result).not.toHaveProperty('passwordHash')
      expect(result).not.toHaveProperty('mfaSecret')
      expect(result).not.toHaveProperty('mfaRecoveryCodes')
    }
  )
})
