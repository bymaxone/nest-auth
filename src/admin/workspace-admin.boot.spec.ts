/**
 * @fileoverview `WorkspaceAdminService` booted through the two real modules: the reads answer from a real
 * store and a real invitation index, and a host without workspaces gets no service.
 *
 * @layer Test
 */

/// <reference path="../../test/e2e/ioredis-mock.d.ts" />

import RedisMock from 'ioredis-mock'
import { Test, type TestingModule } from '@nestjs/testing'
import type { DynamicModule } from '@nestjs/common'

import {
  BYMAX_AUTH_EMAIL_PROVIDER,
  BYMAX_AUTH_MEMBERSHIP_REPOSITORY,
  BYMAX_AUTH_REDIS_CLIENT,
  BYMAX_AUTH_USER_REPOSITORY,
  BYMAX_AUTH_WORKSPACE_REPOSITORY,
  BymaxAuthModule,
  WorkspaceInvitationService
} from '@bymax-one/nest-auth'
import { createInMemoryWorkspaceStore } from '@bymax-one/nest-auth/testing'

import { completeEmailProvider } from '../server/__tests__/complete-email-provider'

import { BymaxAuthAdminModule } from './bymax-auth-admin.module'
import { WorkspaceAdminService } from './workspace-admin.service'

const TENANT = 't1'
const ACTOR = { plane: 'dashboard', userId: 'admin-1', role: 'ADMIN', tenantId: TENANT } as const
const PLATFORM = { plane: 'platform', userId: 'p1', role: 'SUPER' } as const
const CONTEXT = { ip: '127.0.0.1', userAgent: 'jest', sanitizedHeaders: {} }

const ADA = {
  id: 'owner-1',
  tenantId: TENANT,
  name: 'Ada',
  email: 'ada@example.com',
  passwordHash: null,
  role: 'MEMBER',
  status: 'active',
  emailVerified: true,
  mfaEnabled: false,
  lastLoginAt: null,
  createdAt: new Date('2026-01-01T00:00:00.000Z')
}
const users = new Map([['owner-1', ADA]])
const userRepository = {
  findById: async ({ id }: { id: string }) => users.get(id) ?? null,
  findByEmail: async () => null
}

/** Boots the real main module with the in-memory workspace store, with or without the workspace layer. */
function mainModule(on: boolean) {
  const store = createInMemoryWorkspaceStore()
  const auth = BymaxAuthModule.registerAsync({
    useFactory: () => ({
      jwt: { secret: 'xY9!kL2@mN5#pQ8$rS1%tU4^vW7&zA0B' },
      roles: { hierarchy: { ADMIN: ['MEMBER'], MEMBER: [] } },
      rateLimit: { enabled: false },
      ...(on
        ? {
            workspaces: {
              enabled: true,
              roles: { hierarchy: { owner: ['viewer'], viewer: [] }, ownerRole: 'owner' }
            }
          }
        : {})
    }),
    ...(on ? { controllers: { workspaceInvitations: true } } : {}),
    extraProviders: [
      { provide: BYMAX_AUTH_REDIS_CLIENT, useValue: new RedisMock() },
      { provide: BYMAX_AUTH_USER_REPOSITORY, useValue: userRepository },
      { provide: BYMAX_AUTH_EMAIL_PROVIDER, useValue: completeEmailProvider() },
      ...(on
        ? [
            { provide: BYMAX_AUTH_WORKSPACE_REPOSITORY, useValue: store.workspaces },
            { provide: BYMAX_AUTH_MEMBERSHIP_REPOSITORY, useValue: store.memberships }
          ]
        : [])
    ]
  })
  return { auth, store }
}

