/**
 * @fileoverview The workspace refusals `POST /account/delete` can answer, each put on the wire
 * and each required to be declared on the operation's row of `OPERATION_ERRORS`.
 *
 * The row is what a client generated from the OpenAPI document branches on, so a refusal the route
 * can throw and the row does not list is a status the client has no case for. Every case here
 * drives the real route to the refusal, checks that the refusal changed nothing, and then reads the
 * row: a code missing from it fails the case that produces it, by name.
 *
 * Two of the five are decided by the library before any write: `auth.workspace_suspended` from the
 * workspace's state, and `auth.insufficient_workspace_role` from a `deleteWorkspace` list that
 * does not accept the owner. The other three, and the role again, are the repository's answer to the
 * write, which it decides in the write's own transaction: `auth.workspace_pending_deletion`,
 * `auth.workspace_not_found` and `auth.workspace_status_conflict` when another request changed the
 * workspace's status between the read and the write, and `auth.insufficient_workspace_role` when the
 * account stopped being an owner in that interval. Each of those cases lands the change at the moment
 * a concurrent request would: right before the repository's write.
 *
 * @layer Test
 */

import type { INestApplication } from '@nestjs/common'
import request from 'supertest'

import {
  BYMAX_AUTH_MEMBERSHIP_REPOSITORY,
  BYMAX_AUTH_USER_REPOSITORY,
  BYMAX_AUTH_WORKSPACE_REPOSITORY
} from '../../src/server/bymax-auth.constants'
import type { AuthErrorCode } from '../../src/server/errors/auth-error-codes'
import type { UpdateWorkspaceStatusParams } from '../../src/server/interfaces/workspace-repository.interface'
import { OPERATION_ERRORS } from '../../src/server/openapi/operation-errors'
import type { BootstrappedTestApp } from './setup'
import { bootstrapTestApp, createMockUserRepository, expectAuthError } from './setup'
import { memoryRepositories } from './workspace-memory-repositories'
import type { MemoryRepositories } from './workspace-memory-repositories'

const PASSWORD = 'Account-Deletion-Passphrase'
const TENANT = 'tenant-1'
const OPERATION = 'AccountDeletionController.deleteAccount'

interface Scenario {
  target: BootstrappedTestApp
  repositories: MemoryRepositories
  accessToken: string
  userId: string
  workspaceId: string
}

/** The codes the operation's row declares, layers and all. */
function declared(): readonly string[] {
  return OPERATION_ERRORS.accountDeletion[OPERATION] ?? []
}

/** Boots the application with workspaces and the deletion route, and creates one owned workspace. */
async function scenario(deleteWorkspace?: readonly string[]): Promise<Scenario> {
  const repositories = memoryRepositories()
  const userRepository = Object.assign(createMockUserRepository(), {
    // Without a `delete` the application refuses to boot; no case here reaches it.
    async delete(): Promise<void> {}
  })
  const target = await bootstrapTestApp(
    {
      workspaces: {
        enabled: true,
        roles: { hierarchy: { owner: ['viewer'], viewer: [] }, ownerRole: 'owner' },
        ...(deleteWorkspace === undefined ? {} : { permissions: { deleteWorkspace } })
      }
    },
    {
      controllers: { auth: true, accountDeletion: true, workspaces: true },
      extraModuleProviders: [
        { provide: BYMAX_AUTH_USER_REPOSITORY, useValue: userRepository },
        { provide: BYMAX_AUTH_WORKSPACE_REPOSITORY, useValue: repositories.workspaces },
        { provide: BYMAX_AUTH_MEMBERSHIP_REPOSITORY, useValue: repositories.memberships }
      ]
    }
  )
  const registered = await request(target.app.getHttpServer())
    .post('/register')
    .send({ email: 'leaving@example.com', password: PASSWORD, name: 'Leaving', tenantId: TENANT })
  const body = registered.body as { accessToken: string; user: { id: string } }
  const created = await request(target.app.getHttpServer())
    .post('/workspaces')
    .set('Authorization', `Bearer ${body.accessToken}`)
    .send({ name: 'Team' })
  const { id: workspaceId } = created.body as { id: string }
  return { target, repositories, accessToken: body.accessToken, userId: body.user.id, workspaceId }
}

