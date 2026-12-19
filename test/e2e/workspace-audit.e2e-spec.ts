/**
 * End-to-end workspace audit read: `GET workspaces/:workspaceId/audit`.
 *
 * The specs drive the real HTTP stack. What they pin is who can read the trail (a non-member gets
 * the answer of a workspace that does not exist, a member without `viewAudit` is refused), what a
 * row discloses (names, and an address only to a reader who manages members), that a cursor is
 * bound to its workspace, and that the route exists only when the repository is provided.
 *
 * @layer Test
 */

import type { INestApplication } from '@nestjs/common'
import request from 'supertest'

import {
  BYMAX_AUTH_MEMBERSHIP_REPOSITORY,
  BYMAX_AUTH_WORKSPACE_AUDIT_REPOSITORY,
  BYMAX_AUTH_WORKSPACE_REPOSITORY
} from '../../src/server/bymax-auth.constants'
import { AUTH_ERROR_CODES } from '../../src/server/errors/auth-error-codes'
import type { HookContext } from '../../src/server/interfaces/auth-hooks.interface'
import type { SafeAuthUser } from '../../src/server/interfaces/user-repository.interface'
import { TokenManagerService } from '../../src/server/services/token-manager.service'
import { WorkspaceAccessService } from '../../src/server/services/workspace-access.service'
import { WorkspaceService } from '../../src/server/services/workspace.service'
import { bootstrapTestApp, expectAuthError, type BootstrappedTestApp } from './setup'
import { memoryAuditRepository } from './workspace-audit-memory'
import { memoryRepositories } from './workspace-memory-repositories'

const CONTEXT: HookContext = {
  plane: 'dashboard',
  tenantId: 'tenant-1',
  ip: '203.0.113.7',
  userAgent: 'jest',
  sanitizedHeaders: {}
}

const WORKSPACE_OPTIONS = {
  enabled: true,
  roles: {
    hierarchy: { owner: ['editor', 'viewer'], editor: ['viewer'], viewer: [] },
    ownerRole: 'owner'
  },
  permissions: { viewAudit: ['owner', 'editor'], manageMembers: ['owner'] }
}

interface Account {
  id: string
  user: SafeAuthUser
  authorization: string
}

