/**
 * @fileoverview Tests for the withdrawal of the tenant invitation addressed to an account that is being removed: no revoker
 * is judged, the index is the one the address maps to, and a replaced invitation is read again, three times at most.
 *
 * @layer Test
 */

import { Logger } from '@nestjs/common'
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
import { hmacSha256 } from '../crypto/secure-token'
import { AUTH_ERROR_CODES } from '../errors/auth-error-codes'
import { AuthRedisService } from '../redis/auth-redis.service'
import { WITHDRAW_INVITATION_SCRIPT } from '../redis/withdraw-invitation.script'
import { hooksRefProvider } from '../__tests__/hooks-ref-of'

const HMAC_KEY = 'invitation-withdraw-for-spec-key'
const TOKEN_HASH = 'b'.repeat(64)
const STORED = JSON.stringify({
  email: 'invited@example.com',
  role: 'admin',
  tenantId: 'tenant-1',
  inviterUserId: 'inviter-1',
  createdAt: '2026-01-01T00:00:00.000Z'
})
const OPTIONS = {
  hmacKey: HMAC_KEY,
  roles: { hierarchy: { admin: ['member'], member: [] as string[] } },
  invitations: { tokenTtlSeconds: 86_400 },
  sessions: { enabled: false },
  blockedStatuses: ['BANNED']
}

const redis = { get: jest.fn(), del: jest.fn(), getdel: jest.fn(), eval: jest.fn() }
const userRepo = { findById: jest.fn(), findByEmail: jest.fn(), create: jest.fn() }

describe('InvitationService.withdrawInvitationFor', () => {
  let service: InvitationService
  let indexKey: string

  beforeEach(async () => {
    jest.resetAllMocks()
    indexKey = `invidx:tenant-1:${hmacSha256('invited@example.com', HMAC_KEY)}`
    redis.get.mockImplementation((key: string) =>
      Promise.resolve(key === indexKey ? TOKEN_HASH : STORED)
    )
    redis.eval.mockResolvedValue(1)
    const module = await Test.createTestingModule({
      providers: [
        InvitationService,
        { provide: BYMAX_AUTH_OPTIONS, useValue: OPTIONS },
        { provide: GUARDED_USER_REPOSITORY, useValue: userRepo },
        { provide: BYMAX_AUTH_EMAIL_PROVIDER, useValue: {} },
        hooksRefProvider(null),
        { provide: PasswordService, useValue: {} },
        { provide: SessionService, useValue: {} },
        { provide: TokenManagerService, useValue: {} },
        { provide: AuthRedisService, useValue: redis }
      ]
    }).compile()
    service = module.get(InvitationService)
    jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined)
  })

  afterEach(() => {
    jest.restoreAllMocks()
  })

  // Scenario: an address with capitals and spaces has an invitation of a role no caller is judged against. Expected: it is removed with its index in one script and no user is read.
  it('removes the invitation of the normalized address without judging a revoker', async () => {
    await expect(service.withdrawInvitationFor('tenant-1', '  Invited@Example.COM ')).resolves.toBe(
      true
    )

    expect(redis.eval.mock.calls).toEqual([
      [WITHDRAW_INVITATION_SCRIPT, [indexKey, `inv:${TOKEN_HASH}`], [TOKEN_HASH, STORED]]
    ])
    expect(userRepo.findById).not.toHaveBeenCalled()
  })

  // Scenario: the address has no invitation. Expected: `false` and no write.
  it('answers false and writes nothing when the address has no invitation', async () => {
    redis.get.mockResolvedValue(null)

    await expect(service.withdrawInvitationFor('tenant-1', 'invited@example.com')).resolves.toBe(
      false
    )
    expect(redis.eval).not.toHaveBeenCalled()
  })

  // Scenario: the invitation is addressed to the same address in another tenant. Expected: the other tenant's index is never read.
  it('reads only the index of the tenant it was given', async () => {
    await service.withdrawInvitationFor('tenant-2', 'invited@example.com')

    const otherKey = `invidx:tenant-2:${hmacSha256('invited@example.com', HMAC_KEY)}`
    expect(redis.get.mock.calls[0]).toEqual([otherKey])
  })

  // Scenario: the address changes before every attempt. Expected: `auth.too_many_requests` after three reads of the index.
  it('refuses after three attempts while the address keeps changing', async () => {
    redis.eval.mockResolvedValue(-1)

    await expect(
      service.withdrawInvitationFor('tenant-1', 'invited@example.com')
    ).rejects.toMatchObject({
      response: { error: { code: AUTH_ERROR_CODES.TOO_MANY_REQUESTS } }
    })
    expect(redis.get.mock.calls.filter(([key]) => key === indexKey)).toHaveLength(3)
  })
})
