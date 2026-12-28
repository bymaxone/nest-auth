/**
 * OAuthController — `token()`, the native sign-in by ID token. Kept apart from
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
import { TokenDeliveryService } from '../services/token-delivery.service'

const MOCK_BEARER_RESPONSE = { accessToken: 'at.jwt' }

const mockOAuthService = {
  initiateOAuth: jest.fn(),
  handleCallback: jest.fn(),
  signInWithIdToken: jest.fn(),
  issueIdTokenNonce: jest.fn()
}

const mockTokenDelivery = {
  deliverAuthResponse: jest.fn()
}

describe('OAuthController token()', () => {
  let controller: OAuthController

  const makeReq = (headers: Record<string, string> = { 'user-agent': 'App/1.0' }) =>
    ({ ip: '1.2.3.4', headers }) as Partial<Request> as Request
  const res = { cookie: jest.fn() } as Partial<Response> as Response
  const dto = { idToken: 'a.b.c', nonce: 'raw', tenantId: 'tenant-1' }

  beforeEach(async () => {
    jest.resetAllMocks()
    const module = await Test.createTestingModule({
      controllers: [OAuthController],
      providers: [
        { provide: OAuthService, useValue: mockOAuthService },
        { provide: TokenDeliveryService, useValue: mockTokenDelivery },
        OAuthCallbackFlow,
        { provide: BYMAX_AUTH_OPTIONS, useValue: {} }
      ]
    })
      .overrideGuard(TrustedOriginGuard)
      .useValue({ canActivate: () => true })
      .overrideGuard(AuthRateLimitGuard)
      .useValue({ canActivate: () => true })
      .compile()

    controller = module.get(OAuthController)
  })

  // Scenario: a token the service signs in. Expected: the service gets the provider, the body, the request, the
  // client address and the user agent, and the session is delivered in the configured mode.
  it('delivers the session the service signs in', async () => {
    const req = makeReq()
    mockOAuthService.signInWithIdToken.mockResolvedValue({ accessToken: 'at' })
    mockTokenDelivery.deliverAuthResponse.mockResolvedValue(MOCK_BEARER_RESPONSE)

    const result = await controller.token('apple', dto as never, req, res)

    expect(mockOAuthService.signInWithIdToken).toHaveBeenCalledWith(
      'apple',
      dto,
      req,
      '1.2.3.4',
      'App/1.0'
    )
    expect(mockTokenDelivery.deliverAuthResponse).toHaveBeenCalledWith(
      res,
      { accessToken: 'at' },
      req
    )
    expect(result).toBe(MOCK_BEARER_RESPONSE)
  })

  // Scenario: an account with a second factor. Expected: the challenge body as is, no session delivered.
  it('returns the MFA challenge without delivering a session', async () => {
    const challenge = { mfaRequired: true, mfaTempToken: 'temp' }
    mockOAuthService.signInWithIdToken.mockResolvedValue(challenge)

    const result = await controller.token('google', dto as never, makeReq(), res)

    expect(result).toBe(challenge)
    expect(mockTokenDelivery.deliverAuthResponse).not.toHaveBeenCalled()
  })

  // Scenario: no user agent, and one over 512 characters. Expected: an empty string, then the first 512.
  it.each([
    [{}, ''],
    [{ 'user-agent': 'u'.repeat(600) }, 'u'.repeat(512)]
  ])('bounds the user agent (%#)', async (headers, expected) => {
    mockOAuthService.signInWithIdToken.mockResolvedValue({ mfaRequired: true, mfaTempToken: 't' })

    await controller.token('google', dto as never, makeReq(headers), res)

    expect(mockOAuthService.signInWithIdToken.mock.calls[0]?.[4]).toBe(expected)
  })

  // Scenario: a request for a nonce. Expected: the service gets the provider, the body's tenant and the request, and
  // its answer is returned as is, with no session delivered.
  it('returns the nonce the service issues', async () => {
    const req = makeReq()
    const issued = { nonce: 'n'.repeat(64), expiresIn: 600 }
    mockOAuthService.issueIdTokenNonce.mockResolvedValue(issued)

    await expect(controller.nonce('apple', { tenantId: 'tenant-1' }, req)).resolves.toBe(issued)

    expect(mockOAuthService.issueIdTokenNonce).toHaveBeenCalledWith('apple', 'tenant-1', req)
    expect(mockTokenDelivery.deliverAuthResponse).not.toHaveBeenCalled()
  })
})