/** Asks to delete the account, scheduling the one workspace it owns for deletion. */
function deleteWithWorkspace(app: INestApplication, s: Scenario): request.Test {
  return request(app.getHttpServer())
    .post('/account/delete')
    .set('Authorization', `Bearer ${s.accessToken}`)
    .send({ password: PASSWORD, workspaces: [{ workspaceId: s.workspaceId, action: 'delete' }] })
}

/**
 * Lands `change` at the moment a concurrent request would: after the library judged the entry and
 * right before the repository's status write it leads to.
 */
function beforeNextStatusWrite(
  s: Scenario,
  change: (inner: StatusWrite) => Promise<unknown>
): void {
  const { workspaces } = s.repositories
  const inner: StatusWrite = workspaces.updateStatus.bind(workspaces)
  jest.spyOn(workspaces, 'updateStatus').mockImplementationOnce(async (params) => {
    await change(inner)
    return inner(params)
  })
}

type StatusWrite = (
  params: UpdateWorkspaceStatusParams
) => ReturnType<MemoryRepositories['workspaces']['updateStatus']>

/** A status change as a request other than this one would make it. */
function otherRequestMoves(
  s: Scenario,
  status: UpdateWorkspaceStatusParams['status'],
  type: 'workspace.deletion_scheduled' | 'workspace.deleted' | 'workspace.renamed'
): (inner: StatusWrite) => Promise<unknown> {
  return (inner) =>
    inner({
      tenantId: TENANT,
      workspaceId: s.workspaceId,
      status,
      expectedStatus: 'active',
      deletionScheduledAt: status === 'pending_deletion' ? new Date(Date.now() + 86_400_000) : null,
      audit: {
        type,
        tenantId: TENANT,
        workspaceId: s.workspaceId,
        actorUserId: s.userId,
        at: new Date().toISOString()
      }
    })
}

/** Whether the account's own access token still opens `GET /me`, so nothing was deleted. */
async function stillSignedIn(s: Scenario): Promise<boolean> {
  const res = await request(s.target.app.getHttpServer())
    .get('/me')
    .set('Authorization', `Bearer ${s.accessToken}`)
  return res.status === 200
}

