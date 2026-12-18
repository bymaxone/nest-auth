/**
 * @fileoverview Tests for `WorkspaceAuditService`: the window, the filters, the cursor, who sees an
 * invited address, per-tenant names, and the reads a repository may leave out.
 *
 * @layer Test
 */

import { AUTH_ERROR_CODES } from '../errors/auth-error-codes'
import { AuthException } from '../errors/auth-exception'
import type { SafeAuthUser } from '../interfaces/user-repository.interface'
import type {
  IWorkspaceAuditRepository,
  StoredWorkspaceAuditEvent,
  StoredWorkspaceAuditEventWithWorkspace
} from '../interfaces/workspace-audit-repository.interface'
import {
  NOW,
  WORKSPACE_REF,
  optionsWithoutWorkspaces,
  workspaceOptions
} from './__tests__/workspace-service-harness'
import { decodeWorkspaceCursor, workspaceQueryKey } from '../utils/workspace-cursor'
import { WorkspaceAuditService } from './workspace-audit.service'

const OWNER = { userId: 'owner-1', role: 'owner' }
const VIEWER = { userId: 'viewer-1', role: 'viewer' }
const DAY = 86_400_000

function account(id: string, tenantId = 't1'): SafeAuthUser {
  return { id, tenantId, name: `Name ${id}`, email: `${id}@example.com` } as SafeAuthUser
}

function base(
  tenantId = 't1',
  workspaceId = 'w1'
): {
  tenantId: string
  workspaceId: string
  at: string
} {
  return { tenantId, workspaceId, at: '2026-01-09T10:00:00.000Z' }
}

const INVITED: StoredWorkspaceAuditEvent = {
  ...base(),
  id: 'e1',
  type: 'member.invited',
  actorUserId: 'a',
  email: 'new@example.com',
  role: 'viewer'
}
const ROLE_CHANGED: StoredWorkspaceAuditEvent = {
  ...base(),
  id: 'e2',
  type: 'member.role_changed',
  actorUserId: 'a',
  userId: 'b',
  from: 'viewer',
  to: 'editor'
}
const TRANSFERRED: StoredWorkspaceAuditEvent = {
  ...base(),
  id: 'e3',
  type: 'ownership.transferred',
  actorUserId: 'a',
  fromUserId: 'a',
  toUserId: 'c'
}
const ACCEPTED: StoredWorkspaceAuditEvent = {
  ...base(),
  id: 'e4',
  type: 'invitation.accepted',
  actorUserId: null,
  email: 'joined@example.com',
  role: 'viewer',
  userId: 'd'
}
const REMOVED: StoredWorkspaceAuditEvent = {
  ...base(),
  id: 'e5',
  type: 'member.removed',
  actorUserId: 'a',
  userId: 'gone'
}
const RENAMED: StoredWorkspaceAuditEvent = {
  ...base(),
  id: 'e6',
  type: 'workspace.renamed',
  actorUserId: 'a'
}
const DENIED: StoredWorkspaceAuditEvent = {
  ...base(),
  id: 'e7',
  type: 'access.denied',
  actorUserId: null,
  userId: 'a',
  surface: 'http',
  code: 'auth.workspace_not_found',
  reason: 'not_member',
  suppressedCount: 0
}

function withWorkspace(
  event: StoredWorkspaceAuditEvent,
  name = 'Acme'
): StoredWorkspaceAuditEventWithWorkspace {
  return { ...event, workspaceName: name }
}

interface Rig {
  service: WorkspaceAuditService
  list: jest.Mock
  listForTenant: jest.Mock | undefined
  listAcrossTenants: jest.Mock | undefined
  findById: jest.Mock
}

function build(
  items: StoredWorkspaceAuditEvent[],
  parts: { tenantPort?: boolean; nextCursor?: string | null } = {}
): Rig {
  const nextCursor = parts.nextCursor === undefined ? 'more' : parts.nextCursor
  const list = jest.fn().mockResolvedValue({ items, nextCursor })
  const repository: Record<string, jest.Mock> = { list }
  let listForTenant: jest.Mock | undefined
  let listAcrossTenants: jest.Mock | undefined
  if (parts.tenantPort !== false) {
    listForTenant = jest
      .fn()
      .mockResolvedValue({ items: items.map((e) => withWorkspace(e)), nextCursor })
    listAcrossTenants = jest
      .fn()
      .mockResolvedValue({ items: items.map((e) => withWorkspace(e)), nextCursor })
    repository['listForTenant'] = listForTenant
    repository['listAcrossTenants'] = listAcrossTenants
  }
  const findById = jest.fn(({ id, tenantId }: { id: string; tenantId: string }) =>
    Promise.resolve(id === 'gone' ? null : account(id, tenantId))
  )
  const service = new WorkspaceAuditService(
    repository as never,
    { findById } as never,
    workspaceOptions()
  )
  return { service, list, listForTenant, listAcrossTenants, findById }
}

