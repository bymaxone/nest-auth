/**
 * @fileoverview Tests for the host's `afterInvitationAccepted` hook on the tenant invitation
 * accept: a failure of the hook, however it fails, never changes the answer.
 *
 * @layer Test
 */

import { Logger } from '@nestjs/common'
import { Test } from '@nestjs/testing'

import { expectEvent } from '../__tests__/log-events'
import { InvitationService } from './invitation.service'
import { PasswordService } from './password.service'
import { SessionService } from './session.service'
import { TokenManagerService } from './token-manager.service'
import {
  BYMAX_AUTH_EMAIL_PROVIDER,
  BYMAX_AUTH_OPTIONS,
  GUARDED_USER_REPOSITORY
} from '../bymax-auth.constants'
import { AuthRedisService } from '../redis/auth-redis.service'
import { AuthHooksRef } from '../utils/auth-hooks-ref'
import { hooksRefOf } from '../__tests__/hooks-ref-of'

const TOKEN = 'a'.repeat(64)
const RESULT = { user: { id: 'new-user-1' }, accessToken: 'access.jwt', rawRefreshToken: 'raw' }
const OPTIONS = {
  tenants: { mode: 'off' },
  hmacKey: 'invitation-hook-spec-key',
  roles: { hierarchy: { admin: ['member'], member: [] as string[] } },
  invitations: { tokenTtlSeconds: 86_400 },
  sessions: { enabled: false },
  blockedStatuses: ['BANNED']
}

// A script that removed one key, as Redis answers it.
const answersOne = (): Promise<number> => Promise.resolve(1)

/** The service with a hook that fails the way `fail` says, and the account it creates. */
const tokenManager = (): object => ({
  readEpoch: jest.fn().mockResolvedValue(0),
  issueTokens: jest.fn().mockResolvedValue(RESULT)
})

async function serviceWith(
  afterInvitationAccepted: (() => void) | null
): Promise<InvitationService> {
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
      { provide: BYMAX_AUTH_OPTIONS, useValue: OPTIONS },
      {
        provide: GUARDED_USER_REPOSITORY,
        useValue: {
          findById: jest.fn().mockResolvedValue(inviter),
          findByEmail: jest.fn().mockResolvedValue(null),
          create: jest.fn().mockResolvedValue(created)
        }
      },
      { provide: BYMAX_AUTH_EMAIL_PROVIDER, useValue: {} },
      {
        provide: AuthHooksRef,
        useValue: hooksRefOf(afterInvitationAccepted === null ? null : { afterInvitationAccepted })
      },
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
        useValue: tokenManager()
      },
      {
        provide: AuthRedisService,
        useValue: { getdel: jest.fn().mockResolvedValue(stored), eval: answersOne }
      }
    ]
  }).compile()
  return module.get(InvitationService)
}

describe('InvitationService afterInvitationAccepted hook', () => {
  afterEach(() => {
    jest.restoreAllMocks()
  })

  const accept = (service: InvitationService): Promise<unknown> =>
    service.acceptInvitation(
      { token: TOKEN, name: 'Invited User', password: 'Secure123!' },
      '1.2.3.4',
      'jest',
      {}
    )

  it('answers the acceptance when the hook throws synchronously, and logs it', async () => {
    const logged = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined)
    const service = await serviceWith(() => {
      throw new Error('hook broke')
    })

    await expect(accept(service)).resolves.toBe(RESULT)

    expectEvent(logged, 'AUTH_HOOK_FAILED', { hook: 'afterInvitationAccepted', how: 'threw' }, [
      'hook broke'
    ])
  })

  it('answers the acceptance when the hook rejects, and logs it', async () => {
    const logged = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined)
    const service = await serviceWith(() => Promise.reject(new Error('hook down')))

    await expect(accept(service)).resolves.toBe(RESULT)
    await new Promise((resolve) => setImmediate(resolve))

    expectEvent(logged, 'AUTH_HOOK_FAILED', { hook: 'afterInvitationAccepted', how: 'rejected' }, [
      'hook down'
    ])
  })

  it('answers the acceptance without logging a failure when there is no hooks container', async () => {
    const logged = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined)
    const service = await serviceWith(null)

    await expect(accept(service)).resolves.toBe(RESULT)

    expect(logged).not.toHaveBeenCalled()
  })
})
