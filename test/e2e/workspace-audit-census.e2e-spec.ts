/**
 * @fileoverview A census of the audit event every workspace and membership write carries.
 *
 * The repository ports take the audit event inside the write it describes, so the row and its
 * record commit together. This suite derives, from the port declarations themselves, every method
 * whose input requires an `audit`, drives one workspace through its whole life over HTTP and the
 * two job entry points, and checks each write the repositories received: its event has the type
 * that write stands for and names the same tenant, workspace and member as the write. A new
 * audited method that no flow reaches fails the census by name.
 *
 * @layer Test
 */

import { join } from 'node:path'

import type { INestApplication } from '@nestjs/common'
import request from 'supertest'

import {
  BYMAX_AUTH_MEMBERSHIP_REPOSITORY,
  BYMAX_AUTH_WORKSPACE_REPOSITORY
} from '../../src/server/bymax-auth.constants'
import type { HookContext } from '../../src/server/interfaces/auth-hooks.interface'
import { MembershipService } from '../../src/server/services/membership.service'
import { WorkspaceAccessService } from '../../src/server/services/workspace-access.service'
import { WorkspaceService } from '../../src/server/services/workspace.service'
import { readPort } from './port-ast'
import { bootstrapTestApp, freezeClock, restoreClock, type BootstrappedTestApp } from './setup'
import { memoryRepositories } from './workspace-memory-repositories'

const INTERFACES = join(__dirname, '../../src/server/interfaces')
const WORKSPACE_PORT = join(INTERFACES, 'workspace-repository.interface.ts')
const MEMBERSHIP_PORT = join(INTERFACES, 'membership-repository.interface.ts')
const PASSWORD = 'SuperSecret123!'
const TOKEN_IN_MAIL = /[0-9a-f]{64}/
const DAY_MS = 86_400_000

const CONTEXT: HookContext = {
  plane: 'dashboard',
  tenantId: 'tenant-1',
  ip: '203.0.113.7',
  userAgent: 'jest',
  sanitizedHeaders: {}
}

/** The event types each audited write may carry, by `port.method`. */
const TYPES_BY_WRITE: Record<string, string[]> = {
  'workspaces.createWithOwner': ['workspace.created'],
  'workspaces.rename': ['workspace.renamed'],
  'workspaces.updateStatus': [
    'workspace.deletion_scheduled',
    'workspace.restored',
    'workspace.deleted'
  ],
  'memberships.create': ['invitation.accepted'],
  'memberships.changeRole': ['member.role_changed'],
  'memberships.remove': ['member.removed', 'member.left'],
  'memberships.transferOwnership': ['ownership.transferred'],
  'memberships.removeAllForUser': ['member.removed']
}

/** One write a repository received, with what it answered. */
interface Write {
  method: string
  params: Record<string, unknown> & { audit: Record<string, unknown> }
  result: unknown
}

interface Account {
  id: string
  authorization: string
}

/** Every method of a port whose input type requires an `audit` property, as `port.method`. */
function auditedMethods(): string[] {
  const ports: Array<[string, ReturnType<typeof readPort>]> = [
    ['workspaces', readPort(WORKSPACE_PORT, 'IWorkspaceRepository')],
    ['memberships', readPort(MEMBERSHIP_PORT, 'IMembershipRepository', [WORKSPACE_PORT])]
  ]
  return ports.flatMap(([port, parsed]) =>
    parsed.methods
      .filter((method) =>
        method.params.some((param) => parsed.localTypes.get(param.type)?.has('audit') === true)
      )
      .map((method) => `${port}.${method.name}`)
  )
}

