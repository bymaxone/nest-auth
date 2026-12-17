/**
 * Unit tests for {@link EmailChangeController}.
 *
 * The controller's whole job is which account the change applies to, and that answer must
 * come from the verified token rather than the body.
 *
 * @layer Controller
 */

import { HttpStatus } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import type { Request, Response } from 'express'

import { EmailChangeController } from './email-change.controller'
import { AuthRateLimitGuard } from '../guards/auth-rate-limit.guard'
import { JwtAuthGuard } from '../guards/jwt-auth.guard'
import { TrustedOriginGuard } from '../guards/trusted-origin.guard'
import { UserStatusGuard } from '../guards/user-status.guard'
import type { ChangeEmailDto } from '../dto/change-email.dto'
import { AuthException } from '../errors/auth-exception'
import { AUTH_ERROR_CODES } from '../errors/auth-error-codes'
import type { DashboardJwtPayload } from '../interfaces/jwt-payload.interface'
import { EmailChangeService } from '../services/email-change.service'

const mockService = {
  requestChange: jest.fn(),
  confirmChange: jest.fn(),
  cancel: jest.fn(),
  resend: jest.fn()
}

const REQUEST = {
  ip: '203.0.113.9',
  ips: [],
  headers: { 'user-agent': 'jest-agent' }
} as Partial<Request> as Request

/** The context the controller hands the service for a signed-in caller. */
const CALLER_CONTEXT = expect.objectContaining({
  plane: 'dashboard',
  userId: 'user-1',
  tenantId: 'tenant-1',
  ip: '203.0.113.9',
  userAgent: 'jest-agent'
})

/** A response that records the headers set on it. */
function fakeResponse(): { res: Response; setHeader: jest.Mock } {
  const setHeader = jest.fn()
  return { res: { setHeader } as Partial<Response> as Response, setHeader }
}

const JWT_PAYLOAD = { sub: 'user-1', tenantId: 'tenant-1' } as DashboardJwtPayload

describe('EmailChangeController', () => {
  let controller: EmailChangeController

  beforeEach(async () => {
    jest.resetAllMocks()
    mockService.requestChange.mockResolvedValue(undefined)
    mockService.confirmChange.mockResolvedValue(undefined)
    mockService.cancel.mockResolvedValue(undefined)

    const module = await Test.createTestingModule({
      controllers: [EmailChangeController],
      providers: [{ provide: EmailChangeService, useValue: mockService }]
    })
      // The guards are exercised by their own specs; overriding them here keeps this one
      // about the controller's single decision — whose account the change applies to.
      .overrideGuard(JwtAuthGuard)
      .useValue({ canActivate: () => true })
      .overrideGuard(UserStatusGuard)
      .useValue({ canActivate: () => true })
      .overrideGuard(TrustedOriginGuard)
      .useValue({ canActivate: () => true })
      .overrideGuard(AuthRateLimitGuard)
      .useValue({ canActivate: () => true })
      .compile()

    controller = module.get(EmailChangeController)
  })

  describe('requestChange', () => {
    const dto: ChangeEmailDto = { newEmail: 'new@example.com', currentPassword: 'right' }

    // The account comes from the caller's own claims. A body that could name a user id would
    // let anyone holding any session move any account's recovery address.
    it('applies the change to the authenticated caller, not to anyone the body names', async () => {
      await controller.requestChange(dto, JWT_PAYLOAD, REQUEST)

      expect(mockService.requestChange).toHaveBeenCalledWith(
        'user-1',
        JWT_PAYLOAD.tenantId,
        dto,
        CALLER_CONTEXT
      )
    })

    it('returns undefined (HTTP 204 No Content)', async () => {
      await expect(controller.requestChange(dto, JWT_PAYLOAD, REQUEST)).resolves.toBeUndefined()
    })
  })

  describe('confirmChange', () => {
    // The token is the whole payload: it already names the account, the target address and
    // the tenant, all fixed when it was minted.
    it('delegates the token unchanged', async () => {
      const dto = { token: 'a'.repeat(64) }

      await controller.confirmChange(dto)

      expect(mockService.confirmChange).toHaveBeenCalledWith(dto, {
        ip: '',
        userAgent: '',
        sanitizedHeaders: {}
      })
    })

    it('returns undefined (HTTP 204 No Content)', async () => {
      await expect(controller.confirmChange({ token: 'a'.repeat(64) })).resolves.toBeUndefined()
    })
  })
  describe('cancelChange', () => {
    // The account is whoever holds the token; no parameter names another one.
    it('withdraws the change of the authenticated caller', async () => {
      await expect(controller.cancelChange(JWT_PAYLOAD, REQUEST)).resolves.toBeUndefined()

      expect(mockService.cancel).toHaveBeenCalledWith('user-1', 'tenant-1', CALLER_CONTEXT)
    })
  })

  describe('resendChange', () => {
    const pending = {
      newEmail: 'new@example.com',
      requestedAt: '2026-01-01T00:00:00.000Z',
      expiresAt: '2026-01-01T01:00:00.000Z',
      resendAvailableAt: '2026-01-01T00:01:00.000Z'
    }

    it('answers the pending change of the authenticated caller', async () => {
      mockService.resend.mockResolvedValue(pending)
      const { res, setHeader } = fakeResponse()

      await expect(controller.resendChange(JWT_PAYLOAD, REQUEST, res)).resolves.toEqual({
        pending
      })

      expect(mockService.resend).toHaveBeenCalledWith('user-1', 'tenant-1', CALLER_CONTEXT)
      expect(setHeader).not.toHaveBeenCalled()
    })

    it('puts the wait of a refused resend in Retry-After and rethrows the same error', async () => {
      const refusal = new AuthException(AUTH_ERROR_CODES.TOO_MANY_REQUESTS, {
        retryAfterSeconds: 42.2
      })
      mockService.resend.mockRejectedValue(refusal)
      const { res, setHeader } = fakeResponse()

      await expect(controller.resendChange(JWT_PAYLOAD, REQUEST, res)).rejects.toBe(refusal)

      expect(setHeader).toHaveBeenCalledWith('Retry-After', '43')
    })

    it.each([
      ['another status', new AuthException(AUTH_ERROR_CODES.EMAIL_CHANGE_NOT_PENDING)],
      ['a 429 with no wait', new AuthException(AUTH_ERROR_CODES.TOO_MANY_REQUESTS)],
      [
        'a 429 whose wait is not positive',
        new AuthException(AUTH_ERROR_CODES.TOO_MANY_REQUESTS, { retryAfterSeconds: 0 })
      ],
      [
        'a 429 whose wait is not a number',
        new AuthException(AUTH_ERROR_CODES.TOO_MANY_REQUESTS, { retryAfterSeconds: '5' })
      ],
      ['a failure that is not an AuthException', new Error('boom')]
    ])('sets no Retry-After for %s', async (_label, error) => {
      mockService.resend.mockRejectedValue(error)
      const { res, setHeader } = fakeResponse()

      await expect(controller.resendChange(JWT_PAYLOAD, REQUEST, res)).rejects.toBe(error)

      expect(setHeader).not.toHaveBeenCalled()
      expect(HttpStatus.TOO_MANY_REQUESTS).toBe(429)
    })
  })
})
