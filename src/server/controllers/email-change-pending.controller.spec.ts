/**
 * Unit tests for {@link EmailChangePendingController}.
 *
 * The controller decides whose pending change is read: the caller's own, from the verified token.
 * It reads, so it answers with the change or `null` and never raises for an empty answer.
 *
 * @layer Controller
 */

import { Test } from '@nestjs/testing'

import { EmailChangePendingController } from './email-change-pending.controller'
import { AuthRateLimitGuard } from '../guards/auth-rate-limit.guard'
import { JwtAuthGuard } from '../guards/jwt-auth.guard'
import { RequestEncodingGuard } from '../guards/request-encoding.guard'
import { TrustedOriginGuard } from '../guards/trusted-origin.guard'
import { UserStatusGuard } from '../guards/user-status.guard'
import type { DashboardJwtPayload } from '../interfaces/jwt-payload.interface'
import { EmailChangeService } from '../services/email-change.service'

const mockService = { getPending: jest.fn() }

const CALLER = { sub: 'user-1', tenantId: 'tenant-1', sid: 'sid-1' } as DashboardJwtPayload

const PENDING = {
  newEmail: 'new@example.com',
  requestedAt: '2030-01-01T00:00:00.000Z',
  expiresAt: '2030-01-01T01:00:00.000Z',
  resendAvailableAt: null
}

describe('EmailChangePendingController', () => {
  let controller: EmailChangePendingController

  beforeEach(async () => {
    jest.resetAllMocks()

    const module = await Test.createTestingModule({
      controllers: [EmailChangePendingController],
      providers: [{ provide: EmailChangeService, useValue: mockService }]
    })
      // The guards are exercised by their own specs; this one is about whose change is read.
      .overrideGuard(RequestEncodingGuard)
      .useValue({ canActivate: () => true })
      .overrideGuard(TrustedOriginGuard)
      .useValue({ canActivate: () => true })
      .overrideGuard(AuthRateLimitGuard)
      .useValue({ canActivate: () => true })
      .overrideGuard(JwtAuthGuard)
      .useValue({ canActivate: () => true })
      .overrideGuard(UserStatusGuard)
      .useValue({ canActivate: () => true })
      .compile()

    controller = module.get(EmailChangePendingController)
  })

  // Scenario: a change is pending. Expected: it is wrapped as `{ pending }` and the service was
  // asked about the caller's own account and tenant. Why: nothing in the request names an account.
  it('reads the change of the account in the token', async () => {
    mockService.getPending.mockResolvedValue(PENDING)

    await expect(controller.read(CALLER)).resolves.toEqual({ pending: PENDING })
    expect(mockService.getPending).toHaveBeenCalledWith('user-1', 'tenant-1')
  })

  // Scenario: nothing is pending. Expected: `{ pending: null }`, not an error.
  it('answers null when nothing is pending', async () => {
    mockService.getPending.mockResolvedValue(null)

    await expect(controller.read(CALLER)).resolves.toEqual({ pending: null })
  })
})
