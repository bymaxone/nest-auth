/**
 * Unit tests for {@link ProfileController}.
 *
 * The controller decides whose account is renamed, from the verified token rather than the body,
 * and hands the service a dashboard hook context.
 *
 * @layer Controller
 */

import { RequestMethod } from '@nestjs/common'
import { METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants'
import { Test } from '@nestjs/testing'
import type { Request } from 'express'

import { ProfileController } from './profile.controller'
import { AuthRateLimitGuard } from '../guards/auth-rate-limit.guard'
import { JwtAuthGuard } from '../guards/jwt-auth.guard'
import { RequestEncodingGuard } from '../guards/request-encoding.guard'
import { TrustedOriginGuard } from '../guards/trusted-origin.guard'
import { UserStatusGuard } from '../guards/user-status.guard'
import type { DashboardJwtPayload } from '../interfaces/jwt-payload.interface'
import { ProfileService } from '../services/profile.service'

const mockService = { updateProfile: jest.fn() }

const CALLER = { sub: 'user-1', tenantId: 'tenant-1', sid: 'sid-1' } as DashboardJwtPayload

// A request carries far more than the context reads; the fixture holds only what it reads.
const REQUEST: Request = {
  headers: { 'user-agent': 'agent/1.0' },
  ip: '203.0.113.7',
  socket: { remoteAddress: '203.0.113.7' }
} as never

describe('ProfileController', () => {
  let controller: ProfileController

  beforeEach(async () => {
    jest.resetAllMocks()
    mockService.updateProfile.mockResolvedValue({ id: 'user-1', name: 'New Name' })

    const module = await Test.createTestingModule({
      controllers: [ProfileController],
      providers: [{ provide: ProfileService, useValue: mockService }]
    })
      // The guards are exercised by their own specs; this one is about whose account is renamed.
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

    controller = module.get(ProfileController)
  })

  // The account comes from the caller's own claims, so no body can name another account.
  it('renames the authenticated caller with the submitted name and a dashboard context', async () => {
    await controller.update({ name: 'New Name' }, CALLER, REQUEST)

    expect(mockService.updateProfile).toHaveBeenCalledWith(
      'user-1',
      'tenant-1',
      { name: 'New Name' },
      {
        plane: 'dashboard',
        userId: 'user-1',
        tenantId: 'tenant-1',
        ip: expect.any(String) as string,
        userAgent: 'agent/1.0',
        sanitizedHeaders: expect.any(Object) as object
      }
    )
  })

  it('answers with the account the service returns', async () => {
    await expect(controller.update({ name: 'New Name' }, CALLER, REQUEST)).resolves.toEqual({
      id: 'user-1',
      name: 'New Name'
    })
  })

  it('lets the service refusal reach the caller', async () => {
    const refusal = new Error('refused')
    mockService.updateProfile.mockRejectedValue(refusal)

    await expect(controller.update({ name: 'New Name' }, CALLER, REQUEST)).rejects.toBe(refusal)
  })
})

describe('ProfileController routes', () => {
  it('serves the update on PATCH me', () => {
    const { prototype } = ProfileController
    expect(Reflect.getMetadata(PATH_METADATA, prototype.update)).toBe('me')
    expect(Reflect.getMetadata(METHOD_METADATA, prototype.update)).toBe(RequestMethod.PATCH)
  })
})
