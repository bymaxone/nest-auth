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
import { AUTH_ERROR_CODES } from '../errors/auth-error-codes'
import type { TenantsMode } from '../interfaces/tenants-options.interface'
import { AuthRedisService } from '../redis/auth-redis.service'
import { hooksRefProvider } from '../__tests__/hooks-ref-of'

const TOKEN = 'a'.repeat(64)
const DTO = { token: TOKEN, name: 'Jane', password: 'Secure123!' }

async function build(
  mode: TenantsMode,
  stored: string | null,
  withGate = true
): Promise<{
  service: InvitationService
  redis: { get: jest.Mock; getdel: jest.Mock }
  gate: { assertUsable: jest.Mock }
  password: { assertAcceptable: jest.Mock }
}> {
  const redis = {
    get: jest.fn().mockResolvedValue(stored),
    getdel: jest.fn().mockResolvedValue(null)
  }
  const gate = { assertUsable: jest.fn().mockResolvedValue(undefined) }
  const password = { assertAcceptable: jest.fn().mockRejectedValue(new Error('stop after tenant')) }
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
          tenants: { mode, reservedLabels: [], cacheTtlSeconds: 30, minDeletionDelayDays: 1 }
        }
      },
      { provide: GUARDED_USER_REPOSITORY, useValue: {} },
      { provide: BYMAX_AUTH_EMAIL_PROVIDER, useValue: {} },
      hooksRefProvider(null),
      { provide: PasswordService, useValue: password },
      { provide: SessionService, useValue: {} },
      { provide: TokenManagerService, useValue: {} },
      { provide: AuthRedisService, useValue: redis },
      ...(withGate ? [{ provide: TenantGateService, useValue: gate }] : [])
    ]
  }).compile()
  return { service: module.get(InvitationService), redis, gate, password }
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

  const RECORD = JSON.stringify({
    email: 'jane@example.com',
    role: 'member',
    tenantId: 'tenant-1',
    inviterUserId: 'inviter-1',
    createdAt: '2026-01-01T00:00:00.000Z'
  })

  it('refuses with FEATURE_NOT_CONFIGURED and leaves the invitation unspent in enforce with no gate', async () => {
    // Scenario: a readable invitation, tenants.mode 'enforce', no TenantGateService built.
    // Expected: FEATURE_NOT_CONFIGURED; the password screen and the single-use consume never run.
    const { service, redis, password } = await build('enforce', RECORD, false)

    await expect(service.acceptInvitation(DTO, '127.0.0.1', 'spec', HEADERS)).rejects.toMatchObject(
      { response: { error: { code: AUTH_ERROR_CODES.FEATURE_NOT_CONFIGURED } } }
    )

    expect(password.assertAcceptable).not.toHaveBeenCalled()
    expect(redis.getdel).not.toHaveBeenCalled()
  })

  it('goes on to the password screen with no gate in observe', async () => {
    // Scenario: a readable invitation, no gate, tenants.mode 'observe'.
    // Expected: the tenant step admits and the flow reaches the password screen.
    const { service, password } = await build('observe', RECORD, false)

    await expect(service.acceptInvitation(DTO, '127.0.0.1', 'spec', HEADERS)).rejects.toThrow(
      'stop after tenant'
    )

    expect(password.assertAcceptable).toHaveBeenCalledTimes(1)
  })

  it('goes on to the password screen with no gate when the mode is off', async () => {
    // Scenario: no gate, tenants.mode 'off' (the record is not even read).
    // Expected: the flow reaches the password screen.
    const { service, password } = await build('off', RECORD, false)

    await expect(service.acceptInvitation(DTO, '127.0.0.1', 'spec', HEADERS)).rejects.toThrow(
      'stop after tenant'
    )

    expect(password.assertAcceptable).toHaveBeenCalledTimes(1)
  })
})
