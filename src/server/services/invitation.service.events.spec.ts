/**
 * @fileoverview Accepting an invitation records `register` then `login`, both through `invitation`, before
 * the session opens, so a refused append in required mode leaves none; a refused invitation records nothing.
 *
 * @layer Test
 */

import { Test } from '@nestjs/testing'

import {
  BYMAX_AUTH_EMAIL_PROVIDER,
  BYMAX_AUTH_HOOKS,
  BYMAX_AUTH_OPTIONS,
  GUARDED_USER_REPOSITORY
} from '../bymax-auth.constants'
import { AuthRedisService } from '../redis/auth-redis.service'
import { AuthEventsRecorder } from './auth-events.recorder'
import { InvitationService } from './invitation.service'
import { PasswordService } from './password.service'
import { SessionService } from './session.service'
import { TokenManagerService } from './token-manager.service'

const STORED = JSON.stringify({
  email: 'invited@example.com',
  role: 'member',
  tenantId: 'tenant-1',
  inviterUserId: 'inviter-1',
  createdAt: '2026-01-01T00:00:00.000Z'
})
const CREATED = {
  id: 'user-2',
  email: 'Invited@Example.com',
  name: 'Invited',
  role: 'member',
  status: 'active',
  tenantId: 'tenant-1',
  emailVerified: true,
  passwordHash: 'h',
  mfaEnabled: false,
  lastLoginAt: null,
  createdAt: new Date('2026-01-01')
}

describe('InvitationService.acceptInvitation — the sign-in record', () => {
  const settleEvent = jest.fn()
  const issueTokens = jest.fn()
  const findById = jest.fn()
  const getdel = jest.fn()
  let service: InvitationService

  beforeEach(async () => {
    jest.resetAllMocks()
    settleEvent.mockResolvedValue(undefined)
    issueTokens.mockResolvedValue({ accessToken: 'a', rawRefreshToken: 'r' })
    getdel.mockResolvedValue(STORED)
    findById.mockResolvedValue({
      id: 'inviter-1',
      status: 'active',
      role: 'admin',
      tenantId: 'tenant-1'
    })
    const module = await Test.createTestingModule({
      providers: [
        InvitationService,
        {
          provide: BYMAX_AUTH_OPTIONS,
          useValue: {
            hmacKey: 'k',
            roles: { hierarchy: { admin: ['member'], member: [] } },
            sessions: { enabled: false },
            blockedStatuses: ['BANNED']
          }
        },
        {
          provide: GUARDED_USER_REPOSITORY,
          useValue: {
            findById,
            findByEmail: jest.fn().mockResolvedValue(null),
            create: jest.fn().mockResolvedValue(CREATED)
          }
        },
        { provide: BYMAX_AUTH_EMAIL_PROVIDER, useValue: {} },
        { provide: BYMAX_AUTH_HOOKS, useValue: {} },
        {
          provide: PasswordService,
          useValue: {
            assertAcceptable: jest.fn().mockResolvedValue(undefined),
            hash: jest.fn().mockResolvedValue('hash')
          }
        },
        { provide: SessionService, useValue: { createSession: jest.fn() } },
        {
          provide: TokenManagerService,
          useValue: { readEpoch: jest.fn().mockResolvedValue(1), issueTokens }
        },
        {
          provide: AuthRedisService,
          useValue: { getdel, del: jest.fn(), get: jest.fn(), eval: jest.fn().mockResolvedValue(1) }
        },
        { provide: AuthEventsRecorder, useValue: { settle: settleEvent } }
      ]
    }).compile()
    service = module.get(InvitationService)
  })

  const accept = (): Promise<unknown> =>
    service.acceptInvitation(
      { token: 'a'.repeat(64), name: 'Invited', password: 'Secure123!' },
      '1.2.3.4',
      'UA',
      {}
    )

  // Scenario: a valid invitation. Expected: register then login through invitation with the normalized
  // address, both stored before the tokens are issued.
  it('records register then login before the session', async () => {
    await accept()

    expect(settleEvent.mock.calls.map(([event]) => [event.type, event.via])).toEqual([
      ['register', 'invitation'],
      ['login', 'invitation']
    ])
    expect(settleEvent).toHaveBeenLastCalledWith({
      type: 'login',
      plane: 'dashboard',
      tenantId: 'tenant-1',
      userId: 'user-2',
      email: 'invited@example.com',
      via: 'invitation',
      ip: '1.2.3.4',
      userAgent: 'UA'
    })
    expect(settleEvent.mock.invocationCallOrder[1]!).toBeLessThan(
      issueTokens.mock.invocationCallOrder[0]!
    )
  })

  // Scenario: the store refuses the append. Expected: the refusal reaches the caller and no session opens.
  it('opens no session when the append is refused', async () => {
    settleEvent.mockRejectedValue(new Error('refused'))

    await expect(accept()).rejects.toThrow('refused')

    expect(issueTokens).not.toHaveBeenCalled()
  })

  // Scenario: an unknown token. Expected: nothing recorded.
  it('records nothing for a token that matches no invitation', async () => {
    getdel.mockResolvedValue(null)

    await expect(accept()).rejects.toThrow()

    expect(settleEvent).not.toHaveBeenCalled()
  })
})
