/**
 * @fileoverview `InvitationService` holds an invitation to `invitations.requiredRole` by judging the account
 * as the repository holds it when the call is made. Redeeming refuses an inviter below the role; creating and
 * revoking refuse a caller below it before they touch the store or send mail. Creating also refuses an inviter
 * out of good standing, with or without the option; with the option unset no role is judged.
 *
 * @layer Test
 */

import { Test } from '@nestjs/testing'
import {
  BYMAX_AUTH_EMAIL_PROVIDER,
  BYMAX_AUTH_OPTIONS,
  GUARDED_USER_REPOSITORY
} from '../bymax-auth.constants'
import { hooksRefProvider } from '../__tests__/hooks-ref-of'
import { AUTH_ERROR_CODES } from '../errors/auth-error-codes'
import { AuthException } from '../errors/auth-exception'
import { AuthRedisService } from '../redis/auth-redis.service'
import { InvitationService } from './invitation.service'
import { PasswordService } from './password.service'
import { SessionService } from './session.service'
import { TokenManagerService } from './token-manager.service'

const TOKEN = 'b'.repeat(64)
const TENANT = 'tenant-1'

const userRepo = { findById: jest.fn(), findByEmail: jest.fn(), create: jest.fn() }
const emailProvider = { sendInvitation: jest.fn() }
const redis = {
  get: jest.fn(),
  set: jest.fn(),
  del: jest.fn(),
  getdel: jest.fn(),
  eval: jest.fn().mockResolvedValue(1)
}
const passwords = {
  hash: jest.fn().mockResolvedValue('scrypt:salt:hash'),
  assertNotCompromised: jest.fn().mockResolvedValue(undefined),
  assertAcceptable: jest.fn().mockResolvedValue(undefined),
  assertLongEnough: jest.fn()
}
const hooks = { afterInvitationAccepted: jest.fn() }

/** Denormalized, as `hasRole` reads it: a role lists every role it includes. */
const HIERARCHY = { owner: ['admin', 'user'], admin: ['user'], user: [] as string[] }

/** Builds the service with the hierarchy above and the given `invitations` options. */
async function serviceWith(invitations: { requiredRole?: string }): Promise<InvitationService> {
  const options = {
    tenants: { mode: 'off' },
    hmacKey: 'required-role-spec-hmac-key',
    roles: { hierarchy: HIERARCHY },
    invitations: { tokenTtlSeconds: 86_400, ...invitations },
    sessions: { enabled: false },
    blockedStatuses: ['BANNED', 'INACTIVE', 'SUSPENDED']
  }
  const module = await Test.createTestingModule({
    providers: [
      InvitationService,
      { provide: BYMAX_AUTH_OPTIONS, useValue: options },
      { provide: GUARDED_USER_REPOSITORY, useValue: userRepo },
      { provide: BYMAX_AUTH_EMAIL_PROVIDER, useValue: emailProvider },
      hooksRefProvider(hooks),
      { provide: PasswordService, useValue: passwords },
      { provide: SessionService, useValue: { createSession: jest.fn() } },
      {
        provide: TokenManagerService,
        useValue: { readEpoch: jest.fn().mockResolvedValue(8), issueTokens: jest.fn() }
      },
      { provide: AuthRedisService, useValue: redis }
    ]
  }).compile()
  return module.get(InvitationService)
}

/** The inviter as the repository holds them now. */
function inviterHolding(role: string): void {
  userRepo.findById.mockResolvedValue({
    id: 'inviter-1',
    email: 'inviter@example.com',
    name: 'Inviter',
    status: 'active',
    role,
    tenantId: TENANT
  })
}

/** Redeems an invitation to `user` that was stored while its author still held the role. */
function redeem(service: InvitationService): Promise<unknown> {
  redis.getdel.mockResolvedValue(
    JSON.stringify({
      email: 'invited@example.com',
      role: 'user',
      tenantId: TENANT,
      inviterUserId: 'inviter-1',
      createdAt: '2026-01-01T00:00:00.000Z'
    })
  )
  return service.acceptInvitation(
    { token: TOKEN, name: 'Invited User', password: 'Secure123!' },
    '1.2.3.4',
    'spec',
    {}
  )
}

