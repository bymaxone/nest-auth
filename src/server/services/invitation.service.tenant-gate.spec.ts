/**
 * @fileoverview InvitationService.acceptInvitation — the peek that names the invited tenant before
 * the invitation is consumed: what it reads, when it asks the tenant gate, and what it leaves alone.
 *
 * @layer Test
 */

import { Test } from '@nestjs/testing'

import { InvitationService } from './invitation.service'
import { PasswordService } from './password.service'
import { SessionService } from './session.service'
import { TenantGateService } from './tenant-gate.service'
import { TokenManagerService } from './token-manager.service'
import {
  BYMAX_AUTH_EMAIL_PROVIDER,
  BYMAX_AUTH_OPTIONS,
  GUARDED_USER_REPOSITORY
} from '../bymax-auth.constants'
import type { TenantsMode } from '../interfaces/tenants-options.interface'
import { AuthRedisService } from '../redis/auth-redis.service'
import { hooksRefProvider } from '../__tests__/hooks-ref-of'

const TOKEN = 'a'.repeat(64)
const DTO = { token: TOKEN, name: 'Jane', password: 'Secure123!' }

async function build(
  mode: TenantsMode,
  stored: string | null
): Promise<{
  service: InvitationService
  redis: { get: jest.Mock; getdel: jest.Mock }
  gate: { assertUsable: jest.Mock }
}> {
  const redis = {
    get: jest.fn().mockResolvedValue(stored),
    getdel: jest.fn().mockResolvedValue(null)
  }
  const gate = { assertUsable: jest.fn().mockResolvedValue(undefined) }
  const module = await Test.createTestingModule({
    providers: [
      InvitationService,
      {
        provide: BYMAX_AUTH_OPTIONS,
        useValue: {
          hmacKey: 'invitation-tenant-gate-spec-key',
          roles: { hierarchy: { admin: ['member'], member: [] as string[] } },
          invitations: { tokenTtlSeconds: 86_400 },
          sessions: { enabled: false },
          blockedStatuses: ['BANNED'],
          tenants: { mode }
        }
      },
      { provide: GUARDED_USER_REPOSITORY, useValue: {} },
      { provide: BYMAX_AUTH_EMAIL_PROVIDER, useValue: {} },
      hooksRefProvider(null),
      { provide: PasswordService, useValue: {} },
      { provide: SessionService, useValue: {} },
      { provide: TokenManagerService, useValue: {} },
      { provide: AuthRedisService, useValue: redis },
      { provide: TenantGateService, useValue: gate }
    ]
  }).compile()
  return { service: module.get(InvitationService), redis, gate }
}

const HEADERS = { 'user-agent': 'spec' }

describe('InvitationService.acceptInvitation tenant gate peek', () => {
  it('does not read the record when the tenant mode is off', async () => {
    const { service, redis, gate } = await build('off', '{"tenantId":"tenant-1"}')

    await expect(service.acceptInvitation(DTO, '127.0.0.1', 'spec', HEADERS)).rejects.toThrow()

    expect(redis.get).not.toHaveBeenCalled()
    expect(gate.assertUsable).not.toHaveBeenCalled()
  })

  it('asks no one when there is no record', async () => {
    const { service, redis, gate } = await build('observe', null)

    await expect(service.acceptInvitation(DTO, '127.0.0.1', 'spec', HEADERS)).rejects.toThrow()

    expect(redis.get).toHaveBeenCalledTimes(1)
    expect(gate.assertUsable).not.toHaveBeenCalled()
  })

  it('asks no one when the record is not JSON', async () => {
    const { service, redis, gate } = await build('observe', '{not-valid-json}')

    await expect(service.acceptInvitation(DTO, '127.0.0.1', 'spec', HEADERS)).rejects.toThrow()

    expect(gate.assertUsable).not.toHaveBeenCalled()
    expect(redis.get).toHaveBeenCalledTimes(1)
  })

  it('asks no one when the record is JSON of another shape', async () => {
    const { service, gate } = await build('observe', '{"tenantId":42}')

    await expect(service.acceptInvitation(DTO, '127.0.0.1', 'spec', HEADERS)).rejects.toThrow()

    expect(gate.assertUsable).not.toHaveBeenCalled()
  })
})
