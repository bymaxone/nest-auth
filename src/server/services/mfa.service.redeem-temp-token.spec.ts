/**
 * MfaService.redeemTempToken — the challenge of the dashboard route.
 *
 * The route answers a session's tokens in a body, which platform cookie delivery forbids, so the
 * service chooses the entry point by delivery: the dashboard-only one in cookie delivery, the plain
 * one in bearer delivery. Kept apart from `mfa.service.spec.ts` because that file is already over
 * the size limit.
 */

import { Test } from '@nestjs/testing'

import {
  BYMAX_AUTH_EMAIL_PROVIDER,
  BYMAX_AUTH_HOOKS,
  BYMAX_AUTH_OPTIONS,
  GUARDED_PLATFORM_USER_REPOSITORY,
  GUARDED_USER_REPOSITORY
} from '../bymax-auth.constants'
import { AUTH_ERROR_CODES } from '../errors/auth-error-codes'
import { AuthException } from '../errors/auth-exception'
import { AuthRedisService } from '../redis/auth-redis.service'
import { MfaChallengeService } from './mfa-challenge.service'
import { MfaFlowLockoutService } from './mfa-flow-lockout.service'
import { MfaManagementService } from './mfa-management.service'
import { MfaRecordService } from './mfa-record.service'
import { MfaService } from './mfa.service'
import { ReauthenticationService } from './reauthentication.service'
import { SessionService } from './session.service'
import { TokenManagerService } from './token-manager.service'
import { hooksRefProvider } from '../__tests__/hooks-ref-of'

const DASHBOARD_RESULT = { user: { id: 'user-1' }, accessToken: 'a', rawRefreshToken: 'r' }
const PLATFORM_RESULT = { admin: { id: 'admin-1' }, accessToken: 'a', rawRefreshToken: 'r' }

const mockChallengeFlow = { challenge: jest.fn(), challengeDashboardOnly: jest.fn() }
const mfa = { encryptionKey: 'k', issuer: 'TestApp', totpWindow: 1, recoveryCodeCount: 2 }

/** Builds the service with the delivery under test; every other collaborator is an inert stub. */
async function build(tokenDelivery: 'bearer' | 'cookie'): Promise<MfaService> {
  const module = await Test.createTestingModule({
    providers: [
      MfaService,
      { provide: BYMAX_AUTH_OPTIONS, useValue: { mfa, platform: { tokenDelivery } } },
      { provide: GUARDED_USER_REPOSITORY, useValue: {} },
      { provide: GUARDED_PLATFORM_USER_REPOSITORY, useValue: {} },
      { provide: AuthRedisService, useValue: {} },
      { provide: TokenManagerService, useValue: {} },
      { provide: MfaRecordService, useValue: {} },
      { provide: MfaChallengeService, useValue: mockChallengeFlow },
      { provide: MfaManagementService, useValue: {} },
      { provide: MfaFlowLockoutService, useValue: {} },
      { provide: ReauthenticationService, useValue: {} },
      { provide: SessionService, useValue: {} },
      { provide: BYMAX_AUTH_EMAIL_PROVIDER, useValue: {} },
      hooksRefProvider({})
    ]
  }).compile()
  return module.get(MfaService)
}

describe('MfaService.redeemTempToken', () => {
  beforeEach(() => {
    jest.resetAllMocks()
  })

  describe('with platform.tokenDelivery "cookie"', () => {
    // Scenario: a dashboard temp token. Expected: it is redeemed through the dashboard-only flow with
    // the caller's address and agent, and the plain flow is never reached.
    it('redeems through the dashboard-only flow', async () => {
      mockChallengeFlow.challengeDashboardOnly.mockResolvedValue(DASHBOARD_RESULT)
      const service = await build('cookie')

      const result = await service.redeemTempToken('temp.jwt', '654321', '1.2.3.4', 'ua')

      expect(result).toBe(DASHBOARD_RESULT)
      expect(mockChallengeFlow.challengeDashboardOnly).toHaveBeenCalledWith(
        'temp.jwt',
        '654321',
        '1.2.3.4',
        'ua',
        mfa
      )
      expect(mockChallengeFlow.challenge).not.toHaveBeenCalled()
    })

    // Scenario: the flow refuses a platform temp token. Expected: the refusal reaches the caller, so
    // no platform session is answered.
    it('propagates the refusal of a platform temp token', async () => {
      const refusal = new AuthException(AUTH_ERROR_CODES.MFA_TEMP_TOKEN_INVALID)
      mockChallengeFlow.challengeDashboardOnly.mockRejectedValue(refusal)
      const service = await build('cookie')

      await expect(service.redeemTempToken('temp.jwt', '654321', '1.2.3.4', 'ua')).rejects.toBe(
        refusal
      )
      expect(mockChallengeFlow.challenge).not.toHaveBeenCalled()
    })
  })

  describe('with platform.tokenDelivery "bearer"', () => {
    // Scenario: a platform temp token. Expected: the plain flow answers the platform result, and the
    // dashboard-only flow is never reached.
    it('redeems either plane through the plain flow', async () => {
      mockChallengeFlow.challenge.mockResolvedValue(PLATFORM_RESULT)
      const service = await build('bearer')

      const result = await service.redeemTempToken('temp.jwt', '654321', '1.2.3.4', 'ua')

      expect(result).toBe(PLATFORM_RESULT)
      expect(mockChallengeFlow.challenge).toHaveBeenCalledWith(
        'temp.jwt',
        '654321',
        '1.2.3.4',
        'ua',
        mfa
      )
      expect(mockChallengeFlow.challengeDashboardOnly).not.toHaveBeenCalled()
    })
  })
})
