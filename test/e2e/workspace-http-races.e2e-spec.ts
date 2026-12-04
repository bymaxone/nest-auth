/**
 * @fileoverview Concurrent removals and leaves of the two owners of a workspace, over HTTP.
 *
 * Both requests pass the guard on the same reads, so neither can know the other is in flight; the
 * last-owner rule and the actor check hold only because the repository decides them inside the
 * write. The in-memory repositories decide each write in one synchronous step, the way a host's
 * transaction serializes them, so these suites prove the library turns the repository's atomic
 * answer into the right HTTP outcome and never writes around it. They do not prove a database's
 * locking: that is the host repository's half, and the port's conformance cases own it.
 *
 * @layer Test
 */

import type { INestApplication } from '@nestjs/common'
import request from 'supertest'

import {
  BYMAX_AUTH_MEMBERSHIP_REPOSITORY,
  BYMAX_AUTH_WORKSPACE_REPOSITORY
} from '../../src/server/bymax-auth.constants'
import { WorkspaceAccessService } from '../../src/server/services/workspace-access.service'
import { bootstrapTestApp, type BootstrappedTestApp } from './setup'
import { memoryRepositories } from './workspace-memory-repositories'

/** How many fresh workspaces each race is run on. */
const ROUNDS = 5

interface Account {
  id: string
  authorization: string
}

interface CoOwned {
  workspaceId: string
  first: Account
  second: Account
}

/** The error code of a refused answer, or the status of an accepted one. */
const outcome = (res: request.Response): string =>
  res.status < 300
    ? String(res.status)
    : String((res.body as { error?: { code?: string } }).error?.code)

