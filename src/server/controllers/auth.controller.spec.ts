/**
 * @fileoverview Tests for AuthController, which provides thin HTTP endpoints
 * delegating to AuthService and TokenDeliveryService for all authentication flows.
 */

import { Test } from '@nestjs/testing'
import type { Request, Response } from 'express'

import { AUTH_ERROR_CODES } from '../errors/auth-error-codes'
import { AuthException } from '../errors/auth-exception'
import { JwtAuthGuard } from '../guards/jwt-auth.guard'
import { UserStatusGuard } from '../guards/user-status.guard'
import { AuthService } from '../services/auth.service'
import { TokenDeliveryService } from '../services/token-delivery.service'
import { WsTicketService } from '../services/ws-ticket.service'
import { AuthController } from './auth.controller'
import { AuthRateLimitGuard } from '../guards/auth-rate-limit.guard'
import { TrustedOriginGuard } from '../guards/trusted-origin.guard'

// ---------------------------------------------------------------------------
// Test doubles
// ---------------------------------------------------------------------------

const SAFE_USER = {
  id: 'user-1',
  email: 'user@example.com',
  name: 'Test User',
  role: 'member',
  status: 'active',
  tenantId: 'tenant-1',
  emailVerified: true,
  mfaEnabled: false,
  lastLoginAt: null,
  createdAt: new Date('2026-01-01')
}

const AUTH_RESULT = {
  user: SAFE_USER,
  accessToken: 'access.jwt',
  rawRefreshToken: 'raw-refresh-token'
}

const ROTATED_RESULT = {
  session: { userId: 'user-1', tenantId: 'tenant-1', role: 'member' },
  accessToken: 'new.access.jwt',
  rawRefreshToken: 'new-raw-refresh'
}

const JWT_PAYLOAD = {
  jti: 'test-jti',
  sub: 'user-1',
  tenantId: 'tenant-1',
  role: 'member',
  type: 'dashboard',
  status: 'active',
  mfaEnabled: false,
  mfaVerified: false,
  iat: 1_000_000,
  exp: 9_999_999_999
}

const mockAuthService = {
  register: jest.fn(),
  login: jest.fn(),
  logout: jest.fn(),
  refresh: jest.fn(),
  getMe: jest.fn(),
  verifyEmail: jest.fn(),
  resendVerificationEmail: jest.fn()
}

const mockTokenDelivery = {
  deliverAuthResponse: jest.fn(),
  deliverRegistrationResponse: jest.fn(),
  deliverRefreshResponse: jest.fn(),
  extractAccessToken: jest.fn(),
  extractRefreshToken: jest.fn(),
  extractLogoutRefreshToken: jest.fn(),
  clearAuthSession: jest.fn()
}

/** The ticket service — the controller only delegates, so the mock is the whole surface. */
const mockWsTickets = {
  issue: jest.fn()
}

const mockReq = {
  ip: '1.2.3.4',
  headers: { 'user-agent': 'TestBrowser' },
  cookies: {}
} as unknown as Request

const mockRes = {
  cookie: jest.fn(),
  clearCookie: jest.fn()
} as unknown as Response

// ---------------------------------------------------------------------------
// Suite
// ---------------------------------------------------------------------------