/** Wraps a repository so every call that carries an `audit` is recorded with its answer. */
function recorded<T extends object>(port: string, repository: T, writes: Write[]): T {
  const wrapped: Record<string, unknown> = {}
  for (const [name, member] of Object.entries(repository)) {
    if (typeof member !== 'function') continue
    wrapped[name] = async (params: Write['params']) => {
      const result: unknown = await (member as (p: unknown) => Promise<unknown>)(params)
      if (params?.audit !== undefined) writes.push({ method: `${port}.${name}`, params, result })
      return result
    }
  }
  return wrapped as T
}

/**
 * Whether a repository answer reports that the write was made: `'ok'`, a creation's
 * `{ status: 'created' }`, or an account removal's `{ result: 'ok' }`.
 */
function applied(result: unknown): boolean {
  if (typeof result !== 'object' || result === null) return result === 'ok'
  const answer = result as { status?: string; result?: string }
  return answer.status === 'created' || answer.result === 'ok'
}

/** The keys an event must share with its write, each checked only where the write names it. */
const SHARED_KEYS = ['tenantId', 'workspaceId', 'userId', 'fromUserId', 'toUserId'] as const

/** What is wrong with the event one write carried, as readable lines; empty when nothing is. */
function mismatches({ method, params }: Write): string[] {
  const { audit } = params
  const problems: string[] = []
  if (TYPES_BY_WRITE[method]?.includes(String(audit.type)) !== true) {
    problems.push(`${method} carried a ${String(audit.type)} event`)
  }
  for (const key of SHARED_KEYS) {
    if (key in params && audit[key] !== params[key]) {
      problems.push(
        `${method} wrote ${key} ${String(params[key])}, its event names ${String(audit[key])}`
      )
    }
  }
  return problems
}

