/**
 * @fileoverview InvitationService.revokeInvitation — an account scheduled for deletion holds no
 * authority: it cannot withdraw an invitation, and nothing is read or removed on its behalf.
 *
 * @layer Test
 */

import { Test } from '@nestjs/testing'

import { InvitationService } from './invitation.service'
import { PasswordService } from './password.service'
import { SessionService } from './session.service'
import { TokenManagerService } from './token-manager.service'
import {
  BYMAX_AUTH_EMAIL_PROVIDER,
  BYMAX_AUTH_HOOKS,
  BYMAX_AUTH_OPTIONS,
  GUARDED_USER_REPOSITORY
} from '../bymax-auth.constants'
import { AUTH_ERROR_CODES } from '../errors/auth-error-codes'
import { AuthRedisService } from '../redis/auth-redis.service'
import { hooksRefProvider } from '../__tests__/hooks-ref-of'

describe('InvitationService.revokeInvitation for an account pending deletion', () => {
  it('refuses the revoker before any lookup', async () => {
    const redis = { get: jest.fn(), del: jest.fn() }
    const module = await Test.createTestingModule({
      providers: [
        InvitationService,
        {
          provide: BYMAX_AUTH_OPTIONS,
          useValue: {
            hmacKey: 'invitation-pending-deletion-spec-key',
            roles: { hierarchy: { admin: ['member'], member: [] as string[] } },
            invitations: { tokenTtlSeconds: 86_400 },
            sessions: { enabled: false },
            blockedStatuses: ['BANNED']
          }
        },
        {
          provide: GUARDED_USER_REPOSITORY,
          useValue: {
            findById: jest.fn().mockResolvedValue({
              id: 'inviter-1',
              role: 'admin',
              status: 'active',
              tenantId: 'tenant-1',
              deletionScheduledAt: new Date()
            })
          }
        },
        { provide: BYMAX_AUTH_EMAIL_PROVIDER, useValue: {} },
        hooksRefProvider(null),
        { provide: PasswordService, useValue: {} },
        { provide: SessionService, useValue: {} },
        { provide: TokenManagerService, useValue: {} },
        { provide: AuthRedisService, useValue: redis }
      ]
    }).compile()
    const service = module.get(InvitationService)

    await expect(
      service.revokeInvitation('inviter-1', 'invited@example.com', 'tenant-1')
    ).rejects.toMatchObject({
      response: { error: { code: AUTH_ERROR_CODES.INSUFFICIENT_ROLE } }
    })
    expect(redis.get).not.toHaveBeenCalled()
    expect(redis.del).not.toHaveBeenCalled()
  })
})
