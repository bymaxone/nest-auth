/**
 * End-to-end: one identity across several workspaces.
 *
 * The specs drive the real HTTP stack over the in-memory repositories with a single access token
 * per account. What they pin is that the token carries no workspace: each request is judged by the
 * workspace in its path alone, so one account holds a different role in each workspace at once,
 * requests for two workspaces can run side by side, and a change to the membership in one
 * workspace does not reach the same account's membership in another.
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
import { bootstrapTestApp, expectAuthError, type BootstrappedTestApp } from './setup'
import { memoryRepositories } from './workspace-memory-repositories'

interface Account {
  id: string
  authorization: string
}

interface Listed {
  items: { workspace: { id: string }; role: string }[]
}

interface Access {
  role: string
  workspace: { id: string; name: string }
}

describe('one identity across workspaces (E2E)', () => {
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
          roles: {
            hierarchy: { owner: ['editor', 'viewer'], editor: ['viewer'], viewer: [] },
            ownerRole: 'owner'
          },
          // A rename is the editor-level write that tells an editor from a viewer here
          permissions: { manageWorkspace: ['owner', 'editor'] }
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
        email: `identity${sequence}@example.com`,
        password: 'SuperSecret123!',
        name: `Identity ${sequence}`,
        tenantId: 'tenant-1'
      })
    const body = res.body as { accessToken: string; user: { id: string } }
    return { id: body.user.id, authorization: `Bearer ${body.accessToken}` }
  }

  async function createWorkspace(owner: Account, name: string): Promise<string> {
    const res = await send('post', '/workspaces', owner, { name })
    expect(res.status).toBe(201)
    return (res.body as { id: string }).id
  }

  async function addMember(workspaceId: string, account: Account, role: string): Promise<void> {
    repositories.seedMember(workspaceId, account.id, role)
    await app
      .get(WorkspaceAccessService, { strict: false })
      .invalidateMembership({ tenantId: 'tenant-1', workspaceId, userId: account.id })
  }

  function send(
    method: 'get' | 'patch' | 'post' | 'delete',
    path: string,
    account: Account,
    body?: object
  ): request.Test {
    const call = request(app.getHttpServer())
      [method](path)
      .set('Authorization', account.authorization)
    return body === undefined ? call : call.send(body)
  }

  /** The caller's memberships, as `[workspaceId, role]` pairs sorted by workspace id. */
  async function rolesListed(account: Account): Promise<string[][]> {
    const res = await send('get', '/workspaces', account)
    expect(res.status).toBe(200)
    return (res.body as Listed).items
      .map((item) => [item.workspace.id, item.role])
      .sort((a, b) => String(a[0]).localeCompare(String(b[0])))
  }

  /** Two workspaces, each with its own owner, that one member belongs to with a role in each. */
  async function twoWorkspaces(
    roleInA: string,
    roleInB: string
  ): Promise<{ a: string; b: string; ownerA: Account; member: Account }> {
    const [ownerA, ownerB, member] = [await signUp(), await signUp(), await signUp()]
    const a = await createWorkspace(ownerA, 'Workspace A')
    const b = await createWorkspace(ownerB, 'Workspace B')
    await addMember(a, member, roleInA)
    await addMember(b, member, roleInB)
    return { a, b, ownerA, member }
  }

  describe('different roles for one identity', () => {
    /*
     * Scenario: one account owns a workspace, is an editor in a second and a viewer in a third,
     *   all under the one access token it signed up with.
     * Expected: the list names the three workspaces, each with its own role, and the access route
     *   of each answers that same role.
     * Why: the role belongs to the membership and not to the identity or its token, so one
     *   identity holds three different roles at the same moment.
     */
    it('lists and answers each workspace with the role held there', async () => {
      // Arrange
      const person = await signUp()
      const other = await signUp()
      const owned = await createWorkspace(person, 'Owned')
      const edited = await createWorkspace(other, 'Edited')
      const viewed = await createWorkspace(other, 'Viewed')
      await addMember(edited, person, 'editor')
      await addMember(viewed, person, 'viewer')
      const expected = [
        [owned, 'owner'],
        [edited, 'editor'],
        [viewed, 'viewer']
      ].sort((x, y) => String(x[0]).localeCompare(String(y[0])))

      // Act
      const listed = await rolesListed(person)
      const answered = await Promise.all(
        [owned, edited, viewed].map(async (id) => {
          const body = (await send('get', `/workspaces/${id}/access`, person)).body as Access
          return [body.workspace.id, body.role]
        })
      )

      // Assert
      expect(listed).toEqual(expected)
      expect(answered.sort((x, y) => String(x[0]).localeCompare(String(y[0])))).toEqual(expected)
    })
  })

  describe('two workspaces in parallel under one token', () => {
    /*
     * Scenario: a member who is an editor of A and a viewer of B sends, with one token and all at
     *   once, interleaved access reads of both and an editor-only rename of each.
     * Expected: every read of A answers A with editor and every read of B answers B with viewer;
     *   the rename of A applies and the rename of B is refused for the role, and A alone carries
     *   the new name afterwards.
     * Why: two browser tabs on two workspaces share one token; each request must be judged by the
     *   workspace in its own path, never by one the other request resolved.
     */
    it('judges each concurrent request by the workspace in its own path', async () => {
      // Arrange
      const { a, b, member } = await twoWorkspaces('editor', 'viewer')
      const reads = Array.from({ length: 12 }, (_, i) => (i % 2 === 0 ? a : b))

      // Act
      const [renameA, renameB, ...answers] = await Promise.all([
        send('patch', `/workspaces/${a}`, member, { name: 'Renamed A' }),
        send('patch', `/workspaces/${b}`, member, { name: 'Renamed B' }),
        ...reads.map((id) => send('get', `/workspaces/${id}/access`, member))
      ])

      // Assert
      expect(renameA?.status).toBe(200)
      expectAuthError(renameB as request.Response, 'auth.insufficient_workspace_role')
      expect(answers.map((res) => [res.status, (res.body as Access).workspace.id])).toEqual(
        reads.map((id) => [200, id])
      )
      expect(answers.map((res) => (res.body as Access).role)).toEqual(
        reads.map((id) => (id === a ? 'editor' : 'viewer'))
      )
      const after = await Promise.all(
        [a, b].map((id) => send('get', `/workspaces/${id}/access`, member))
      )
      expect(after.map((res) => (res.body as Access).workspace.name)).toEqual([
        'Renamed A',
        'Workspace B'
      ])
    })
  })

  describe('a change in one workspace leaves the same member in another alone', () => {
    /*
     * Scenario: a member is an editor of A and of B, and both answers are cached by a first read;
     *   the owner of A then demotes them to viewer in A.
     * Expected: A answers viewer at once; B still answers editor, lists editor, and still accepts
     *   an editor-only rename.
     * Why: the cached access is keyed by workspace and member, so a version bump for A must not
     *   reach B, and must not be confused with it either.
     */
    it('keeps the role in B when the role in A is changed', async () => {
      // Arrange
      const { a, b, ownerA, member } = await twoWorkspaces('editor', 'editor')
      await send('get', `/workspaces/${a}/access`, member).expect(200)
      await send('get', `/workspaces/${b}/access`, member).expect(200)

      // Act
      const changed = await send('patch', `/workspaces/${a}/members/${member.id}`, ownerA, {
        role: 'viewer'
      })

      // Assert
      expect(changed.status).toBe(200)
      expect((await send('get', `/workspaces/${a}/access`, member)).body).toMatchObject({
        role: 'viewer'
      })
      expect((await send('get', `/workspaces/${b}/access`, member)).body).toMatchObject({
        role: 'editor'
      })
      expect(await rolesListed(member)).toEqual(
        [
          [a, 'viewer'],
          [b, 'editor']
        ].sort((x, y) => String(x[0]).localeCompare(String(y[0])))
      )
      expect((await send('patch', `/workspaces/${b}`, member, { name: 'Still B' })).status).toBe(
        200
      )
    })

    /*
     * Scenario: a member of A and of B, with both answers cached, is removed from A by its owner.
     * Expected: A answers `auth.workspace_not_found`; B still answers 200 with the same role, the
     *   list holds B alone, and the account's session still reads `/me`.
     * Why: a removal ends one membership; the identity, its session and its other memberships are
     *   not part of it.
     */
    it('keeps access to B and the session when the member is removed from A', async () => {
      // Arrange
      const { a, b, ownerA, member } = await twoWorkspaces('editor', 'viewer')
      await send('get', `/workspaces/${a}/access`, member).expect(200)
      await send('get', `/workspaces/${b}/access`, member).expect(200)

      // Act
      const removed = await send('delete', `/workspaces/${a}/members/${member.id}`, ownerA)

      // Assert
      expect(removed.status).toBe(204)
      expectAuthError(
        await send('get', `/workspaces/${a}/access`, member),
        'auth.workspace_not_found'
      )
      expect((await send('get', `/workspaces/${b}/access`, member)).body).toMatchObject({
        role: 'viewer',
        workspace: { id: b }
      })
      expect(await rolesListed(member)).toEqual([[b, 'viewer']])
      expect((await send('get', '/me', member)).status).toBe(200)
    })
  })
})
