/**
 * MfaController.challenge with `platform.tokenDelivery: 'cookie'`.
 *
 * The dashboard route answers a session's tokens in the body, which platform cookie delivery
 * forbids, so it must redeem through the entry point that refuses a platform temp token. Kept
 * apart from `mfa.controller.spec.ts` because that file is already over the size limit.
 */

import { Test } from '@nestjs/testing'
import type { Request, Response } from 'express'

import { BYMAX_AUTH_OPTIONS } from '../bymax-auth.constants'
import type { ResolvedOptions } from '../config/resolved-options'
import { AUTH_ERROR_CODES } from '../errors/auth-error-codes'
import { AuthException } from '../errors/auth-exception'
import { AuthRateLimitGuard } from '../guards/auth-rate-limit.guard'
import { JwtAuthGuard } from '../guards/jwt-auth.guard'
import { TrustedOriginGuard } from '../guards/trusted-origin.guard'
import { UserStatusGuard } from '../guards/user-status.guard'
import { MfaService } from '../services/mfa.service'
import { TokenDeliveryService } from '../services/token-delivery.service'
import { MfaController } from './mfa.controller'

const AUTH_RESULT = { user: { id: 'user-1' }, accessToken: 'a', rawRefreshToken: 'r' }
const DTO = { mfaTempToken: 'mfa.temp.token', code: '654321' }

const mockMfaService = { challenge: jest.fn(), challengeDashboardOnly: jest.fn() }
const mockTokenDelivery = {
  deliverAuthResponse: jest.fn(),
  deliverPlatformAuthResponse: jest.fn()
}
const mockReq = {
  headers: { 'user-agent': 'TestBrowser' },
  ip: '1.2.3.4',
  socket: { remoteAddress: '1.2.3.4' },
  cookies: {}
} as Request
const partialRes: Partial<Response> = { cookie: jest.fn(), clearCookie: jest.fn() }
const mockRes = partialRes as Response

const OPTIONS = {
  routePrefix: 'auth',
  secureCookies: false,
  platform: { tokenDelivery: 'cookie' as const },
  cookies: { sameSite: 'lax' as const, mfaTempCookiePath: '/auth/mfa' }
} as ResolvedOptions

describe('MfaController.challenge in platform cookie delivery', () => {
  let controller: MfaController

  beforeEach(async () => {
    jest.resetAllMocks()
    const module = await Test.createTestingModule({
      controllers: [MfaController],
      providers: [
        { provide: MfaService, useValue: mockMfaService },
        { provide: TokenDeliveryService, useValue: mockTokenDelivery },
        { provide: BYMAX_AUTH_OPTIONS, useValue: OPTIONS }
      ]
    })
      .overrideGuard(JwtAuthGuard)
      .useValue({ canActivate: () => true })
      .overrideGuard(UserStatusGuard)
      .useValue({ canActivate: () => true })
      .overrideGuard(TrustedOriginGuard)
      .useValue({ canActivate: () => true })
      .overrideGuard(AuthRateLimitGuard)
      .useValue({ canActivate: () => true })
      .compile()
    controller = module.get(MfaController)
  })

  // Scenario: cookie delivery and a dashboard temp token. Expected: the dashboard-only entry point
  // redeems it with the request's address and agent, and the plain challenge is never called.
  it('redeems through the dashboard-only entry point', async () => {
    mockMfaService.challengeDashboardOnly.mockResolvedValue(AUTH_RESULT)
    mockTokenDelivery.deliverAuthResponse.mockReturnValue({ user: { id: 'user-1' } })

    const result = await controller.challenge(DTO, mockReq, mockRes)

    expect(mockMfaService.challengeDashboardOnly).toHaveBeenCalledWith(
      DTO.mfaTempToken,
      DTO.code,
      '1.2.3.4',
      'TestBrowser'
    )
    expect(mockMfaService.challenge).not.toHaveBeenCalled()
    expect(result).toEqual({ user: { id: 'user-1' } })
  })

  // Scenario: the entry point refuses a platform temp token. Expected: the refusal reaches the
  // caller and nothing is delivered, so no token is placed in a body.
  it('propagates the refusal of a platform temp token and delivers nothing', async () => {
    mockMfaService.challengeDashboardOnly.mockRejectedValue(
      new AuthException(AUTH_ERROR_CODES.MFA_TEMP_TOKEN_INVALID)
    )

    await expect(controller.challenge(DTO, mockReq, mockRes)).rejects.toMatchObject({
      response: { error: { code: AUTH_ERROR_CODES.MFA_TEMP_TOKEN_INVALID } }
    })

    expect(mockTokenDelivery.deliverPlatformAuthResponse).not.toHaveBeenCalled()
    expect(mockTokenDelivery.deliverAuthResponse).not.toHaveBeenCalled()
  })
})