describe('AuthController', () => {
  let controller: AuthController

  beforeEach(async () => {
    jest.clearAllMocks()

    const module = await Test.createTestingModule({
      controllers: [AuthController],
      providers: [
        { provide: AuthService, useValue: mockAuthService },
        { provide: TokenDeliveryService, useValue: mockTokenDelivery },
        { provide: WsTicketService, useValue: mockWsTickets }
      ]
    })
      // Override guards applied via @UseGuards() — unit tests should not instantiate guard deps.
      .overrideGuard(JwtAuthGuard)
      .useValue({ canActivate: () => true })
      .overrideGuard(TrustedOriginGuard)
      .useValue({ canActivate: () => true })
      .overrideGuard(AuthRateLimitGuard)
      .useValue({ canActivate: () => true })
      .overrideGuard(UserStatusGuard)
      .useValue({ canActivate: () => true })
      .compile()

    controller = module.get(AuthController)
  })

  // ---------------------------------------------------------------------------
  // register
  // ---------------------------------------------------------------------------

  describe('register', () => {
    const dto = {
      email: 'new@example.com',
      password: 'SecureP@ss1',
      name: 'New User',
      tenantId: 'tenant-1'
    }

    // Verifies that register delegates to authService and delivers the result as a registration response.
    it('should call authService.register and deliver the registration response', async () => {
      mockAuthService.register.mockResolvedValue(AUTH_RESULT)
      mockTokenDelivery.deliverRegistrationResponse.mockReturnValue({ user: SAFE_USER })

      await controller.register(dto as never, mockReq, mockRes)

      expect(mockAuthService.register).toHaveBeenCalledWith(dto, mockReq)
      expect(mockTokenDelivery.deliverRegistrationResponse).toHaveBeenCalledWith(
        mockRes,
        AUTH_RESULT,
        mockReq
      )
    })

    // Verifies that the controller returns exactly what deliverRegistrationResponse returns.
    it('should return the result of deliverRegistrationResponse', async () => {
      const expected = { user: SAFE_USER }
      mockAuthService.register.mockResolvedValue(AUTH_RESULT)
      mockTokenDelivery.deliverRegistrationResponse.mockReturnValue(expected)

      const result = await controller.register(dto as never, mockReq, mockRes)
      expect(result).toBe(expected)
    })
  })

  // ---------------------------------------------------------------------------
  // login
  // ---------------------------------------------------------------------------

  describe('login', () => {
    const dto = { email: 'user@example.com', password: 'correct', tenantId: 'tenant-1' }

    // Verifies that a successful login delivers the auth response through TokenDeliveryService.
    it('should deliver auth response for a normal login', async () => {
      mockAuthService.login.mockResolvedValue(AUTH_RESULT)
      mockTokenDelivery.deliverAuthResponse.mockReturnValue({ user: SAFE_USER })

      const result = await controller.login(dto as never, mockReq, mockRes)

      expect(mockTokenDelivery.deliverAuthResponse).toHaveBeenCalledWith(
        mockRes,
        AUTH_RESULT,
        mockReq
      )
      expect(result).toEqual({ user: SAFE_USER })
    })

    // Verifies that an MFA challenge result is returned directly without setting cookies or tokens.
    it('should return MfaChallengeResult directly without delivering tokens', async () => {
      const mfaResult = { mfaRequired: true as const, mfaTempToken: 'mfa.token' }
      mockAuthService.login.mockResolvedValue(mfaResult)

      const result = await controller.login(dto as never, mockReq, mockRes)

      expect(result).toBe(mfaResult)
      expect(mockTokenDelivery.deliverAuthResponse).not.toHaveBeenCalled()
    })

    // Pins the `=== true` discriminant: a result that carries the `mfaRequired`
    // KEY but set to `false` must NOT be treated as an MFA challenge. The token
    // response must be delivered. A mutant dropping `=== true` (leaving just the
    // `'mfaRequired' in result` presence check) would short-circuit to the MFA
    // path and skip token delivery. Edge-case: present-but-false discriminant.
    it('should deliver auth response when result has mfaRequired:false (not an MFA challenge)', async () => {
      const resultWithFalseFlag = { ...AUTH_RESULT, mfaRequired: false }
      mockAuthService.login.mockResolvedValue(resultWithFalseFlag)
      mockTokenDelivery.deliverAuthResponse.mockReturnValue({ user: SAFE_USER })

      const result = await controller.login(dto as never, mockReq, mockRes)

      expect(mockTokenDelivery.deliverAuthResponse).toHaveBeenCalledWith(
        mockRes,
        resultWithFalseFlag,
        mockReq
      )
      expect(result).toEqual({ user: SAFE_USER })
      expect(result).not.toBe(resultWithFalseFlag)
    })
  })

  // ---------------------------------------------------------------------------
  // logout
  // ---------------------------------------------------------------------------

  describe('logout', () => {
    // Verifies that logout extracts both tokens, calls authService.logout, and clears cookies.
    it('should extract tokens, call logout, and clear session', async () => {
      mockTokenDelivery.extractAccessToken.mockReturnValue('access.jwt')
      mockTokenDelivery.extractLogoutRefreshToken.mockReturnValue('raw-refresh-token')
      mockAuthService.logout.mockResolvedValue(undefined)
      mockTokenDelivery.clearAuthSession.mockReturnValue(undefined)

      await controller.logout(mockReq, mockRes)

      expect(mockTokenDelivery.extractAccessToken).toHaveBeenCalledWith(mockReq)
      expect(mockTokenDelivery.extractLogoutRefreshToken).toHaveBeenCalledWith(mockReq)
      // No user id: the service reads the session's owner from the stored record, because
      // this route no longer requires a valid access token to carry one.
      expect(mockAuthService.logout).toHaveBeenCalledWith('access.jwt', 'raw-refresh-token')
      expect(mockTokenDelivery.clearAuthSession).toHaveBeenCalledWith(mockRes, mockReq)
    })

    // Verifies that logout uses empty strings when tokens are not found, avoiding undefined arguments.
    it('should use empty strings when tokens are not found (graceful fallback)', async () => {
      mockTokenDelivery.extractAccessToken.mockReturnValue(undefined)
      mockTokenDelivery.extractLogoutRefreshToken.mockReturnValue(undefined)
      mockAuthService.logout.mockResolvedValue(undefined)
      mockTokenDelivery.clearAuthSession.mockReturnValue(undefined)

      await controller.logout(mockReq, mockRes)

      expect(mockAuthService.logout).toHaveBeenCalledWith('', '')
    })
  })

  // ---------------------------------------------------------------------------
  // refresh
  // ---------------------------------------------------------------------------

  describe('refresh', () => {
    // Verifies that refresh rotates the token, fetches the user, and delivers new tokens.
    it('should rotate refresh token, fetch user, and deliver new tokens', async () => {
      mockTokenDelivery.extractRefreshToken.mockReturnValue('old-refresh')
      mockAuthService.refresh.mockResolvedValue({ ...ROTATED_RESULT, user: SAFE_USER })
      mockTokenDelivery.deliverRefreshResponse.mockReturnValue({ user: SAFE_USER })

      const result = await controller.refresh(mockReq, mockRes)

      expect(mockAuthService.refresh).toHaveBeenCalledWith('old-refresh', '1.2.3.4', 'TestBrowser')
      // The account rides back with the rotation — `refresh` re-reads it to re-apply the
      // status and verification gates, so a second repository round trip here would be waste.
      expect(mockAuthService.getMe).not.toHaveBeenCalled()
      expect(mockTokenDelivery.deliverRefreshResponse).toHaveBeenCalledWith(
        mockRes,
        {
          user: SAFE_USER,
          accessToken: ROTATED_RESULT.accessToken,
          rawRefreshToken: ROTATED_RESULT.rawRefreshToken
        },
        mockReq
      )
      expect(result).toEqual({ user: SAFE_USER })
    })

    // Verifies that refresh falls back to empty strings when req.ip, user-agent, and the refresh token are undefined.
    it('should call authService.refresh with empty strings when req.ip, user-agent, and refresh token are undefined', async () => {
      const reqWithoutMeta = {
        ip: undefined,
        headers: {},
        cookies: {}
      } as unknown as Request

      // Return undefined to exercise the ?? '' fallback on extractRefreshToken
      mockTokenDelivery.extractRefreshToken.mockReturnValue(undefined)
      mockAuthService.refresh.mockResolvedValue(ROTATED_RESULT)
      mockAuthService.getMe.mockResolvedValue(SAFE_USER)
      mockTokenDelivery.deliverRefreshResponse.mockReturnValue({ user: SAFE_USER })

      await controller.refresh(reqWithoutMeta, mockRes)

      expect(mockAuthService.refresh).toHaveBeenCalledWith('', '', '')
    })
  })

  // ---------------------------------------------------------------------------
  // me
  // ---------------------------------------------------------------------------

  describe('wsTicket', () => {
    // Scenario: an authenticated request to the mint endpoint. Expected: the controller hands
    // the verified payload to the service and returns what it produces, unmodified. Why: the
    // controller must stay a delegation — a ticket assembled here would be a second place the
    // snapshot's contents are decided, and the two would drift.
    it('should mint from the verified payload and return the ticket', async () => {
      mockWsTickets.issue.mockResolvedValue({ ticket: 'a'.repeat(64), expiresIn: 30 })

      const result = await controller.wsTicket(JWT_PAYLOAD as never)

      expect(mockWsTickets.issue).toHaveBeenCalledWith(JWT_PAYLOAD)
      expect(result).toStrictEqual({ ticket: 'a'.repeat(64), expiresIn: 30 })
    })

    // Scenario: the service refuses (an unsatisfied second factor, a store failure). Expected:
    // the refusal propagates untouched. Why: a controller that swallowed it would answer 200
    // with no ticket, and the client would open a socket that cannot authenticate.
    it('should propagate a refusal from the service', async () => {
      mockWsTickets.issue.mockRejectedValue(new AuthException(AUTH_ERROR_CODES.MFA_REQUIRED))

      await expect(controller.wsTicket(JWT_PAYLOAD as never)).rejects.toThrow(AuthException)
    })
  })

  describe('me', () => {
    // Verifies that the me endpoint returns the safe user object for the authenticated user.
    it('should return the safe user for the authenticated user', async () => {
      mockAuthService.getMe.mockResolvedValue(SAFE_USER)

      const result = await controller.me(JWT_PAYLOAD as never)

      expect(mockAuthService.getMe).toHaveBeenCalledWith(JWT_PAYLOAD.sub, JWT_PAYLOAD.tenantId)
      expect(result).toBe(SAFE_USER)
    })

    // Verifies that TOKEN_INVALID is propagated when the authenticated user no longer exists.
    it('should propagate TOKEN_INVALID when user is not found', async () => {
      mockAuthService.getMe.mockRejectedValue(new AuthException(AUTH_ERROR_CODES.TOKEN_INVALID))

      await expect(controller.me(JWT_PAYLOAD as never)).rejects.toThrow(AuthException)
    })
  })

  // ---------------------------------------------------------------------------
  // verifyEmail
  // ---------------------------------------------------------------------------

  describe('verifyEmail', () => {
    const body = {
      tenantId: 'tenant-1',
      email: 'user@example.com',
      otp: '123456'
    }

    // Verifies that verifyEmail delegates to authService with (tenantId, email, otp) only.
    it('should call verifyEmail without accepting a client-supplied userId', async () => {
      mockAuthService.verifyEmail.mockResolvedValue(undefined)

      await controller.verifyEmail(body as never, mockReq)

      expect(mockAuthService.verifyEmail).toHaveBeenCalledWith(
        body.tenantId,
        body.email,
        body.otp,
        mockReq
      )
    })

    // Verifies that OTP validation errors from the service are propagated to the caller.
    it('should propagate OTP errors from the service', async () => {
      mockAuthService.verifyEmail.mockRejectedValue(new AuthException(AUTH_ERROR_CODES.OTP_INVALID))

      await expect(controller.verifyEmail(body as never, mockReq)).rejects.toThrow(AuthException)
    })
  })

  // ---------------------------------------------------------------------------
  // resendVerification
  // ---------------------------------------------------------------------------

  describe('resendVerification', () => {
    const body = { tenantId: 'tenant-1', email: 'user@example.com' }

    // Verifies that resendVerification delegates to authService with tenantId and email.
    it('should call resendVerificationEmail with tenantId and email', async () => {
      mockAuthService.resendVerificationEmail.mockResolvedValue(undefined)

      await controller.resendVerification(body as never, mockReq)

      expect(mockAuthService.resendVerificationEmail).toHaveBeenCalledWith(
        body.tenantId,
        body.email,
        mockReq
      )
    })

    // Verifies that resendVerification always resolves to prevent email enumeration.
    it('should always resolve regardless of whether email exists (anti-enumeration)', async () => {
      mockAuthService.resendVerificationEmail.mockResolvedValue(undefined)

      await expect(controller.resendVerification(body as never, mockReq)).resolves.toBeUndefined()
    })
  })
})
