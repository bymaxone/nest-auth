/**
 * @fileoverview An operator's restore of a workspace whose only owner deleted their account, run through the
 * real modules and the in-memory store: it brings the workspace back `active` with no owner.
 *
 * @layer Test
 */

/// <reference path="../../test/e2e/ioredis-mock.d.ts" />

import RedisMock from 'ioredis-mock'
import { Test } from '@nestjs/testing'

import {
  BYMAX_AUTH_EMAIL_PROVIDER,
  BYMAX_AUTH_HOOKS,
  BYMAX_AUTH_MEMBERSHIP_REPOSITORY,
  BYMAX_AUTH_REDIS_CLIENT,
  BYMAX_AUTH_USER_REPOSITORY,
  BYMAX_AUTH_WORKSPACE_REPOSITORY,
  BymaxAuthModule,
  MembershipService,
  WorkspaceAccessService,
  WorkspaceService
} from '@bymax-one/nest-auth'
import { createInMemoryWorkspaceStore } from '@bymax-one/nest-auth/testing'

import { completeEmailProvider } from '../server/__tests__/complete-email-provider'

import { BymaxAuthAdminModule } from './bymax-auth-admin.module'
import { WorkspaceAdminService } from './workspace-admin.service'

const TENANT = 't1'
const REF = { tenantId: TENANT, workspaceId: 'w1' }
const PLATFORM = { plane: 'platform', userId: 'p1', role: 'SUPER' } as const
const CONTEXT = { ip: '127.0.0.1', userAgent: 'jest', sanitizedHeaders: {} } as never

/** Creates the workspace with its owner and adds one viewer. */
async function seed(store: ReturnType<typeof createInMemoryWorkspaceStore>): Promise<void> {
  const at = new Date().toISOString()
  await store.workspaces.createWithOwner({
    ...REF,
    name: 'Acme',
    ownerUserId: 'owner-1',
    ownerRole: 'owner',
    maxWorkspacesPerUser: 0,
    audit: { type: 'workspace.created', ...REF, actorUserId: 'owner-1', at }
  })
  await store.memberships.create({
    ...REF,
    userId: 'viewer-1',
    role: 'viewer',
    invitedByUserId: 'owner-1',
    audit: {
      type: 'member.invited',
      ...REF,
      actorUserId: 'owner-1',
      email: 'viewer@example.com',
      role: 'viewer',
      at
    }
  })
}

/** Boots both modules over the in-memory store, with one workspace, its owner and one viewer. */
async function bootWithOwnerAndViewer() {
  const store = createInMemoryWorkspaceStore()
  const auth = BymaxAuthModule.registerAsync({
    useFactory: () => ({
      jwt: { secret: 'xY9!kL2@mN5#pQ8$rS1%tU4^vW7&zA0B' },
      roles: { hierarchy: { ADMIN: ['MEMBER'], MEMBER: [] } },
      rateLimit: { enabled: false },
      workspaces: {
        enabled: true,
        roles: { hierarchy: { owner: ['viewer'], viewer: [] }, ownerRole: 'owner' },
        deletionGraceDays: 30
      }
    }),
    extraProviders: [
      { provide: BYMAX_AUTH_REDIS_CLIENT, useValue: new RedisMock() },
      {
        provide: BYMAX_AUTH_USER_REPOSITORY,
        useValue: { findById: async () => null, findByEmail: async () => null }
      },
      { provide: BYMAX_AUTH_EMAIL_PROVIDER, useValue: completeEmailProvider() },
      { provide: BYMAX_AUTH_HOOKS, useValue: { onAdminAction: async () => undefined } },
      { provide: BYMAX_AUTH_WORKSPACE_REPOSITORY, useValue: store.workspaces },
      { provide: BYMAX_AUTH_MEMBERSHIP_REPOSITORY, useValue: store.memberships }
    ]
  })
  const module = await Test.createTestingModule({
    imports: [auth, BymaxAuthAdminModule.forRoot({ auth })]
  }).compile()
  await seed(store)
  return module
}

describe('restoring a workspace whose only owner deleted their account', () => {
  // Scenario: the sole owner schedules the deletion, deletes their account (their membership goes), and an
  //   operator restores the workspace inside the grace period.
  // Expected: the workspace is `active`, `ownerCount` is 0, and the remaining member still has access.
  // Why: the documented behaviour is "back with no owner"; nothing in the library gives it one.
  it('brings it back active with no owner and keeps the remaining member', async () => {
    // Arrange
    const module = await bootWithOwnerAndViewer()
    const admin = module.get(WorkspaceAdminService, { strict: false })

    // Act
    await module
      .get(WorkspaceService, { strict: false })
      .scheduleDeletion(REF, { userId: 'owner-1', role: 'owner' } as never, CONTEXT)
    await module
      .get(MembershipService, { strict: false })
      .removeAllForUser(TENANT, 'owner-1', null, CONTEXT)
    const restored = await admin.restoreWorkspace(REF, PLATFORM)

    // Assert
    const read = await admin.getWorkspace(REF, PLATFORM)
    expect(restored.status).toBe('active')
    expect(read.status).toBe('active')
    expect(read.ownerCount).toBe(0)
    expect(read.owners).toEqual([])
    const access = await module
      .get(WorkspaceAccessService, { strict: false })
      .resolveAccess({ ...REF, userId: 'viewer-1' })
    expect(access.kind).toBe('member')
    await module.close()
  })
})
