/**
 * @fileoverview Booting the real module, an ownership hand-over to an account whose deletion is
 * scheduled is refused. The check reads the user repository through an optional dependency, so a
 * wiring mistake would turn it off without a sound; this boots the module as a host does.
 *
 * @layer Test
 */

import { Test } from '@nestjs/testing'

import {
  BYMAX_AUTH_MEMBERSHIP_REPOSITORY,
  BYMAX_AUTH_REDIS_CLIENT,
  BYMAX_AUTH_USER_REPOSITORY,
  BYMAX_AUTH_WORKSPACE_REPOSITORY
} from './bymax-auth.constants'
import { BymaxAuthModule } from './bymax-auth.module'
import type { BymaxAuthModuleOptions } from './interfaces/auth-module-options.interface'
import { MembershipService } from './services/membership.service'

const OPTIONS: BymaxAuthModuleOptions = {
  jwt: { secret: 'xY9!kL2@mN5#pQ8$rS1%tU4^vW7&zA0B' },
  roles: { hierarchy: { ADMIN: ['MEMBER'], MEMBER: [] } },
  rateLimit: { clientIpSource: 'peer' },
  workspaces: {
    enabled: true,
    roles: { hierarchy: { owner: ['viewer'], viewer: [] }, ownerRole: 'owner' }
  }
}

/** A complete user row, as the guarded repository requires, with the given due date. */
function row(deletionScheduledAt: Date | null): Record<string, unknown> {
  return {
    id: 'u2',
    tenantId: 'tenant-1',
    email: 'u2@example.com',
    name: 'U2',
    passwordHash: 'h',
    role: 'MEMBER',
    status: 'active',
    emailVerified: true,
    mfaEnabled: false,
    lastLoginAt: null,
    createdAt: new Date(0),
    deletionScheduledAt,
    deletionStartedAt: null
  }
}

const REF = { tenantId: 'tenant-1', workspaceId: 'ws-1' }

async function service(row: Record<string, unknown> | null): Promise<{
  service: MembershipService
  findById: jest.Mock
}> {
  const findById = jest.fn().mockResolvedValue(row)
  const module = await Test.createTestingModule({
    imports: [
      BymaxAuthModule.registerAsync({
        useFactory: () => OPTIONS,
        controllers: {},
        extraProviders: [
          { provide: BYMAX_AUTH_REDIS_CLIENT, useValue: { get: jest.fn(), set: jest.fn() } },
          { provide: BYMAX_AUTH_USER_REPOSITORY, useValue: { findById } },
          { provide: BYMAX_AUTH_WORKSPACE_REPOSITORY, useValue: {} },
          {
            provide: BYMAX_AUTH_MEMBERSHIP_REPOSITORY,
            useValue: {
              find: jest.fn().mockResolvedValue({
                ...REF,
                userId: 'u2',
                role: 'viewer',
                status: 'active',
                invitedByUserId: null,
                createdAt: new Date(0),
                updatedAt: new Date(0)
              })
            }
          }
        ]
      })
    ]
  }).compile()
  return { service: module.get(MembershipService, { strict: false }), findById }
}

describe('BymaxAuthModule: hand-over to an account scheduled for deletion', () => {
  // Scenario: the module is booted with the host's own user repository, and the receiver's row
  // carries a due date. Expected: the hand-over is refused, so the optional repository was wired.
  it('refuses the receiver through the repository the host provided', async () => {
    const { service: membership, findById } = await service(row(new Date('2030-01-08T00:00:00Z')))

    await expect(membership.assertTransferTarget(REF, 'u2')).rejects.toMatchObject({
      response: { error: { code: 'auth.validation' } }
    })
    expect(findById).toHaveBeenCalledWith({ id: 'u2', tenantId: 'tenant-1' })
  })

  it('accepts the receiver when the row carries no due date', async () => {
    const { service: membership } = await service(row(null))

    await expect(membership.assertTransferTarget(REF, 'u2')).resolves.toBeUndefined()
  })
})