/** Every public read, called with the answers it must give for one seeded workspace. */
async function readEverything(service: WorkspaceAdminService, workspaceId: string) {
  const ref = { tenantId: TENANT, workspaceId }
  const listed = await service.listWorkspaces({ tenantId: TENANT }, ACTOR)
  return {
    config: service.describeConfig(),
    listed,
    counts: await service.countWorkspaces({ tenantId: TENANT }, ACTOR),
    across: await service.listWorkspacesAcrossTenants({}, PLATFORM),
    acrossCounts: await service.countWorkspacesAcrossTenants(PLATFORM),
    one: await service.getWorkspace(ref, ACTOR),
    members: await service.listMembers(ref, ACTOR),
    invitations: await service.listPendingInvitations(ref, ACTOR)
  }
}

/** Creates one workspace with its owner and sends one invitation, through the real services. */
async function seedWorkspace(
  store: ReturnType<typeof mainModule>['store'],
  module: TestingModule,
  workspaceId: string
): Promise<void> {
  const created = await store.workspaces.createWithOwner({
    tenantId: TENANT,
    workspaceId,
    name: 'Acme',
    ownerUserId: 'owner-1',
    ownerRole: 'owner',
    maxWorkspacesPerUser: 0,
    audit: {
      type: 'workspace.created',
      tenantId: TENANT,
      workspaceId,
      actorUserId: 'owner-1',
      at: new Date().toISOString()
    }
  })
  expect(created.status).toBe('created')
  await module
    .get(WorkspaceInvitationService, { strict: false })
    .invite(
      { tenantId: TENANT, workspaceId },
      { userId: 'owner-1', role: 'owner' } as never,
      'new@example.com',
      'viewer',
      CONTEXT as never
    )
}

/** Asserts what the one seeded workspace has to answer on every read. */
function expectEveryRead(all: Awaited<ReturnType<typeof readEverything>>): void {
  expect(all.config.capabilities).toEqual({
    list: true,
    count: true,
    listAcrossTenants: true,
    countAcrossTenants: true,
    invitations: true
  })
  expect(all.listed.items).toHaveLength(1)
  expect(all.listed.items[0]?.owners).toEqual([
    { userId: 'owner-1', name: 'Ada', email: 'ada@example.com' }
  ])
  expect(all.counts.total).toBe(1)
  expect(all.across.items).toHaveLength(1)
  expect(all.acrossCounts).toMatchObject({ total: 1, tenants: 1 })
  expect(all.one.pendingInvitationCount).toBe(1)
  expect(typeof all.listed.items[0]?.pendingInvitationCount).toBe('number')
  expect(all.members.items.map((m) => m.userId)).toEqual(['owner-1'])
  expect(all.invitations.items).toHaveLength(1)
}

describe('WorkspaceAdminService, booted through the real modules', () => {
  // The mock clients share one dataset, so an earlier case's invitation would be this case's cooldown.
  beforeEach(async () => {
    await new RedisMock().flushall()
  })

  describe.each([
    ['forRoot', (auth: DynamicModule) => BymaxAuthAdminModule.forRoot({ auth })],
    [
      'forRootAsync',
      (auth: DynamicModule) => BymaxAuthAdminModule.forRootAsync({ auth, useFactory: () => ({}) })
    ]
  ])('%s', (_name, admin) => {
    // Scenario: workspaces and invitations on, one workspace with an owner and one pending invitation.
    // Expected: every public read answers from the store, and the invitation count is a number.
    it('answers every read from the real store and the real invitation index', async () => {
      const { auth, store } = mainModule(true)
      const module = await Test.createTestingModule({ imports: [auth, admin(auth)] }).compile()
      const workspaceId = 'w1'
      await seedWorkspace(store, module, workspaceId)

      const service = module.get(WorkspaceAdminService, { strict: false })
      const all = await readEverything(service, workspaceId)

      expectEveryRead(all)
      await module.close()
    })

    // Scenario: workspaces off. Expected: the optional injection finds no service.
    it('registers no service without workspaces', async () => {
      const { auth } = mainModule(false)
      const module = await Test.createTestingModule({ imports: [auth, admin(auth)] }).compile()

      expect(module.get(WorkspaceAdminService, { strict: false })).toBeUndefined()
      await module.close()
    })
  })
})