describe('owner races over HTTP (E2E)', () => {
  let boot: BootstrappedTestApp
  let app: INestApplication
  let repositories: ReturnType<typeof memoryRepositories>
  let sequence = 0

  beforeAll(async () => {
    repositories = memoryRepositories()
    boot = await bootstrapTestApp(
      {
        tokenDelivery: 'bearer',
        workspaces: {
          enabled: true,
          roles: { hierarchy: { owner: ['viewer'], viewer: [] }, ownerRole: 'owner' }
        }
      },
      {
        controllers: { auth: true, workspaces: true },
        extraModuleProviders: [
          { provide: BYMAX_AUTH_WORKSPACE_REPOSITORY, useValue: repositories.workspaces },
          { provide: BYMAX_AUTH_MEMBERSHIP_REPOSITORY, useValue: repositories.memberships }
        ]
      }
    )
    app = boot.app
  })

  afterAll(async () => {
    await app.close()
  })

  async function signUp(): Promise<Account> {
    sequence += 1
    const res = await request(app.getHttpServer())
      .post('/register')
      .send({
        email: `race${sequence}@example.com`,
        password: 'SuperSecret123!',
        name: `Race ${sequence}`,
        tenantId: 'tenant-1'
      })
    const body = res.body as { accessToken: string; user: { id: string } }
    return { id: body.user.id, authorization: `Bearer ${body.accessToken}` }
  }

  /** A workspace with two active owners, each already admitted once so the guard has cached them. */
  async function coOwned(): Promise<CoOwned> {
    const [first, second] = [await signUp(), await signUp()]
    const created = await send('post', '/workspaces', first).send({ name: 'Shared' })
    const workspaceId = (created.body as { id: string }).id
    repositories.seedMember(workspaceId, second.id, 'owner')
    await app
      .get(WorkspaceAccessService, { strict: false })
      .invalidateMembership({ tenantId: 'tenant-1', workspaceId, userId: second.id })
    for (const owner of [first, second]) {
      await send('get', `/workspaces/${workspaceId}/access`, owner).expect(200)
    }
    return { workspaceId, first, second }
  }

  function send(method: 'get' | 'post' | 'delete', path: string, account: Account): request.Test {
    return request(app.getHttpServer())[method](path).set('Authorization', account.authorization)
  }

  /**
   * Lands the end of a membership right after the next membership read, before the write that
   * read leads to: the other request of a race, committed in the gap a real interleaving leaves.
   */
  function endAfterNextRead(workspaceId: string, userId: string): void {
    repositories.afterNextFind(() => {
      void repositories.memberships.remove({
        tenantId: 'tenant-1',
        workspaceId,
        userId,
        ownerRole: 'owner',
        audit: {
          type: 'member.left',
          tenantId: 'tenant-1',
          workspaceId,
          actorUserId: userId,
          userId,
          at: ''
        }
      })
    })
  }

  /** The active owners the repository holds for a workspace, by user id. */
  async function ownersOf(workspaceId: string): Promise<string[]> {
    const page = await repositories.memberships.listForWorkspace({
      tenantId: 'tenant-1',
      workspaceId,
      limit: 100
    })
    return page.items
      .filter((m) => m.status === 'active' && m.role === 'owner')
      .map((m) => m.userId)
  }

  /*
   * Scenario: the two owners of a workspace both leave at the same moment, on several fresh
   *   workspaces.
   * Expected: in every round exactly one leave answers 204 and the other `auth.last_owner`, and
   *   the one who stayed is the workspace's only owner.
   * Why: each guard saw two owners, so only the write itself can see that the first leave made
   *   the second owner the last one; a check before the write would let both go and orphan it.
   */
  it('lets exactly one of two owners leave when both leave at once', async () => {
    for (let round = 0; round < ROUNDS; round += 1) {
      // Arrange
      const { workspaceId, first, second } = await coOwned()

      const writes = jest.spyOn(repositories.memberships, 'remove')

      // Act
      const answers = await Promise.all(
        [first, second].map((owner) => send('post', `/workspaces/${workspaceId}/leave`, owner))
      )

      // Assert
      expect(writes).toHaveBeenCalledTimes(2)
      writes.mockRestore()
      expect(answers.map(outcome).sort()).toEqual(['204', 'auth.last_owner'])
      const stayed = answers[0]?.status === 204 ? second : first
      expect(await ownersOf(workspaceId)).toEqual([stayed.id])
    }
  })

  /*
   * Scenario: the two owners of a workspace remove each other at the same moment, on several fresh
   *   workspaces.
   * Expected: in every round exactly one removal answers 204; the other is refused, and the owner
   *   whose removal applied is the only owner left.
   * Why: each guard admitted its caller as an owner; once one removal lands, the other caller is
   *   no longer an owner, and only the repository's actor check stops a removed owner's request
   *   from removing the last one.
   */
  it('applies exactly one of two owners removing each other at once', async () => {
    for (let round = 0; round < ROUNDS; round += 1) {
      // Arrange
      const { workspaceId, first, second } = await coOwned()

      // Act
      const answers = await Promise.all([
        send('delete', `/workspaces/${workspaceId}/members/${second.id}`, first),
        send('delete', `/workspaces/${workspaceId}/members/${first.id}`, second)
      ])

      // Assert
      expect(answers.filter((res) => res.status === 204)).toHaveLength(1)
      const refused = answers.find((res) => res.status !== 204) as request.Response
      expect(['auth.insufficient_workspace_role', 'auth.workspace_not_found']).toContain(
        outcome(refused)
      )
      const winner = answers[0]?.status === 204 ? first : second
      expect(await ownersOf(workspaceId)).toEqual([winner.id])
    }
  })

  /*
   * Scenario: one owner leaves while the other owner removes them, at the same moment, on several
   *   fresh workspaces.
   * Expected: in every round exactly one of the two answers 204, the other answers
   *   `auth.workspace_not_found`, and the owner who did not leave is the only owner left.
   * Why: both writes end the same membership; the second must find it gone and report that,
   *   rather than answer success for a change it did not make or remove the remaining owner.
   */
  it('ends the membership once when a leave and a removal of it race', async () => {
    for (let round = 0; round < ROUNDS; round += 1) {
      // Arrange
      const { workspaceId, first, second } = await coOwned()

      // Act
      const answers = await Promise.all([
        send('post', `/workspaces/${workspaceId}/leave`, first),
        send('delete', `/workspaces/${workspaceId}/members/${first.id}`, second)
      ])

      // Assert
      expect(answers.map(outcome).sort()).toEqual(['204', 'auth.workspace_not_found'])
      expect(await ownersOf(workspaceId)).toEqual([second.id])
    }
  })

  /*
   * Scenario: an owner asks to remove the other owner, and between the library's read of the
   *   target and its write, the other owner's removal of the caller commits.
   * Expected: the request answers `auth.insufficient_workspace_role`, and the owner it targeted is
   *   still the workspace's only owner.
   * Why: the parallel rounds above settle before the second request reaches the write, so they
   *   never show the write itself deciding; this lands the other removal in exactly that gap, where
   *   only the actor check inside the write keeps a removed owner from removing the last one.
   */
  it('refuses a removal whose caller was removed after the read and before the write', async () => {
    // Arrange
    const { workspaceId, first, second } = await coOwned()
    endAfterNextRead(workspaceId, first.id)

    // Act
    const res = await send('delete', `/workspaces/${workspaceId}/members/${second.id}`, first)

    // Assert
    expect(outcome(res)).toBe('auth.insufficient_workspace_role')
    expect(await ownersOf(workspaceId)).toEqual([second.id])
  })

  /*
   * Scenario: an owner asks to remove the other owner, and between the library's read of the
   *   target and its write, the target's own leave commits.
   * Expected: the removal answers `auth.workspace_not_found`, and the caller is the only owner.
   * Why: the write is told the role the target was read with; finding the membership gone, it must
   *   report that rather than claim a removal it did not make.
   */
  it('reports a removal whose target left after the read and before the write as not found', async () => {
    // Arrange
    const { workspaceId, first, second } = await coOwned()
    endAfterNextRead(workspaceId, first.id)

    // Act
    const res = await send('delete', `/workspaces/${workspaceId}/members/${first.id}`, second)

    // Assert
    expect(outcome(res)).toBe('auth.workspace_not_found')
    expect(await ownersOf(workspaceId)).toEqual([second.id])
  })
})
