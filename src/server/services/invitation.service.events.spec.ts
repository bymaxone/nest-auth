/**
 * @fileoverview Accepting an invitation records `register` then `login`, both through `invitation`, before
 * the session opens, so a refused append in required mode leaves none; a refused invitation records nothing.
 *
 * @layer Test
 */

import type { Provider } from '@nestjs/common'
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
import { hooksRefProvider } from '../__tests__/hooks-ref-of'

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
  const readEpoch = jest.fn()
  const findById = jest.fn()
  const getdel = jest.fn()
  let service: InvitationService

  /** The service over doubles, with the recorder in place. */
  const providers = (): Provider[] => [
    InvitationService,
    {
      provide: BYMAX_AUTH_OPTIONS,
      useValue: {
        hmacKey: 'k',
        tenants: { mode: 'off' },
        roles: { hierarchy: { admin: ['member'], member: [] } },
        invitations: {},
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
    hooksRefProvider({}),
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
      useValue: { readEpoch, issueTokens }
    },
    {
      provide: AuthRedisService,
      useValue: { getdel, del: jest.fn(), get: jest.fn(), eval: jest.fn().mockResolvedValue(1) }
    },
    { provide: AuthEventsRecorder, useValue: { settle: settleEvent } }
  ]

  beforeEach(async () => {
    jest.resetAllMocks()
    settleEvent.mockResolvedValue(undefined)
    readEpoch.mockResolvedValue(1)
    issueTokens.mockResolvedValue({ accessToken: 'a', rawRefreshToken: 'r' })
    getdel.mockResolvedValue(STORED)
    findById.mockResolvedValue({
      id: 'inviter-1',
      status: 'active',
      role: 'admin',
      tenantId: 'tenant-1'
    })
    const module = await Test.createTestingModule({ providers: providers() }).compile()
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
      email: 'Invited@Example.com',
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

  // Scenario: the epoch read rejects after the account exists. Expected: the epoch error reaches the
  // caller, `register` is stored, and no `login` and no session follow.
  it('stores register and no login when the epoch read rejects', async () => {
    readEpoch.mockRejectedValue(new Error('epoch down'))

    await expect(accept()).rejects.toThrow('epoch down')

    expect(settleEvent.mock.calls.map(([event]) => event.type)).toEqual(['register'])
    expect(issueTokens).not.toHaveBeenCalled()
  })

  // Scenario: a valid invitation. Expected: the epoch is asked for before the store is.
  it('asks for the epoch before it appends register', async () => {
    await accept()

    expect(readEpoch.mock.invocationCallOrder[0]!).toBeLessThan(
      settleEvent.mock.invocationCallOrder[0]!
    )
  })

  // Scenario: the store refuses `register` while the epoch read rejects too. Expected: the refusal
  // reaches the caller, no session opens, and no rejection is left unhandled.
  it('opens no session and leaves no unhandled rejection when the store and the epoch read fail', async () => {
    settleEvent.mockRejectedValue(new Error('refused'))
    readEpoch.mockRejectedValue(new Error('epoch down'))
    const unhandled: unknown[] = []
    const listener = (reason: unknown): number => unhandled.push(reason)
    process.on('unhandledRejection', listener)

    try {
      await expect(accept()).rejects.toThrow('refused')
      await new Promise((resolve) => setImmediate(resolve))
    } finally {
      process.off('unhandledRejection', listener)
    }

    expect(unhandled).toEqual([])
    expect(issueTokens).not.toHaveBeenCalled()
  })
})