describe('InvitationService — invitations.requiredRole', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    redis.get.mockResolvedValue(null)
    redis.eval.mockResolvedValue(1)
    userRepo.findByEmail.mockResolvedValue(null)
    userRepo.create.mockResolvedValue({
      id: 'new-1',
      email: 'invited@example.com',
      name: 'Invited User',
      role: 'user',
      status: 'active',
      tenantId: TENANT,
      emailVerified: true,
      mfaEnabled: false,
      lastLoginAt: null,
      createdAt: new Date('2026-01-01')
    })
  })

  describe('redeeming an invitation', () => {
    it('refuses one whose inviter was demoted below the required role', async () => {
      const service = await serviceWith({ requiredRole: 'admin' })
      inviterHolding('user')

      await expect(redeem(service)).rejects.toMatchObject({
        response: { error: { code: AUTH_ERROR_CODES.INVALID_INVITATION_TOKEN } }
      })
      expect(userRepo.create).not.toHaveBeenCalled()
    })

    it('accepts one whose inviter holds exactly the required role', async () => {
      const service = await serviceWith({ requiredRole: 'admin' })
      inviterHolding('admin')

      await expect(redeem(service)).resolves.toBeUndefined()
      expect(userRepo.create).toHaveBeenCalledTimes(1)
    })

    it('accepts one whose inviter is above the required role through the hierarchy', async () => {
      const service = await serviceWith({ requiredRole: 'admin' })
      inviterHolding('owner')

      await expect(redeem(service)).resolves.toBeUndefined()
      expect(userRepo.create).toHaveBeenCalledTimes(1)
    })

    it('changes nothing while the option is unset', async () => {
      const service = await serviceWith({})
      inviterHolding('user')

      await expect(redeem(service)).resolves.toBeUndefined()
      expect(userRepo.create).toHaveBeenCalledTimes(1)
    })
  })

  describe('creating an invitation through the service', () => {
    const invite = (service: InvitationService): Promise<void> =>
      service.invite('inviter-1', 'invited@example.com', 'user', TENANT)

    it('refuses an inviter below the required role before anything is stored or mailed', async () => {
      const service = await serviceWith({ requiredRole: 'admin' })
      inviterHolding('user')

      await expect(invite(service)).rejects.toMatchObject({
        response: { error: { code: AUTH_ERROR_CODES.INSUFFICIENT_ROLE } }
      })
      expect(redis.eval).not.toHaveBeenCalled()
      expect(emailProvider.sendInvitation).not.toHaveBeenCalled()
    })

    it('leaves a pending invitation for the address untouched when it refuses', async () => {
      const service = await serviceWith({ requiredRole: 'admin' })
      inviterHolding('user')
      redis.get.mockResolvedValue('a'.repeat(64))

      await expect(invite(service)).rejects.toBeInstanceOf(AuthException)
      expect(redis.eval).not.toHaveBeenCalled()
      expect(redis.del).not.toHaveBeenCalled()
    })

    it.each(['admin', 'owner'])(
      'admits an inviter holding %s, the role or above it',
      async (role) => {
        const service = await serviceWith({ requiredRole: 'admin' })
        inviterHolding(role)

        await expect(invite(service)).resolves.toBeUndefined()
        expect(emailProvider.sendInvitation).toHaveBeenCalledTimes(1)
      }
    )

    it('changes nothing while the option is unset', async () => {
      const service = await serviceWith({})
      inviterHolding('user')

      await expect(invite(service)).resolves.toBeUndefined()
      expect(emailProvider.sendInvitation).toHaveBeenCalledTimes(1)
    })

    it('refuses an inviter who is not in good standing, before anything is stored or mailed', async () => {
      const service = await serviceWith({})
      userRepo.findById.mockResolvedValue({
        id: 'inviter-1',
        email: 'inviter@example.com',
        name: 'Inviter',
        status: 'SUSPENDED',
        role: 'admin',
        tenantId: TENANT
      })

      await expect(invite(service)).rejects.toMatchObject({
        response: { error: { code: AUTH_ERROR_CODES.INSUFFICIENT_ROLE } }
      })
      expect(redis.eval).not.toHaveBeenCalled()
      expect(emailProvider.sendInvitation).not.toHaveBeenCalled()
    })
  })

  describe('revoking an invitation through the service', () => {
    const revoke = (service: InvitationService): Promise<boolean> =>
      service.revokeInvitation('inviter-1', 'invited@example.com', TENANT)

    it.each([
      ['no invitation pending', null],
      ['an invitation pending', 'a'.repeat(64)]
    ])('refuses a revoker below the required role the same way with %s', async (_label, index) => {
      const service = await serviceWith({ requiredRole: 'admin' })
      inviterHolding('user')
      redis.get.mockResolvedValue(index)

      await expect(revoke(service)).rejects.toMatchObject({
        response: { error: { code: AUTH_ERROR_CODES.INSUFFICIENT_ROLE } }
      })
      expect(redis.get).not.toHaveBeenCalled()
      expect(redis.eval).not.toHaveBeenCalled()
    })

    it.each(['admin', 'owner'])(
      'admits a revoker holding %s, the role or above it',
      async (role) => {
        const service = await serviceWith({ requiredRole: 'admin' })
        inviterHolding(role)

        await expect(revoke(service)).resolves.toBe(false)
        expect(redis.get).toHaveBeenCalledTimes(1)
      }
    )

    it('changes nothing while the option is unset', async () => {
      const service = await serviceWith({})
      inviterHolding('user')

      await expect(revoke(service)).resolves.toBe(false)
      expect(redis.get).toHaveBeenCalledTimes(1)
    })
  })
})
