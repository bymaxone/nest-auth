/**
 * Unit tests for {@link AccountDeletionController}.
 *
 * The controller decides whose account is deleted, from the verified token rather than the body,
 * and clears the caller's auth cookies only once the deletion has succeeded.
 *
 * @layer Controller
 */

import { Test } from '@nestjs/testing'
import type { Request, Response } from 'express'

import { AccountDeletionController } from './account-deletion.controller'
import { AuthRateLimitGuard } from '../guards/auth-rate-limit.guard'
import { JwtAuthGuard } from '../guards/jwt-auth.guard'
import { RequestEncodingGuard } from '../guards/request-encoding.guard'
import { TrustedOriginGuard } from '../guards/trusted-origin.guard'
import { UserStatusGuard } from '../guards/user-status.guard'
import type { DashboardJwtPayload } from '../interfaces/jwt-payload.interface'
import { AccountDeletionService } from '../services/account-deletion.service'
import { TokenDeliveryService } from '../services/token-delivery.service'

const mockService = { deleteAccount: jest.fn(), readStatus: jest.fn() }
const mockTokenDelivery = { clearAuthSession: jest.fn() }

const CALLER = { sub: 'user-1', tenantId: 'tenant-1', sid: 'sid-1' } as DashboardJwtPayload

// A request carries far more than the context reads; the fixture holds only what it reads.
const REQUEST: Request = {
  headers: { 'user-agent': 'agent/1.0' },
  ip: '203.0.113.7',
  socket: { remoteAddress: '203.0.113.7' }
} as never
const RESPONSE = {} as Response

describe('AccountDeletionController', () => {
  let controller: AccountDeletionController

  beforeEach(async () => {
    jest.resetAllMocks()
    mockService.deleteAccount.mockResolvedValue(undefined)

    const module = await Test.createTestingModule({
      controllers: [AccountDeletionController],
      providers: [
        { provide: AccountDeletionService, useValue: mockService },
        { provide: TokenDeliveryService, useValue: mockTokenDelivery }
      ]
    })
      // The guards are exercised by their own specs; this one is about whose account is deleted.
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

    controller = module.get(AccountDeletionController)
  })

  // The account comes from the caller's own claims, so no body can name another account.
  it('deletes the authenticated caller with the submitted password and a dashboard context', async () => {
    await controller.deleteAccount({ password: 'right' }, CALLER, REQUEST, RESPONSE)

    expect(mockService.deleteAccount).toHaveBeenCalledWith(CALLER, 'right', {
      plane: 'dashboard',
      userId: 'user-1',
      tenantId: 'tenant-1',
      ip: expect.any(String) as string,
      userAgent: 'agent/1.0',
      sanitizedHeaders: expect.any(Object) as object
    })
  })

  it('passes an absent password through as undefined', async () => {
    await controller.deleteAccount({}, CALLER, REQUEST, RESPONSE)

    expect(mockService.deleteAccount).toHaveBeenCalledWith(CALLER, undefined, expect.any(Object))
  })

  it('hands the named workspaces to the service as a fourth argument', async () => {
    const workspaces = [{ workspaceId: 'w1', action: 'delete' as const }]

    await controller.deleteAccount({ password: 'right', workspaces }, CALLER, REQUEST, RESPONSE)

    expect(mockService.deleteAccount).toHaveBeenCalledWith(
      CALLER,
      'right',
      expect.any(Object),
      workspaces
    )
  })

  // A body of `"workspaces": null` passes `@IsOptional()`, so the controller sees it: it means the
  // same as leaving the field out, and must not reach the service as a fourth argument.
  it('treats a null workspaces list as an absent one', async () => {
    // Parsed, as the body is: a JSON `null` is what the pipe hands the controller.
    const body: { password: string } = JSON.parse('{"password":"right","workspaces":null}')

    await controller.deleteAccount(body, CALLER, REQUEST, RESPONSE)

    expect(mockService.deleteAccount.mock.calls[0]).toHaveLength(3)
  })

  it('clears the auth cookies after the deletion and answers undefined (HTTP 204)', async () => {
    await expect(
      controller.deleteAccount({ password: 'right' }, CALLER, REQUEST, RESPONSE)
    ).resolves.toBeUndefined()

    expect(mockTokenDelivery.clearAuthSession).toHaveBeenCalledWith(RESPONSE, REQUEST)
  })

  // A refused deletion leaves the account and its session in place, so the cookies stay too.
  it('keeps the cookies when the deletion is refused', async () => {
    const refusal = new Error('refused')
    mockService.deleteAccount.mockRejectedValue(refusal)

    await expect(
      controller.deleteAccount({ password: 'wrong' }, CALLER, REQUEST, RESPONSE)
    ).rejects.toBe(refusal)
    expect(mockTokenDelivery.clearAuthSession).not.toHaveBeenCalled()
  })

  // Scenario: a status read. Expected: the service is asked about the account and tenant in the
  // token, and its answer is returned as it is. Why: nothing in the request names an account.
  it('reads the status of the account in the token', async () => {
    const status = { status: 'none', deleteAfter: null, graceDays: 0, blockingWorkspaces: [] }
    mockService.readStatus.mockResolvedValue(status)

    await expect(controller.readStatus(CALLER)).resolves.toBe(status)
    expect(mockService.readStatus).toHaveBeenCalledWith(CALLER)
  })
})
