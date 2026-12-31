/**
 * @fileoverview A scheduled account deletion that names workspaces, over HTTP and the real
 * workspace services: the date is written before a workspace changes, so a refused or repeated
 * schedule leaves every workspace as it was, and a failing entry takes the date back.
 *
 * @layer Test
 */

import request from 'supertest'

import {
  BYMAX_AUTH_MEMBERSHIP_REPOSITORY,
  BYMAX_AUTH_USER_REPOSITORY,
  BYMAX_AUTH_WORKSPACE_REPOSITORY
} from '../../src/server/bymax-auth.constants'
import type {
  AuthUser,
  BeginUserDeletionOutcome,
  BeginUserDeletionParams,
  CancelScheduledDeletionOutcome,
  FindUserByEmailParams,
  ScheduleUserDeletionOutcome,
  ScheduleUserDeletionParams,
  TenantScopedUserRef
} from '../../src/server/interfaces/user-repository.interface'
import type { BootstrappedTestApp, MockUserRepository } from './setup'
import { bootstrapTestApp, createMockUserRepository, expectAuthError } from './setup'
import { memoryRepositories } from './workspace-memory-repositories'
import type { MemoryRepositories } from './workspace-memory-repositories'

const PASSWORD = 'Account-Deletion-Passphrase'
const TENANT = 'tenant-1'

/** Adds the three scheduling methods, over the mock's rows, to a repository. */
function withSchedulingMethods(repo: MockUserRepository): MockUserRepository {
  const row = ({ id, tenantId }: TenantScopedUserRef): ReturnType<typeof repo.users.get> => {
    const user = repo.users.get(id)
    return user?.tenantId === tenantId ? user : undefined
  }
  return Object.assign(repo, {
    async scheduleDeletion(
      params: ScheduleUserDeletionParams
    ): Promise<ScheduleUserDeletionOutcome> {
      const user = row(params)
      if (user === undefined) return 'not_found'
      if (user.deletionScheduledAt !== undefined && user.deletionScheduledAt !== null) {
        return 'already_scheduled'
      }
      if (user.status !== params.expectedStatus) return 'status_changed'
      repo.users.set(params.id, { ...user, deletionScheduledAt: params.deleteAfter })
      return 'scheduled'
    },
    async cancelScheduledDeletion(
      ref: TenantScopedUserRef
    ): Promise<CancelScheduledDeletionOutcome> {
      const user = row(ref)
      if (user === undefined) return 'not_found'
      if (user.deletionStartedAt !== undefined && user.deletionStartedAt !== null) {
        return 'in_progress'
      }
      if (user.deletionScheduledAt === undefined || user.deletionScheduledAt === null) {
        return 'not_scheduled'
      }
      repo.users.set(ref.id, { ...user, deletionScheduledAt: null })
      return 'cancelled'
    },
    async beginDeletion(params: BeginUserDeletionParams): Promise<BeginUserDeletionOutcome> {
      const user = row(params)
      if (user === undefined) return 'not_found'
      repo.users.set(params.id, { ...user, deletionStartedAt: new Date() })
      return 'begun'
    }
  })
}

/** A user repository that implements the three scheduling methods over the mock's rows. */
function schedulingRepository(): MockUserRepository {
  const repo = createMockUserRepository()
  const readFindById = repo.findById.bind(repo)
  const readFindByEmail = repo.findByEmail.bind(repo)
  /** A row as a host with the two columns returns it: `null` for no schedule. */
  const withColumns = <T extends AuthUser | null>(user: T): T =>
    user === null ? user : { deletionScheduledAt: null, deletionStartedAt: null, ...user }
  Object.assign(repo, {
    async delete(): Promise<void> {},
    async findById(ref: TenantScopedUserRef): Promise<AuthUser | null> {
      return withColumns(await readFindById(ref))
    },
    async findByEmail(params: FindUserByEmailParams): Promise<AuthUser | null> {
      return withColumns(await readFindByEmail(params))
    }
  })
  return withSchedulingMethods(repo)
}

interface Scenario {
  target: BootstrappedTestApp
  repo: MockUserRepository
  repositories: MemoryRepositories
  accessToken: string
  userId: string
  workspaceId: string
}