describe('workspace audit read (E2E)', () => {
  let boot: BootstrappedTestApp
  let app: INestApplication
  let repositories: ReturnType<typeof memoryRepositories>
  let audit: ReturnType<typeof memoryAuditRepository>
  let sequence = 0

  beforeAll(async () => {
    repositories = memoryRepositories()
    audit = memoryAuditRepository()
    boot = await bootstrapTestApp(
      { tokenDelivery: 'bearer', workspaces: WORKSPACE_OPTIONS },
      {
        controllers: { auth: true, workspaces: true },
        extraModuleProviders: [
          { provide: BYMAX_AUTH_WORKSPACE_REPOSITORY, useValue: repositories.workspaces },
          { provide: BYMAX_AUTH_MEMBERSHIP_REPOSITORY, useValue: repositories.memberships },
          { provide: BYMAX_AUTH_WORKSPACE_AUDIT_REPOSITORY, useValue: audit }
        ]
      }
    )
    app = boot.app
  })

  afterAll(async () => {
    await app?.close()
  })

  async function signUp(): Promise<Account> {
    sequence += 1
    const email = `auditor${sequence}@example.com`
    const res = await request(app.getHttpServer())
      .post('/register')
      .send({
        email,
        password: 'SuperSecret123!',
        name: `Auditor ${sequence}`,
        tenantId: 'tenant-1'
      })
    const body = res.body as { accessToken: string; user: { id: string } }
    return {
      id: body.user.id,
      user: { id: body.user.id, tenantId: 'tenant-1', email } as SafeAuthUser,
      authorization: `Bearer ${body.accessToken}`
    }
  }

  async function createWorkspace(owner: Account): Promise<string> {
    const workspace = await app
      .get(WorkspaceService, { strict: false })
      .create(owner.user, { name: 'Acme' }, CONTEXT)
    return workspace.id
  }

  async function addMember(workspaceId: string, account: Account, role: string): Promise<void> {
    repositories.seedMember(workspaceId, account.id, role)
    await app
      .get(WorkspaceAccessService, { strict: false })
      .invalidateMembership({ tenantId: 'tenant-1', workspaceId, userId: account.id })
  }

  function seed(workspaceId: string, actor: Account, daysAgo: number, extra: object): void {
    void audit.append({
      tenantId: 'tenant-1',
      workspaceId,
      actorUserId: actor.id,
      at: new Date(Date.now() - daysAgo * 86_400_000).toISOString(),
      ...extra
    } as never)
  }

  function read(path: string, account: Account): request.Test {
    return request(app.getHttpServer()).get(path).set('Authorization', account.authorization)
  }

  it('answers a reader who holds viewAudit with names, and the address only to a manager', async () => {
    const owner = await signUp()
    const editor = await signUp()
    const workspaceId = await createWorkspace(owner)
    await addMember(workspaceId, editor, 'editor')
    seed(workspaceId, owner, 1, {
      type: 'member.invited',
      email: 'new@example.com',
      role: 'viewer'
    })
    seed(workspaceId, owner, 2, {
      type: 'member.role_changed',
      userId: editor.id,
      from: 'viewer',
      to: 'editor'
    })

    const asOwner = await read(`/workspaces/${workspaceId}/audit`, owner).expect(200)
    const asEditor = await read(`/workspaces/${workspaceId}/audit`, editor).expect(200)

    const ownerRows = (asOwner.body as { items: Array<Record<string, unknown>> }).items
    const editorRows = (asEditor.body as { items: Array<Record<string, unknown>> }).items
    expect(ownerRows.map((row) => row['type'])).toEqual(['member.invited', 'member.role_changed'])
    expect(ownerRows[0]).toMatchObject({ email: 'new@example.com', actor: { userId: owner.id } })
    expect(ownerRows[1]).toMatchObject({
      subject: { userId: editor.id, name: expect.stringContaining('Auditor') },
      fromRole: 'viewer',
      toRole: 'editor'
    })
    expect(editorRows[0]).toMatchObject({ email: null })
    expect(JSON.stringify(asEditor.body)).not.toContain('new@example.com')
  })

  it('answers a non-member as a workspace that does not exist, and a member without the permission 403', async () => {
    const owner = await signUp()
    const viewer = await signUp()
    const stranger = await signUp()
    const workspaceId = await createWorkspace(owner)
    await addMember(workspaceId, viewer, 'viewer')

    const missing = await read(`/workspaces/${workspaceId}/audit`, stranger)
    const unknown = await read('/workspaces/7f1c2a54-9d3e-4b8a-a1f6-2c5e8d9b0a31/audit', stranger)
    const denied = await read(`/workspaces/${workspaceId}/audit`, viewer)

    expectAuthError(missing, AUTH_ERROR_CODES.WORKSPACE_NOT_FOUND)
    expectAuthError(unknown, AUTH_ERROR_CODES.WORKSPACE_NOT_FOUND)
    expect(missing.body).toEqual(unknown.body)
    expectAuthError(denied, AUTH_ERROR_CODES.INSUFFICIENT_WORKSPACE_ROLE)
    await request(app.getHttpServer()).get(`/workspaces/${workspaceId}/audit`).expect(401)
  })

  it('tells a member of a suspended workspace, and still reads a workspace scheduled for deletion', async () => {
    const owner = await signUp()
    const frozen = await createWorkspace(owner)
    const leaving = await createWorkspace(owner)
    await repositories.workspaces.updateStatus({
      tenantId: 'tenant-1',
      workspaceId: frozen,
      status: 'suspended',
      expectedStatus: 'active',
      deletionScheduledAt: null
    } as never)
    await repositories.workspaces.updateStatus({
      tenantId: 'tenant-1',
      workspaceId: leaving,
      status: 'pending_deletion',
      expectedStatus: 'active',
      deletionScheduledAt: new Date()
    } as never)

    expectAuthError(
      await read(`/workspaces/${frozen}/audit`, owner),
      AUTH_ERROR_CODES.WORKSPACE_SUSPENDED
    )
    await read(`/workspaces/${leaving}/audit`, owner).expect(200)
  })

  it('bounds the window, the filters and the page', async () => {
    const owner = await signUp()
    const workspaceId = await createWorkspace(owner)
    for (let day = 1; day <= 5; day += 1)
      seed(workspaceId, owner, day, { type: 'member.left', userId: `m${day}` })
    seed(workspaceId, owner, 40, { type: 'workspace.renamed' })
    const path = `/workspaces/${workspaceId}/audit`

    const first = await read(`${path}?limit=2`, owner).expect(200)
    const filtered = await read(
      `${path}?types=workspace.renamed&from=${encodeURIComponent(new Date(Date.now() - 50 * 86_400_000).toISOString())}`,
      owner
    ).expect(200)
    const tooWide = await read(
      `${path}?from=${encodeURIComponent(new Date(Date.now() - 120 * 86_400_000).toISOString())}`,
      owner
    )
    const unknownType = await read(`${path}?types=access.denied`, owner)
    const badInstant = await read(`${path}?from=yesterday`, owner)
    const badLimit = await read(`${path}?limit=101`, owner)
    const rolledOver = await read(
      `${path}?from=2026-02-30T00:00:00Z&to=2026-03-03T00:00:00Z`,
      owner
    )

    expect((first.body as { items: unknown[] }).items).toHaveLength(2)
    expect((first.body as { nextCursor: unknown }).nextCursor).toEqual(expect.any(String))
    expect(
      (filtered.body as { items: Array<{ type: string }> }).items.map((row) => row.type)
    ).toEqual(['workspace.renamed'])
    expectAuthError(tooWide, AUTH_ERROR_CODES.VALIDATION)
    expectAuthError(unknownType, AUTH_ERROR_CODES.VALIDATION)
    expectAuthError(badInstant, AUTH_ERROR_CODES.VALIDATION)
    expectAuthError(badLimit, AUTH_ERROR_CODES.VALIDATION)
    expectAuthError(rolledOver, AUTH_ERROR_CODES.VALIDATION)
  })

  it('binds a cursor to its workspace', async () => {
    const owner = await signUp()
    const one = await createWorkspace(owner)
    const two = await createWorkspace(owner)
    for (let day = 1; day <= 3; day += 1) {
      seed(one, owner, day, { type: 'member.left', userId: `a${day}` })
      seed(two, owner, day, { type: 'member.left', userId: `b${day}` })
    }
    const page = await read(`/workspaces/${one}/audit?limit=1`, owner).expect(200)
    const { nextCursor } = page.body as { nextCursor: string }

    const resumed = await read(
      `/workspaces/${one}/audit?limit=1&cursor=${nextCursor}`,
      owner
    ).expect(200)
    const replayed = await read(
      `/workspaces/${two}/audit?limit=1&cursor=${nextCursor}`,
      owner
    ).expect(200)

    const subjects = (response: request.Response): unknown[] =>
      (response.body as { items: Array<{ subject: { userId: string } }> }).items.map(
        (row) => row.subject.userId
      )
    expect(subjects(page)).toEqual(['a1'])
    expect(subjects(resumed)).toEqual(['a2'])
    expect(subjects(replayed)).toEqual(['b1'])
  })

  // The guard admits a tenant id of 256 UTF-16 units (the request DTOs bound it at 128, a host's own
  // token is bounded here), and a cursor binds the tenant: a non-final page of such a tenant used to
  // throw from the cursor codec, which only a single page hid. Quotes are the costliest character.
  /** A signed-in account whose tenant is `tenantId`, with a token minted through the real service. */
  async function accountInTenant(tenantId: string): Promise<Account> {
    const stored = await boot.repo.create({
      email: 'long-tenant@example.com',
      name: 'Long Tenant',
      passwordHash: 'x',
      tenantId,
      emailVerified: true
    })
    const accessToken = app.get(TokenManagerService, { strict: false }).issueAccess({
      sub: stored.id,
      tenantId,
      role: stored.role,
      type: 'dashboard',
      status: 'active',
      mfaEnabled: false,
      mfaVerified: false,
      epoch: 0
    })
    return {
      id: stored.id,
      user: { id: stored.id, tenantId, email: stored.email } as SafeAuthUser,
      authorization: `Bearer ${accessToken}`
    }
  }

  it('pages the audit trail of a tenant at the longest id the guard admits', async () => {
    const tenantId = '"'.repeat(256)
    const owner = await accountInTenant(tenantId)
    const workspaceId = await createWorkspace(owner)
    for (let day = 1; day <= 3; day += 1) {
      await audit.append({
        tenantId,
        workspaceId,
        actorUserId: owner.id,
        at: new Date(Date.now() - day * 86_400_000).toISOString(),
        type: 'member.left',
        userId: `m${day}`
      } as never)
    }

    const seen: string[] = []
    let cursor: string | undefined
    for (let page = 0; page < 3; page += 1) {
      const suffix = cursor === undefined ? '' : `&cursor=${cursor}`
      const res = await read(`/workspaces/${workspaceId}/audit?limit=1${suffix}`, owner).expect(200)
      const body = res.body as {
        items: Array<{ subject: { userId: string } }>
        nextCursor: string | null
      }
      seen.push(...body.items.map((row) => row.subject.userId))
      cursor = body.nextCursor ?? undefined
    }

    expect(seen).toEqual(['m1', 'm2', 'm3'])
    expect(cursor).toBeUndefined()
  })
})
