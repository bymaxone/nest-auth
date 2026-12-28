/**
 * OAuthController — `callback()` when the query carries both a provider error and a code. Kept apart from
 * `oauth.controller.spec.ts`, which is frozen on the file-length baseline.
 */

import { Test } from '@nestjs/testing'
import type { Request, Response } from 'express'

import { OAuthCallbackFlow } from './oauth-callback-flow'
import { OAuthController } from './oauth.controller'
import { OAuthService } from './oauth.service'
import { BYMAX_AUTH_OPTIONS } from '../bymax-auth.constants'
import { AuthRateLimitGuard } from '../guards/auth-rate-limit.guard'
import { TrustedOriginGuard } from '../guards/trusted-origin.guard'
import type { ResolvedOptions } from '../config/resolved-options'
import { TokenDeliveryService } from '../services/token-delivery.service'

const mockOAuthService = { initiateOAuth: jest.fn(), handleCallback: jest.fn() }
const mockTokenDelivery = { deliverAuthResponse: jest.fn() }

const OPTIONS = {
  oauth: { errorRedirectUrl: '/auth/error' },
  routePrefix: 'auth',
  secureCookies: false,
  cookies: { sameSite: 'lax', mfaTempCookiePath: '/auth/mfa' }
} as unknown as ResolvedOptions

describe('OAuthController callback() with an error and a code', () => {
  let controller: OAuthController

  beforeEach(async () => {
    jest.resetAllMocks()
    const module = await Test.createTestingModule({
      controllers: [OAuthController],
      providers: [
        { provide: OAuthService, useValue: mockOAuthService },
        { provide: TokenDeliveryService, useValue: mockTokenDelivery },
        OAuthCallbackFlow,
        { provide: BYMAX_AUTH_OPTIONS, useValue: OPTIONS }
      ]
    })
      .overrideGuard(TrustedOriginGuard)
      .useValue({ canActivate: () => true })
      .overrideGuard(AuthRateLimitGuard)
      .useValue({ canActivate: () => true })
      .compile()

    controller = module.get(OAuthController)
  })

  // Scenario: a query carrying a provider error and a code. Expected: the refusal wins, the browser is sent to the
  // error page, and the code is never exchanged.
  it('should refuse a callback that carries both an error and a code', async () => {
    const req = {
      ip: '1.2.3.4',
      headers: { 'user-agent': 'TestBrowser/1.0' },
      cookies: { oauth_state: 'csrf-state-abc' }
    } as unknown as Request
    const res = { clearCookie: jest.fn(), redirect: jest.fn() } as unknown as Response

    await controller.callback(
      'google',
      { code: 'auth-code', state: 'csrf-state-abc', error: 'access_denied' } as never,
      req,
      res
    )

    expect(res.redirect).toHaveBeenCalledWith('/auth/error?error=oauth_failed')
    expect(mockOAuthService.handleCallback).not.toHaveBeenCalled()
  })
})
