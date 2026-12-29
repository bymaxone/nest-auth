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
import { AccountDeletionCancelService } from '../services/account-deletion-cancel.service'
import { AccountDeletionService } from '../services/account-deletion.service'
import { TokenDeliveryService } from '../services/token-delivery.service'

const mockService = { deleteAccount: jest.fn(), readStatus: jest.fn() }
const mockTokenDelivery = { clearAuthSession: jest.fn() }
const mockCancel = { cancel: jest.fn() }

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
        { provide: AccountDeletionCancelService, useValue: mockCancel },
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

  // Scenario: the deletion waits out a grace period. Expected: HTTP 202 and the due date as an ISO
  // string, and the cookies are still cleared because every session ended.
  it('answers 202 with the due date when the deletion is scheduled', async () => {
    const deleteAfter = new Date('2030-01-08T00:00:00.000Z')
    mockService.deleteAccount.mockResolvedValue({ deleteAfter })
    const status = jest.fn()
    const res: Response = { status } as never

    await expect(
      controller.deleteAccount({ password: 'right' }, CALLER, REQUEST, res)
    ).resolves.toEqual({ deleteAfter: '2030-01-08T00:00:00.000Z' })

    expect(status).toHaveBeenCalledWith(202)
    expect(mockTokenDelivery.clearAuthSession).toHaveBeenCalledWith(res, REQUEST)
  })

  // Scenario: the cancel route. Expected: the body and the request go to the cancel service as
  // they are; the route reads no token.
  it('hands the cancel proof and the request to the cancel service', async () => {
    mockCancel.cancel.mockResolvedValue(undefined)
    const dto = { email: 'a@b.co', password: 'pw', tenantId: 'tenant-1' }

    await expect(controller.cancelDeletion(dto, REQUEST)).resolves.toBeUndefined()

    expect(mockCancel.cancel).toHaveBeenCalledWith(dto, REQUEST)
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