interface Refusal {
  code: string
  details: unknown
}

async function refusal(run: () => Promise<unknown>): Promise<Refusal> {
  try {
    await run()
  } catch (error) {
    if (error instanceof AuthException) {
      const { code, details } = (error.getResponse() as { error: Refusal }).error
      return { code, details }
    }
    throw error
  }
  throw new Error('expected a refusal')
}

describe('WorkspaceAuditService', () => {
  beforeEach(() => {
    jest.useFakeTimers({ now: NOW })
  })
  afterEach(() => {
    jest.useRealTimers()
  })

  it('refuses to build without the workspace options', () => {
    expect(
      () => new WorkspaceAuditService({} as never, {} as never, optionsWithoutWorkspaces())
    ).toThrow('needs workspaces.enabled')
  })

  describe('list', () => {
    // Scenario: no window named. Expected: the repository receives the last 30 days ending now.
    it('reads the last 30 days by default and bounds the page', async () => {
      const { service, list } = build([RENAMED])

      await service.list(WORKSPACE_REF, OWNER)

      expect(list).toHaveBeenCalledWith({
        ...WORKSPACE_REF,
        from: new Date(NOW.getTime() - 30 * DAY).toISOString(),
        to: NOW.toISOString(),
        limit: 50
      })
    })

    // Scenario: only `from`. Expected: `to` is now; a `from` older than 90 days is refused.
    it('refuses a window wider than 90 days, and one that runs backwards or is unreadable', async () => {
      const { service, list } = build([])
      const wide = new Date(NOW.getTime() - 91 * DAY).toISOString()
      const exact = new Date(NOW.getTime() - 90 * DAY).toISOString()

      const tooWide = await refusal(() => service.list(WORKSPACE_REF, OWNER, { from: wide }))
      await service.list(WORKSPACE_REF, OWNER, { from: exact })
      const backwards = await refusal(() =>
        service.list(WORKSPACE_REF, OWNER, { from: NOW.toISOString(), to: NOW.toISOString() })
      )
      const garbage = await refusal(() => service.list(WORKSPACE_REF, OWNER, { to: 'nope' }))
      const garbageFrom = await refusal(() => service.list(WORKSPACE_REF, OWNER, { from: 'nope' }))

      expect(tooWide.code).toBe(AUTH_ERROR_CODES.VALIDATION)
      expect(tooWide).toMatchObject({ details: [{ field: 'from' }] })
      expect(backwards.code).toBe(AUTH_ERROR_CODES.VALIDATION)
      expect(garbage).toMatchObject({ details: [{ field: 'to' }] })
      expect(garbageFrom).toMatchObject({ details: [{ field: 'from' }] })
      expect(list).toHaveBeenCalledTimes(1)
    })

    // Scenario: one filter named. Expected: the repository receives that key and no other, not keys
    // holding `undefined`. Why: an adapter that tests for a key's presence would read an absent filter
    // as one the caller set.
    it('passes only the filters the caller named', async () => {
      const { service, list } = build([])
      const window = {
        from: new Date(NOW.getTime() - 30 * DAY).toISOString(),
        to: NOW.toISOString(),
        limit: 50
      }

      await service.list(WORKSPACE_REF, OWNER, { actorUserId: 'a' })
      await service.list(WORKSPACE_REF, OWNER, { subjectUserId: 'b' })

      expect(list.mock.calls[0][0]).toStrictEqual({ ...WORKSPACE_REF, ...window, actorUserId: 'a' })
      expect(list.mock.calls[1][0]).toStrictEqual({
        ...WORKSPACE_REF,
        ...window,
        subjectUserId: 'b'
      })
    })

    // Scenario: each refusal of the window and of the types. Expected: the message tells the caller
    // what to change.
    it('says what is wrong with a refused window or type', async () => {
      const { service } = build([])
      const wide = new Date(NOW.getTime() - 91 * DAY).toISOString()

      const tooWide = await refusal(() => service.list(WORKSPACE_REF, OWNER, { from: wide }))
      const backwards = await refusal(() =>
        service.list(WORKSPACE_REF, OWNER, { from: NOW.toISOString(), to: NOW.toISOString() })
      )
      const garbageTo = await refusal(() => service.list(WORKSPACE_REF, OWNER, { to: 'nope' }))
      const garbageFrom = await refusal(() => service.list(WORKSPACE_REF, OWNER, { from: 'nope' }))
      const unknown = await refusal(() =>
        service.list(WORKSPACE_REF, OWNER, { types: ['access.denied'] })
      )

      expect(tooWide).toMatchObject({
        details: [{ field: 'from', message: 'the window must not be wider than 90 days' }]
      })
      expect(backwards).toMatchObject({
        details: [{ field: 'from', message: 'from must be before to' }]
      })
      expect(garbageTo).toMatchObject({
        details: [{ field: 'to', message: 'to must be an ISO-8601 instant' }]
      })
      expect(garbageFrom).toMatchObject({
        details: [{ field: 'from', message: 'from must be an ISO-8601 instant' }]
      })
      expect(unknown).toMatchObject({
        details: [{ field: 'types', message: 'types holds a type no trail has: access.denied' }]
      })
    })

    it('passes the types once each, and the actor and subject filters', async () => {
      const { service, list } = build([])

      await service.list(WORKSPACE_REF, OWNER, {
        types: ['member.removed', 'member.removed', 'member.left'],
        actorUserId: 'a',
        subjectUserId: 'b',
        limit: 7
      })

      expect(list.mock.calls[0][0]).toMatchObject({
        types: ['member.removed', 'member.left'],
        actorUserId: 'a',
        subjectUserId: 'b',
        limit: 7
      })
    })

    it('leaves types out when none are named, and refuses a type no trail holds', async () => {
      const { service, list } = build([])

      await service.list(WORKSPACE_REF, OWNER, { types: [] })
      const unknown = await refusal(() =>
        service.list(WORKSPACE_REF, OWNER, { types: ['member.left', 'access.denied'] })
      )

      expect(list.mock.calls[0][0]).not.toHaveProperty('types')
      expect(unknown).toMatchObject({ details: [{ field: 'types' }] })
    })

    // Scenario: every event variant. Expected: the subject is the member the event is about.
    it('names the actor and the subject of each kind of event, from the accounts as they are now', async () => {
      const { service } = build([
        INVITED,
        ROLE_CHANGED,
        TRANSFERRED,
        ACCEPTED,
        REMOVED,
        RENAMED,
        DENIED
      ])

      const page = await service.list(WORKSPACE_REF, OWNER)

      expect(page.items.map((row) => [row.type, row.actor?.userId, row.subject?.userId])).toEqual([
        ['member.invited', 'a', undefined],
        ['member.role_changed', 'a', 'b'],
        ['ownership.transferred', 'a', 'c'],
        ['invitation.accepted', undefined, 'd'],
        ['member.removed', 'a', 'gone'],
        ['workspace.renamed', 'a', undefined],
        ['access.denied', undefined, 'a']
      ])
      expect(page.items[1]).toMatchObject({
        actor: { userId: 'a', name: 'Name a' },
        subject: { userId: 'b', name: 'Name b' },
        fromRole: 'viewer',
        toRole: 'editor',
        role: null
      })
      expect(page.items[0]).toMatchObject({ role: 'viewer', fromRole: null, toRole: null })
      expect(page.items[4]?.subject).toEqual({ userId: 'gone', name: '' })
    })

    it('reads each account once, inside the workspace tenant', async () => {
      const { service, findById } = build([INVITED, ROLE_CHANGED, TRANSFERRED])

      await service.list(WORKSPACE_REF, OWNER)

      expect(
        findById.mock.calls.map(([call]) => call).sort((x, y) => x.id.localeCompare(y.id))
      ).toEqual([
        { id: 'a', tenantId: 't1' },
        { id: 'b', tenantId: 't1' },
        { id: 'c', tenantId: 't1' }
      ])
    })

    // Scenario: a reader who can view the audit but not manage members.
    it('shows an invited address only to a reader who manages members', async () => {
      const { service } = build([INVITED, ACCEPTED])

      const manager = await service.list(WORKSPACE_REF, OWNER)
      const other = await service.list(WORKSPACE_REF, VIEWER)

      expect(manager.items.map((row) => row.email)).toEqual([
        'new@example.com',
        'joined@example.com'
      ])
      expect(other.items.map((row) => row.email)).toEqual([null, null])
      expect(JSON.stringify(other)).not.toContain('@example.com')
    })

    it('answers a cursor for the next page only while the repository has one', async () => {
      const more = build([RENAMED])
      const last = build([RENAMED], { nextCursor: null })
      const empty = build([], { nextCursor: 'stale' })

      const first = await more.service.list(WORKSPACE_REF, OWNER)
      const end = await last.service.list(WORKSPACE_REF, OWNER)
      const none = await empty.service.list(WORKSPACE_REF, OWNER)

      expect(first.nextCursor).toEqual(expect.any(String))
      expect(end.nextCursor).toBeNull()
      expect(none.nextCursor).toBeNull()
    })

    // Scenario: the cursor of one workspace offered to another. Expected: it restarts, never resumes.
    it('resumes after the last row for the same workspace and restarts for another', async () => {
      const { service, list } = build([RENAMED])
      const { nextCursor } = await service.list(WORKSPACE_REF, OWNER)

      await service.list(WORKSPACE_REF, OWNER, { cursor: String(nextCursor) })
      await service.list({ ...WORKSPACE_REF, workspaceId: 'w2' }, OWNER, {
        cursor: String(nextCursor)
      })
      await service.list(WORKSPACE_REF, OWNER, { cursor: 'forged' })

      expect(list.mock.calls[1][0].after).toEqual({ at: RENAMED.at, id: 'e6' })
      expect(list.mock.calls[2][0]).not.toHaveProperty('after')
      expect(list.mock.calls[3][0]).not.toHaveProperty('after')
    })
  })

  // Scenario: the cursor of each read, offered to the other two. Expected: it resumes only the read
  // that issued it. Why: the operation name is what keeps one read's position out of another's, so
  // each issued cursor is decoded under the exact key its read owns.
  describe('cursor domain separation', () => {
    const keys = {
      workspace: workspaceQueryKey('listAudit', 't1', 'w1'),
      tenant: workspaceQueryKey('listTenantAudit', 't1'),
      platform: workspaceQueryKey('listAllAudit')
    }

    async function issued(): Promise<Record<keyof typeof keys, string>> {
      const { service } = build([RENAMED])
      const workspace = await service.list(WORKSPACE_REF, OWNER)
      const tenant = await service.listForTenant({ tenantId: 't1' })
      const platform = await service.listAcrossTenants()
      return {
        workspace: String(workspace.nextCursor),
        tenant: String(tenant.nextCursor),
        platform: String(platform.nextCursor)
      }
    }

    it('issues each cursor under the key its own read owns, and no other', async () => {
      const cursors = await issued()

      for (const own of Object.keys(keys) as Array<keyof typeof keys>) {
        for (const read of Object.keys(keys) as Array<keyof typeof keys>) {
          const decoded = decodeWorkspaceCursor(cursors[own], keys[read])
          if (own === read) expect(decoded).toEqual(expect.any(String))
          else expect(decoded).toBeUndefined()
        }
      }
    })

    it('restarts a read offered the cursor of either other read', async () => {
      const cursors = await issued()
      const rig = build([RENAMED])

      await rig.service.list(WORKSPACE_REF, OWNER, { cursor: cursors.tenant })
      await rig.service.list(WORKSPACE_REF, OWNER, { cursor: cursors.platform })
      await rig.service.listForTenant({ tenantId: 't1', cursor: cursors.workspace })
      await rig.service.listForTenant({ tenantId: 't1', cursor: cursors.platform })
      await rig.service.listAcrossTenants({ cursor: cursors.workspace })
      await rig.service.listAcrossTenants({ cursor: cursors.tenant })

      const asked = [
        ...rig.list.mock.calls,
        ...(rig.listForTenant?.mock.calls ?? []),
        ...(rig.listAcrossTenants?.mock.calls ?? [])
      ]
      expect(asked).toHaveLength(6)
      for (const [call] of asked) expect(call).not.toHaveProperty('after')
    })
  })

  describe('listForTenant', () => {
    it('lists a tenant with its workspaces, and shows every address', async () => {
      const { service, listForTenant } = build([INVITED])

      const page = await service.listForTenant({ tenantId: 't1', limit: 5, actorUserId: 'a' })

      expect(listForTenant?.mock.calls[0][0]).toMatchObject({
        tenantId: 't1',
        limit: 5,
        actorUserId: 'a'
      })
      expect(page.items[0]).toMatchObject({
        workspaceId: 'w1',
        workspaceName: 'Acme',
        email: 'new@example.com',
        actor: { userId: 'a', name: 'Name a' }
      })
    })

    it('binds its cursor to the tenant', async () => {
      const { service, listForTenant } = build([RENAMED])
      const { nextCursor } = await service.listForTenant({ tenantId: 't1' })

      await service.listForTenant({ tenantId: 't1', cursor: String(nextCursor) })
      await service.listForTenant({ tenantId: 't2', cursor: String(nextCursor) })

      expect(listForTenant?.mock.calls[1][0].after).toEqual({ at: RENAMED.at, id: 'e6' })
      expect(listForTenant?.mock.calls[2][0]).not.toHaveProperty('after')
    })

    it('answers feature_not_configured when the repository has no such read', async () => {
      const { service } = build([], { tenantPort: false })

      const refused = await refusal(() => service.listForTenant({ tenantId: 't1' }))

      expect(refused.code).toBe(AUTH_ERROR_CODES.FEATURE_NOT_CONFIGURED)
    })
  })

  describe('listAcrossTenants', () => {
    it('reads each tenant’s names inside that tenant', async () => {
      const other: StoredWorkspaceAuditEvent = {
        ...RENAMED,
        id: 'e9',
        tenantId: 't2',
        workspaceId: 'w9'
      }
      const { service, listAcrossTenants, findById } = build([RENAMED, other])

      const page = await service.listAcrossTenants({ types: ['workspace.renamed'] })

      expect(listAcrossTenants?.mock.calls[0][0]).toMatchObject({
        types: ['workspace.renamed'],
        limit: 50
      })
      expect(page.items.map((row) => [row.tenantId, row.workspaceId, row.workspaceName])).toEqual([
        ['t1', 'w1', 'Acme'],
        ['t2', 'w9', 'Acme']
      ])
      expect(
        findById.mock.calls
          .map(([call]) => call)
          .sort((x, y) => x.tenantId.localeCompare(y.tenantId))
      ).toEqual([
        { id: 'a', tenantId: 't1' },
        { id: 'a', tenantId: 't2' }
      ])
    })

    // Scenario: two tenants whose events name different accounts. Expected: each tenant is asked only
    // for the accounts its own events name.
    it('asks each tenant only for the accounts its own events name', async () => {
      const other: StoredWorkspaceAuditEvent = {
        ...RENAMED,
        id: 'e9',
        tenantId: 't2',
        actorUserId: 'z'
      }
      const { service, findById } = build([RENAMED, other])

      await service.listAcrossTenants()

      expect(
        findById.mock.calls
          .map(([call]) => call)
          .sort((x, y) => x.tenantId.localeCompare(y.tenantId))
      ).toEqual([
        { id: 'a', tenantId: 't1' },
        { id: 'z', tenantId: 't2' }
      ])
    })

    // Scenario: an invitation in the cross-tenant read. Expected: the address is shown, as the
    // tenant read shows it. Why: the read has no route; the host authorizes its own caller.
    it('shows every address', async () => {
      const { service } = build([INVITED])

      const page = await service.listAcrossTenants()

      expect(page.items[0]).toMatchObject({ email: 'new@example.com' })
    })

    it('keeps the name of an id that two tenants share apart', async () => {
      const other: StoredWorkspaceAuditEvent = { ...RENAMED, id: 'e9', tenantId: 't2' }
      const { service, findById } = build([RENAMED, other])
      findById.mockImplementation(({ id, tenantId }: { id: string; tenantId: string }) =>
        Promise.resolve({ ...account(id, tenantId), name: `${tenantId}-${id}` })
      )

      const page = await service.listAcrossTenants()

      expect(page.items.map((row) => row.actor?.name)).toEqual(['t1-a', 't2-a'])
    })

    it('leaves the name empty for an account that cannot be read', async () => {
      const { service } = build([{ ...RENAMED, actorUserId: 'gone' }])

      const page = await service.listAcrossTenants()

      expect(page.items[0]?.actor).toEqual({ userId: 'gone', name: '' })
    })

    it('binds its cursor to the cross-tenant read and refuses without the read', async () => {
      const { service, listAcrossTenants } = build([RENAMED])
      const { nextCursor } = await service.listAcrossTenants()
      await service.listAcrossTenants({ cursor: String(nextCursor) })
      const closed = build([], { tenantPort: false })

      const refused = await refusal(() => closed.service.listAcrossTenants())

      expect(listAcrossTenants?.mock.calls[1][0].after).toEqual({ at: RENAMED.at, id: 'e6' })
      expect(refused.code).toBe(AUTH_ERROR_CODES.FEATURE_NOT_CONFIGURED)
    })
  })
})
