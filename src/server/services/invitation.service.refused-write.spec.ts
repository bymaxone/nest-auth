/**
 * @fileoverview What the tenant invitation accept names when the session write is refused: the
 * code its route declares, passed to the token manager that raises it.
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
import { AuthException } from '../errors/auth-exception'
import { AuthRedisService } from '../redis/auth-redis.service'
import { hooksRefProvider } from '../__tests__/hooks-ref-of'

const TOKEN = 'a'.repeat(64)
const OPTIONS = {
  tenants: { mode: 'off' },
  hmacKey: 'invitation-refused-write-spec-key',
  roles: { hierarchy: { admin: ['member'], member: [] as string[] } },
  invitations: { tokenTtlSeconds: 86_400 },
  sessions: { enabled: false },
  blockedStatuses: ['BANNED']
}

/** The module of an invitation accept whose token manager is `tokens`, with an invited account stored. */
async function serviceWith(tokens: object, createSession?: jest.Mock): Promise<InvitationService> {
  const stored = JSON.stringify({
    email: 'invited@example.com',
    role: 'member',
    tenantId: 'tenant-1',
    inviterUserId: 'inviter-1',
    createdAt: '2026-01-01T00:00:00.000Z'
  })
  const inviter = { id: 'inviter-1', role: 'admin', status: 'active', tenantId: 'tenant-1' }
  const created = { id: 'new-user-1', email: 'invited@example.com', tenantId: 'tenant-1' }
  const module = await Test.createTestingModule({
    providers: [
      InvitationService,
      {
        provide: BYMAX_AUTH_OPTIONS,
        useValue: { ...OPTIONS, sessions: { enabled: createSession !== undefined } }
      },
      {
        provide: GUARDED_USER_REPOSITORY,
        useValue: {
          findById: jest.fn().mockResolvedValue(inviter),
          findByEmail: jest.fn().mockResolvedValue(null),
          create: jest.fn().mockResolvedValue(created)
        }
      },
      { provide: BYMAX_AUTH_EMAIL_PROVIDER, useValue: {} },
      hooksRefProvider(null),
      {
        provide: PasswordService,
        useValue: {
          assertAcceptable: jest.fn().mockResolvedValue(undefined),
          hash: jest.fn().mockResolvedValue('hash')
        }
      },
      { provide: SessionService, useValue: { createSession: createSession ?? jest.fn() } },
      { provide: TokenManagerService, useValue: tokens },
      {
        provide: AuthRedisService,
        useValue: { getdel: jest.fn().mockResolvedValue(stored), eval: () => Promise.resolve(1) }
      }
    ]
  }).compile()
  return module.get(InvitationService)
}

describe('InvitationService.acceptInvitation session write', () => {
  // Scenario: an invitation is accepted. Expected: the session is issued under the epoch read for
  // the new account, and a refused write is named `invalid_invitation_token`. Why: that is the code
  // this route declares; any other would reach the caller as an answer the route never gives.
  it('names the invitation code for a refused session write', async () => {
    const issueTokens = jest.fn().mockResolvedValue({ user: { id: 'new-user-1' } })
    const service = await serviceWith({ readEpoch: jest.fn().mockResolvedValue(5), issueTokens })

    await service.acceptInvitation(
      { token: TOKEN, name: 'Invited User', password: 'Secure123!' },
      '1.2.3.4',
      'jest',
      {}
    )

    expect(issueTokens).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'new-user-1' }),
      '1.2.3.4',
      'jest',
      5,
      expect.objectContaining({ refusedWith: AUTH_ERROR_CODES.INVALID_INVITATION_TOKEN })
    )
  })

  // Scenario: the session store answers 503 because the row of an eviction was refused. Expected: the
  // accept raises that 503 and returns no tokens.
  it('raises the 503 of a refused session and returns no tokens', async () => {
    const refusal = new AuthException(AUTH_ERROR_CODES.SERVICE_UNAVAILABLE)
    const createSession = jest.fn().mockRejectedValue(refusal)
    const tokens = {
      readEpoch: jest.fn().mockResolvedValue(5),
      issueTokens: jest
        .fn()
        .mockResolvedValue({ user: { id: 'new-user-1' }, rawRefreshToken: 'raw' })
    }
    const service = await serviceWith(tokens, createSession)

    const call = service.acceptInvitation(
      { token: TOKEN, name: 'Invited User', password: 'Secure123!' },
      '1.2.3.4',
      'jest',
      {}
    )

    await expect(call).rejects.toBe(refusal)
    expect(createSession).toHaveBeenCalledTimes(1)
  })
})
