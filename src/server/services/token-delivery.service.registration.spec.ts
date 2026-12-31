/**
 * @fileoverview Tests for `TokenDeliveryService.deliverRegistrationResponse`, which adds the
 * delivery of the first verification code to the body a registration answers with.
 */

import { Test } from '@nestjs/testing'
import type { Request, Response } from 'express'

import { BYMAX_AUTH_OPTIONS } from '../bymax-auth.constants'
import { TokenDeliveryService } from './token-delivery.service'

const OPTIONS = {
  tokenDelivery: 'both',
  jwt: { accessCookieMaxAgeMs: 900_000, refreshExpiresInDays: 7, algorithm: 'HS256' },
  cookies: {
    accessTokenName: 'access_token',
    refreshTokenName: 'refresh_token',
    sessionSignalName: 'has_session',
    refreshCookiePath: '/auth/refresh',
    sameSite: 'lax'
  }
}

const AUTH_RESULT = {
  user: {
    id: 'user-1',
    email: 'user@example.com',
    name: 'Test User',
    role: 'member',
    status: 'active',
    tenantId: 'tenant-1',
    emailVerified: false,
    mfaEnabled: false,
    hasPassword: true,
    lastLoginAt: null,
    createdAt: new Date('2026-01-01')
  },
  accessToken: 'access.jwt.token',
  rawRefreshToken: 'raw-refresh-uuid'
}

const FIRST_CODE = { expiresInSeconds: 500, resendAvailableInSeconds: 60 }

async function buildService(): Promise<TokenDeliveryService> {
  const module = await Test.createTestingModule({
    providers: [TokenDeliveryService, { provide: BYMAX_AUTH_OPTIONS, useValue: OPTIONS }]
  }).compile()
  return module.get(TokenDeliveryService)
}

describe('TokenDeliveryService.deliverRegistrationResponse', () => {
  const makeRes = (): jest.Mocked<Partial<Response>> => ({
    cookie: jest.fn(),
    clearCookie: jest.fn()
  })
  const req: Partial<Request> = { cookies: {}, headers: {}, hostname: 'example.com', body: {} }

  // Verifies that the delivery of the first code joins the body of the configured mode, and that
  // the cookies of that mode are still set.
  it('should add the first code delivery to the body', async () => {
    const service = await buildService()
    const res = makeRes()

    const result = service.deliverRegistrationResponse(
      res as Response,
      { ...AUTH_RESULT, emailVerification: FIRST_CODE },
      req as Request
    )

    expect(res.cookie).toHaveBeenCalled()
    expect(result).toStrictEqual({
      user: AUTH_RESULT.user,
      accessToken: AUTH_RESULT.accessToken,
      refreshToken: AUTH_RESULT.rawRefreshToken,
      emailVerification: FIRST_CODE
    })
  })

  // Verifies that a registration with no code to verify answers exactly as a sign-in does, with
  // no emailVerification member at all.
  it('should leave the body alone when the result carries no code delivery', async () => {
    const service = await buildService()

    const result = service.deliverRegistrationResponse(
      makeRes() as Response,
      AUTH_RESULT,
      req as Request
    )

    expect(result).toStrictEqual({
      user: AUTH_RESULT.user,
      accessToken: AUTH_RESULT.accessToken,
      refreshToken: AUTH_RESULT.rawRefreshToken
    })
    expect(Object.keys(result)).not.toContain('emailVerification')
  })
})