describe('POST /account/delete workspace refusals (E2E)', () => {
  afterEach(() => {
    jest.restoreAllMocks()
  })

  /**
   * Scenario: the account owns a workspace that its host suspended, and asks to delete it with the
   *   account.
   * Expected: 403 `auth.workspace_suspended`, the account is still signed in, and the row declares it.
   * Why: only an active workspace can be scheduled; the library refuses before any write so a
   *   list of entries cannot fail part-way through.
   */
  it('answers auth.workspace_suspended for a suspended workspace', async () => {
    const s = await scenario()
    // The library never suspends a workspace, a host does; the repository ignores the audit row.
    await s.repositories.workspaces.updateStatus({
      tenantId: TENANT,
      workspaceId: s.workspaceId,
      status: 'suspended',
      expectedStatus: 'active',
      deletionScheduledAt: null,
      audit: {
        type: 'workspace.renamed',
        tenantId: TENANT,
        workspaceId: s.workspaceId,
        actorUserId: null,
        at: new Date().toISOString()
      }
    })

    const res = await deleteWithWorkspace(s.target.app, s)
    const signedIn = await stillSignedIn(s)
    await s.target.app.close()

    expectAuthError(res, 'auth.workspace_suspended')
    expect(signedIn).toBe(true)
    expect(declared()).toContain<AuthErrorCode>('auth.workspace_suspended')
  })

  /**
   * Scenario: another request schedules the workspace for deletion after this one judged it
   *   active and before this one's write.
   * Expected: 409 `auth.workspace_pending_deletion`, nothing deleted, and the row declares it.
   * Why: the repository's compare-and-set answers `status_conflict`, and the service names the
   *   state it finds.
   */
  it('answers auth.workspace_pending_deletion when another request scheduled it first', async () => {
    const s = await scenario()
    beforeNextStatusWrite(
      s,
      otherRequestMoves(s, 'pending_deletion', 'workspace.deletion_scheduled')
    )

    const res = await deleteWithWorkspace(s.target.app, s)
    const signedIn = await stillSignedIn(s)
    await s.target.app.close()

    expectAuthError(res, 'auth.workspace_pending_deletion')
    expect(signedIn).toBe(true)
    expect(declared()).toContain<AuthErrorCode>('auth.workspace_pending_deletion')
  })

  /**
   * Scenario: another request suspends the workspace after this one judged it active and before
   *   this one's write.
   * Expected: 409 `auth.workspace_status_conflict`, nothing deleted, and the row declares it.
   * Why: the compare-and-set answers `status_conflict`, and the workspace now reads suspended, which
   *   is neither pending deletion nor gone.
   */
  it('answers auth.workspace_status_conflict when another request suspended it first', async () => {
    const s = await scenario()
    // The library never suspends a workspace, a host does; the repository ignores the audit row.
    beforeNextStatusWrite(s, otherRequestMoves(s, 'suspended', 'workspace.renamed'))

    const res = await deleteWithWorkspace(s.target.app, s)
    const signedIn = await stillSignedIn(s)
    await s.target.app.close()

    expectAuthError(res, 'auth.workspace_status_conflict')
    expect(signedIn).toBe(true)
    expect(declared()).toContain<AuthErrorCode>('auth.workspace_status_conflict')
  })

  /**
   * Scenario: another request deletes the workspace after this one judged it active and before
   *   this one's write.
   * Expected: 404 `auth.workspace_not_found`, nothing deleted, and the row declares it.
   * Why: the compare-and-set answers `status_conflict`, and a workspace that is now deleted is
   *   not found by this caller.
   */
  it('answers auth.workspace_not_found when another request deleted it first', async () => {
    const s = await scenario()
    beforeNextStatusWrite(s, otherRequestMoves(s, 'deleted', 'workspace.deleted'))

    const res = await deleteWithWorkspace(s.target.app, s)
    const signedIn = await stillSignedIn(s)
    await s.target.app.close()

    expectAuthError(res, 'auth.workspace_not_found')
    expect(signedIn).toBe(true)
    expect(declared()).toContain<AuthErrorCode>('auth.workspace_not_found')
  })

  /**
   * Scenario: `permissions.deleteWorkspace` is an empty list, which the configuration accepts, and
   *   the account asks to delete a workspace it owns along with itself. No write is intercepted.
   * Expected: 403 `auth.insufficient_workspace_role`, nothing deleted, and the row declares it.
   * Why: an empty list accepts no role, the owner included, so the library refuses the entry
   *   before any write.
   */
  it('answers auth.insufficient_workspace_role when no role may delete a workspace', async () => {
    const s = await scenario([])

    const res = await deleteWithWorkspace(s.target.app, s)
    const signedIn = await stillSignedIn(s)
    await s.target.app.close()

    expectAuthError(res, 'auth.insufficient_workspace_role')
    expect(signedIn).toBe(true)
    expect(declared()).toContain<AuthErrorCode>('auth.insufficient_workspace_role')
  })

  /**
   * Scenario: the account stops being an owner of the workspace after this request judged the
   *   entry and before its write.
   * Expected: 403 `auth.insufficient_workspace_role`, nothing deleted, and the row declares it.
   * Why: the write is made as the role the request read, and the repository answers
   *   `actor_changed` when it moved. The configured list does not refuse here: the owner is in it.
   */
  it('answers auth.insufficient_workspace_role when the role changed before the write', async () => {
    const s = await scenario()
    beforeNextStatusWrite(s, () => {
      s.repositories.seedMember(s.workspaceId, s.userId, 'viewer')
      return Promise.resolve()
    })

    const res = await deleteWithWorkspace(s.target.app, s)
    const signedIn = await stillSignedIn(s)
    await s.target.app.close()

    expectAuthError(res, 'auth.insufficient_workspace_role')
    expect(signedIn).toBe(true)
    expect(declared()).toContain<AuthErrorCode>('auth.insufficient_workspace_role')
  })
})