/** Boots a grace-period deployment with workspaces, and creates one workspace the account owns. */
async function scenario(): Promise<Scenario> {
  const repo = schedulingRepository()
  const repositories = memoryRepositories()
  const target = await bootstrapTestApp(
    {
      tokenDelivery: 'bearer',
      accountDeletion: { graceDays: 7 },
      workspaces: {
        enabled: true,
        roles: { hierarchy: { owner: ['viewer'], viewer: [] }, ownerRole: 'owner' }
      }
    },
    {
      controllers: { auth: true, accountDeletion: true, workspaces: true },
      extraModuleProviders: [
        { provide: BYMAX_AUTH_USER_REPOSITORY, useValue: repo },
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
  return {
    target,
    repo,
    repositories,
    accessToken: body.accessToken,
    userId: body.user.id,
    workspaceId
  }
}

/** Asks to delete the account, scheduling the one workspace it owns for deletion. */
function deleteWithWorkspace(s: Scenario): request.Test {
  return request(s.target.app.getHttpServer())
    .post('/account/delete')
    .set('Authorization', `Bearer ${s.accessToken}`)
    .send({ password: PASSWORD, workspaces: [{ workspaceId: s.workspaceId, action: 'delete' }] })
}

/** The status the workspace repository holds for the scenario's workspace. */
async function workspaceStatus(s: Scenario): Promise<string | undefined> {
  const row = await s.repositories.workspaces.findById({
    tenantId: TENANT,
    workspaceId: s.workspaceId
  })
  return row?.status
}

describe('POST /account/delete with a grace period and workspaces (E2E)', () => {
  afterEach(() => {
    jest.restoreAllMocks()
  })

  // Scenario: the schedule write answers that the account's status moved. Expected: 409
  // `auth.account_state_conflict` and the workspace is still active. Why: the entries follow the
  // write that can refuse, not the other way round.
  it('leaves the workspace active when the schedule is refused', async () => {
    const s = await scenario()
    s.repo.scheduleDeletion = async () => 'status_changed'

    const res = await deleteWithWorkspace(s)
    const status = await workspaceStatus(s)
    await s.target.app.close()

    expectAuthError(res, 'auth.account_state_conflict')
    expect(status).toBe('active')
  })

  // Scenario: the account is already scheduled and the request is sent again with the same entry.
  // Expected: 202 with the stored date and the workspace untouched by the repeat. Why: a repeat must
  // not repeat the writes.
  it('answers the stored date and leaves the workspace alone on a repeat', async () => {
    const s = await scenario()
    const deleteAfter = new Date(Date.now() + 86_400_000)
    await s.repo.scheduleDeletion?.({
      id: s.userId,
      tenantId: TENANT,
      deleteAfter,
      expectedStatus: 'active'
    })

    const res = await deleteWithWorkspace(s)
    const status = await workspaceStatus(s)
    await s.target.app.close()

    expect(res.status).toBe(202)
    expect((res.body as { deleteAfter: string }).deleteAfter).toBe(deleteAfter.toISOString())
    expect(status).toBe('active')
  })

  // Scenario: another request schedules the workspace between the library's read and its write.
  // Expected: 409 `auth.workspace_pending_deletion`; the date was stored when the entry ran, and it
  // is taken back. Why: the caller was told the request failed, so the account must not stay
  // scheduled behind that answer.
  it('takes the date back when an entry fails', async () => {
    const s = await scenario()
    const { workspaces } = s.repositories
    const inner = workspaces.updateStatus.bind(workspaces)
    let storedWhenEntryRan: Date | null | undefined
    jest.spyOn(workspaces, 'updateStatus').mockImplementationOnce(async (params) => {
      storedWhenEntryRan = (await s.repo.findById({ id: s.userId, tenantId: TENANT }))
        ?.deletionScheduledAt
      await inner({
        ...params,
        status: 'pending_deletion',
        deletionScheduledAt: new Date(Date.now() + 86_400_000)
      })
      return inner(params)
    })

    const res = await deleteWithWorkspace(s)
    const row = await s.repo.findById({ id: s.userId, tenantId: TENANT })
    await s.target.app.close()

    expectAuthError(res, 'auth.workspace_pending_deletion')
    expect(storedWhenEntryRan).toBeInstanceOf(Date)
    expect(row?.deletionScheduledAt).toBeNull()
  })

  // Scenario: the account names a transfer to a member of the workspace. Expected: 202, the receiver
  // holds the owner role, and the account is scheduled. Why: the transfer goes through the real
  // membership service and its write.
  it('transfers the workspace and schedules the account', async () => {
    const s = await scenario()
    const other = await request(s.target.app.getHttpServer()).post('/register').send({
      email: 'receiver@example.com',
      password: PASSWORD,
      name: 'Receiver',
      tenantId: TENANT
    })
    const receiverId = (other.body as { user: { id: string } }).user.id
    await s.repositories.memberships.create({
      tenantId: TENANT,
      workspaceId: s.workspaceId,
      userId: receiverId,
      role: 'viewer',
      invitedByUserId: null,
      audit: {
        type: 'workspace.renamed',
        tenantId: TENANT,
        workspaceId: s.workspaceId,
        actorUserId: s.userId,
        at: new Date().toISOString()
      }
    })

    const res = await request(s.target.app.getHttpServer())
      .post('/account/delete')
      .set('Authorization', `Bearer ${s.accessToken}`)
      .send({
        password: PASSWORD,
        workspaces: [{ workspaceId: s.workspaceId, action: 'transfer', toUserId: receiverId }]
      })
    const row = await s.repo.findById({ id: s.userId, tenantId: TENANT })
    const receiver = await s.repositories.memberships.find({
      tenantId: TENANT,
      workspaceId: s.workspaceId,
      userId: receiverId
    })
    await s.target.app.close()

    expect(res.status).toBe(202)
    expect(receiver?.role).toBe('owner')
    expect(row?.deletionScheduledAt).toBeInstanceOf(Date)
  })

  // Scenario: the plain request. Expected: 202, the account scheduled and the workspace scheduled.
  it('schedules the account and the workspace', async () => {
    const s = await scenario()

    const res = await deleteWithWorkspace(s)
    const row = await s.repo.findById({ id: s.userId, tenantId: TENANT })
    const status = await workspaceStatus(s)
    await s.target.app.close()

    expect(res.status).toBe(202)
    expect(row?.deletionScheduledAt).toBeInstanceOf(Date)
    expect(status).toBe('pending_deletion')
  })

  // Scenario: the account shares ownership of a workspace, so the request names no entry. Expected:
  // 202, and after it and after a cancel the account's membership holds the same role. Why: the
  // account stays a member until the deletion runs, and a cancel has nothing to restore.
  it('keeps the membership with the same role through a schedule and a cancel', async () => {
    const s = await scenario()
    const other = await request(s.target.app.getHttpServer()).post('/register').send({
      email: 'co-owner@example.com',
      password: PASSWORD,
      name: 'Co-owner',
      tenantId: TENANT
    })
    await s.repositories.memberships.create({
      tenantId: TENANT,
      workspaceId: s.workspaceId,
      userId: (other.body as { user: { id: string } }).user.id,
      role: 'owner',
      invitedByUserId: null,
      audit: {
        type: 'workspace.renamed',
        tenantId: TENANT,
        workspaceId: s.workspaceId,
        actorUserId: s.userId,
        at: new Date().toISOString()
      }
    })
    const held = (): Promise<{ role: string } | null> =>
      s.repositories.memberships.find({
        tenantId: TENANT,
        workspaceId: s.workspaceId,
        userId: s.userId
      })

    const scheduled = await request(s.target.app.getHttpServer())
      .post('/account/delete')
      .set('Authorization', `Bearer ${s.accessToken}`)
      .send({ password: PASSWORD })
    const afterSchedule = await held()
    const cancelled = await request(s.target.app.getHttpServer())
      .post('/account/delete/cancel')
      .send({ email: 'leaving@example.com', password: PASSWORD, tenantId: TENANT })
    const afterCancel = await held()
    await s.target.app.close()

    expect(scheduled.status).toBe(202)
    expect(afterSchedule?.role).toBe('owner')
    expect(cancelled.status).toBe(204)
    expect(afterCancel?.role).toBe('owner')
  })
})