describe('the audit event of every workspace and membership write (E2E)', () => {
  let boot: BootstrappedTestApp
  let app: INestApplication
  let repositories: ReturnType<typeof memoryRepositories>
  const writes: Write[] = []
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
          deletionGraceDays: 1
        }
      },
      {
        controllers: { auth: true, workspaces: true, workspaceInvitations: true },
        extraModuleProviders: [
          {
            provide: BYMAX_AUTH_WORKSPACE_REPOSITORY,
            useValue: recorded('workspaces', repositories.workspaces, writes)
          },
          {
            provide: BYMAX_AUTH_MEMBERSHIP_REPOSITORY,
            useValue: recorded('memberships', repositories.memberships, writes)
          }
        ]
      }
    )
    app = boot.app
  })

  afterAll(async () => {
    restoreClock()
    await app.close()
  })

  async function signUp(): Promise<Account & { email: string }> {
    sequence += 1
    const email = `census${sequence}@example.com`
    const res = await request(app.getHttpServer())
      .post('/register')
      .send({ email, password: PASSWORD, name: `Census ${sequence}`, tenantId: 'tenant-1' })
    const body = res.body as { accessToken: string; user: { id: string } }
    await boot.repo.updateEmailVerified({ id: body.user.id, tenantId: 'tenant-1', verified: true })
    return { id: body.user.id, email, authorization: `Bearer ${body.accessToken}` }
  }

  function send(
    method: 'post' | 'patch' | 'delete',
    path: string,
    account: Account,
    body?: object
  ): request.Test {
    const call = request(app.getHttpServer())
      [method](path)
      .set('Authorization', account.authorization)
    return body === undefined ? call : call.send(body)
  }

  /** Creates, renames and staffs a workspace: an owner, and an invitee who accepted. */
  async function staffed(): Promise<{ workspaceId: string; owner: Account; invitee: Account }> {
    const [owner, invitee] = [await signUp(), await signUp()]
    const created = await send('post', '/workspaces', owner, { name: 'Census' }).expect(201)
    const workspaceId = (created.body as { id: string }).id
    await send('patch', `/workspaces/${workspaceId}`, owner, { name: 'Census renamed' }).expect(200)
    await send('post', `/workspaces/${workspaceId}/invitations`, owner, {
      email: invitee.email,
      role: 'viewer'
    }).expect(204)
    const mail = [...boot.email.sentEmails].reverse().find((sent) => sent.to === invitee.email)
    const token = TOKEN_IN_MAIL.exec(mail?.html ?? '')?.[0] ?? ''
    await send('post', '/workspaces/invitations/accept', invitee, { token }).expect(200)
    return { workspaceId, owner, invitee }
  }

  /** Every member write: a role change, a transfer, a leave and a removal. */
  async function membersChanged(
    workspaceId: string,
    owner: Account,
    invitee: Account
  ): Promise<void> {
    const path = `/workspaces/${workspaceId}`
    await send('patch', `${path}/members/${invitee.id}`, owner, { role: 'editor' }).expect(200)
    await send('post', `${path}/transfer-ownership`, owner, {
      userId: invitee.id,
      demoteSelfTo: 'viewer',
      password: PASSWORD
    }).expect(204)
    await send('post', `${path}/leave`, owner).expect(204)
    const third = await signUp()
    repositories.seedMember(workspaceId, third.id, 'viewer')
    await app
      .get(WorkspaceAccessService, { strict: false })
      .invalidateMembership({ tenantId: 'tenant-1', workspaceId, userId: third.id })
    await send('delete', `${path}/members/${third.id}`, invitee).expect(204)
  }

  /** Every status write, the finalizing job and the account removal that follows it. */
  async function lifecycleRun(workspaceId: string, owner: Account): Promise<void> {
    const path = `/workspaces/${workspaceId}`
    await send('post', `${path}/schedule-deletion`, owner, { password: PASSWORD }).expect(204)
    await send('post', `${path}/restore`, owner).expect(204)
    await send('post', `${path}/schedule-deletion`, owner, { password: PASSWORD }).expect(204)
    jest.setSystemTime(Date.now() + 2 * DAY_MS)
    const ref = { tenantId: 'tenant-1', workspaceId }
    expect(await app.get(WorkspaceService, { strict: false }).finalizeDeletion(ref)).toBe('deleted')
    await app
      .get(MembershipService, { strict: false })
      .removeAllForUser('tenant-1', owner.id, owner.id, CONTEXT)
  }

  /*
   * Scenario: one workspace is created, renamed and joined through an invitation; its member's
   *   role is changed, ownership is handed over, the old owner leaves and a third member is
   *   removed; it is scheduled for deletion, restored, scheduled again and finalized by the job,
   *   and its last owner's account removal runs.
   * Expected: the writes that applied cover exactly the port methods whose input requires an
   *   `audit`; each carried an event of the type that write stands for, naming the write's tenant,
   *   its workspace when it has one, and its member when it has one; and the events arrive in the
   *   order of the flow.
   * Why: an event that rides inside the write is only an audit trail if every write carries one,
   *   and the right one: a write the census does not reach, or an event naming another workspace
   *   or member, is a gap in the record that nothing else would show.
   */
  it('carries a matching audit event on every write of every audited method', async () => {
    // Arrange
    freezeClock()
    const expected = auditedMethods()

    // Act
    const { workspaceId, owner, invitee } = await staffed()
    await membersChanged(workspaceId, owner, invitee)
    await lifecycleRun(workspaceId, invitee)

    // Assert
    const made = writes.filter((write) => applied(write.result))
    expect([...new Set(made.map((write) => write.method))].sort()).toEqual([...expected].sort())
    expect(Object.keys(TYPES_BY_WRITE).sort()).toEqual([...expected].sort())
    expect(made.flatMap(mismatches)).toEqual([])
    expect(made.map((write) => write.params.audit.type)).toEqual([
      'workspace.created',
      'workspace.renamed',
      'invitation.accepted',
      'member.role_changed',
      'ownership.transferred',
      'member.left',
      'member.removed',
      'workspace.deletion_scheduled',
      'workspace.restored',
      'workspace.deletion_scheduled',
      'workspace.deleted',
      'member.removed'
    ])
  })
})
