/**
 * @fileoverview Tests for `WorkspaceController`: what each handler asks of the services, and what
 * it leaves out. The routes themselves are driven over HTTP in
 * `test/e2e/workspace-http-read.e2e-spec.ts`.
 *
 * @layer Test
 */

import type { Request } from 'express'

import type { CurrentWorkspaceContext } from '../decorators/current-workspace.decorator'
import type { DashboardJwtPayload } from '../interfaces/jwt-payload.interface'
import type { MembershipService } from '../services/membership.service'
import type { WorkspaceActionsService } from '../services/workspace-actions.service'
import type { WorkspaceMemberIdentityService } from '../services/workspace-member-identity.service'
import type { WorkspaceService } from '../services/workspace.service'
import { WorkspaceController } from './workspace.controller'

const USER = { sub: 'u1', tenantId: 't1' } as DashboardJwtPayload
const ACCESS: CurrentWorkspaceContext = {
  tenantId: 't1',
  workspaceId: 'w1',
  userId: 'u1',
  role: 'editor'
}
const REF = { tenantId: 't1', workspaceId: 'w1' }
const REQUEST = {
  headers: { 'user-agent': 'jest' },
  socket: { remoteAddress: '203.0.113.9' },
  ip: '203.0.113.9'
} as Partial<Request> as Request
const MEMBER_ROW = {
  tenantId: 't1',
  workspaceId: 'w1',
  userId: 'u1',
  role: 'editor',
  status: 'active' as const,
  invitedByUserId: null,
  createdAt: new Date(0),
  updatedAt: new Date(0)
}
const WORKSPACE = {
  id: 'w1',
  tenantId: 't1',
  name: 'Acme',
  status: 'active' as const,
  createdAt: new Date(0),
  deletionScheduledAt: null
}

/** A stub with one `jest.fn()` for each name. */
function stub<K extends string>(...names: K[]): Record<K, jest.Mock> {
  return Object.fromEntries(names.map((name) => [name, jest.fn()])) as Record<K, jest.Mock>
}

function build() {
  const workspaces = stub(
    'getAccess',
    'switchTo',
    'create',
    'rename',
    'scheduleDeletion',
    'restore'
  )
  const memberships = stub(
    'listMine',
    'listMembers',
    'remove',
    'leave',
    'countMembers',
    'countMembersOf'
  )
  memberships.countMembers.mockResolvedValue(null)
  const identities = stub('listMembers')
  const actions = stub('create', 'rename', 'scheduleDeletion', 'changeRole', 'transferOwnership')
  return {
    controller: new WorkspaceController(
      workspaces as Partial<WorkspaceService> as WorkspaceService,
      memberships as Partial<MembershipService> as MembershipService,
      actions as Partial<WorkspaceActionsService> as WorkspaceActionsService,
      identities as Partial<WorkspaceMemberIdentityService> as WorkspaceMemberIdentityService
    ),
    workspaces,
    memberships,
    identities,
    actions
  }
}

describe('WorkspaceController', () => {
  describe('list', () => {
    it('lists the caller own memberships, from the token, with the page parameters it was given', async () => {
      const { controller, memberships } = build()
      memberships.listMine.mockResolvedValue({
        items: [],
        nextCursor: null,
        lastActiveWorkspaceId: null
      })

      await controller.list(USER, { cursor: 'c1', limit: '25' })

      expect(memberships.listMine).toHaveBeenCalledWith('t1', 'u1', { cursor: 'c1', limit: 25 })
    })

    it('passes no page parameter the request did not carry', async () => {
      const { controller, memberships } = build()
      memberships.listMine.mockResolvedValue({
        items: [],
        nextCursor: null,
        lastActiveWorkspaceId: null
      })

      await controller.list(USER, {})

      expect(Object.keys(memberships.listMine.mock.calls[0]?.[2] as object)).toEqual([])
    })
  })

  describe('list with a member count', () => {
    it('counts each workspace of the page only when asked, one count per row', async () => {
      const { controller, memberships } = build()
      memberships.listMine.mockResolvedValue({
        items: [{ ...MEMBER_ROW, workspace: WORKSPACE }],
        nextCursor: null,
        lastActiveWorkspaceId: null
      })
      memberships.countMembersOf.mockResolvedValue([5])

      const result = await controller.list(USER, { include: 'memberCount' })

      expect(memberships.countMembersOf).toHaveBeenCalledWith([
        { tenantId: 't1', workspaceId: 'w1' }
      ])
      expect(result.items[0]?.workspace.memberCount).toBe(5)
    })

    it('does not count when the request did not ask', async () => {
      const { controller, memberships } = build()
      memberships.listMine.mockResolvedValue({
        items: [{ ...MEMBER_ROW, workspace: WORKSPACE }],
        nextCursor: null,
        lastActiveWorkspaceId: null
      })

      const result = await controller.list(USER, {})

      expect(memberships.countMembersOf).not.toHaveBeenCalled()
      expect(result.items[0]?.workspace).not.toHaveProperty('memberCount')
    })
  })

  describe('access', () => {
    it('asks for the workspace by its key alone, for the caller, and shapes the answer', async () => {
      const { controller, workspaces } = build()
      workspaces.getAccess.mockResolvedValue({ workspace: WORKSPACE, role: 'editor' })

      const result = await controller.access(ACCESS)

      expect(workspaces.getAccess).toHaveBeenCalledWith(REF, 'u1')
      expect(result).toEqual({
        workspace: {
          id: 'w1',
          name: 'Acme',
          status: 'active',
          createdAt: '1970-01-01T00:00:00.000Z',
          deletionScheduledAt: null,
          memberCount: null
        },
        role: 'editor'
      })
    })

    it('adds the member count the repository reports', async () => {
      const { controller, workspaces, memberships } = build()
      workspaces.getAccess.mockResolvedValue({ workspace: WORKSPACE, role: 'editor' })
      memberships.countMembers.mockResolvedValue(12)

      const result = await controller.access(ACCESS)

      expect(memberships.countMembers).toHaveBeenCalledWith(REF)
      expect(result.workspace.memberCount).toBe(12)
    })
  })

  describe('switchTo', () => {
    it('switches by the workspace key alone, with a dashboard hook context', async () => {
      const { controller, workspaces } = build()
      const request = {
        headers: { 'user-agent': 'jest' },
        socket: { remoteAddress: '203.0.113.9' },
        ip: '203.0.113.9'
      } as Partial<Request> as Request

      await controller.switchTo(ACCESS, USER, request)

      expect(workspaces.switchTo).toHaveBeenCalledWith(
        REF,
        'u1',
        expect.objectContaining({ plane: 'dashboard', userId: 'u1', tenantId: 't1' })
      )
    })
  })

  describe('members', () => {
    it('lists the members of the guarded workspace, by its key alone, with the page parameters', async () => {
      const { controller, identities } = build()
      identities.listMembers.mockResolvedValue({ items: [], nextCursor: null })

      await controller.members(ACCESS, { cursor: 'c2', limit: '5' })

      expect(identities.listMembers).toHaveBeenCalledWith(
        REF,
        { userId: 'u1', role: 'editor' },
        { cursor: 'c2', limit: 5 }
      )
    })

    it('passes no page parameter the request did not carry', async () => {
      const { controller, identities } = build()
      identities.listMembers.mockResolvedValue({ items: [], nextCursor: null })

      await controller.members(ACCESS, {})

      expect(Object.keys(identities.listMembers.mock.calls[0]?.[2] as object)).toEqual([])
    })
  })

  describe('create', () => {
    it('delegates the creation for the token, with the name and a dashboard context, and shapes the workspace', async () => {
      const { controller, actions } = build()
      actions.create.mockResolvedValue(WORKSPACE)

      const result = await controller.create(USER, { name: 'Acme' }, REQUEST)

      expect(actions.create).toHaveBeenCalledWith(
        USER,
        'Acme',
        expect.objectContaining({ plane: 'dashboard', userId: 'u1', tenantId: 't1' })
      )
      expect(result).toMatchObject({ id: 'w1', name: 'Acme', status: 'active' })
    })
  })

  describe('rename', () => {
    it('delegates by the workspace key and the judged actor, and shapes the workspace it returns', async () => {
      const { controller, actions } = build()
      actions.rename.mockResolvedValue({ ...WORKSPACE, name: 'New' })

      const result = await controller.rename(ACCESS, USER, { name: 'New' }, REQUEST)

      expect(actions.rename).toHaveBeenCalledWith(
        REF,
        { userId: 'u1', role: 'editor' },
        'New',
        expect.objectContaining({ plane: 'dashboard' })
      )
      expect(result).toMatchObject({ id: 'w1', name: 'New' })
    })
  })

  describe('scheduleDeletion', () => {
    it('delegates by the workspace key, the judged actor, the token and the submitted password', async () => {
      const { controller, actions } = build()

      await controller.scheduleDeletion(ACCESS, USER, { password: 'pw' }, REQUEST)

      expect(actions.scheduleDeletion).toHaveBeenCalledWith(
        REF,
        { userId: 'u1', role: 'editor' },
        USER,
        'pw',
        expect.objectContaining({ plane: 'dashboard' })
      )
    })
  })

  describe('restore', () => {
    it('restores by the workspace key and the judged actor', async () => {
      const { controller, workspaces } = build()

      await controller.restore(ACCESS, USER, REQUEST)

      expect(workspaces.restore).toHaveBeenCalledWith(
        REF,
        { userId: 'u1', role: 'editor' },
        expect.objectContaining({ plane: 'dashboard' })
      )
    })
  })

  describe('member routes', () => {
    const PARAMS = { workspaceId: 'w1', userId: 'u2' }
    const MEMBER = {
      userId: 'u2',
      role: 'editor',
      status: 'active' as const,
      invitedByUserId: null,
      createdAt: new Date(0)
    }

    it('delegates a role change and shapes the membership it returns', async () => {
      const { controller, actions } = build()
      actions.changeRole.mockResolvedValue(MEMBER)

      const result = await controller.changeRole(ACCESS, USER, PARAMS, { role: 'editor' }, REQUEST)

      expect(actions.changeRole).toHaveBeenCalledWith(
        REF,
        'u2',
        'editor',
        { userId: 'u1', role: 'editor' },
        expect.objectContaining({ plane: 'dashboard' })
      )
      expect(result).toEqual({
        userId: 'u2',
        role: 'editor',
        status: 'active',
        invitedByUserId: null,
        createdAt: '1970-01-01T00:00:00.000Z'
      })
    })

    it('removes the member named in the path by the workspace key and the judged actor', async () => {
      const { controller, memberships } = build()

      await controller.removeMember(ACCESS, USER, PARAMS, REQUEST)

      expect(memberships.remove).toHaveBeenCalledWith(
        REF,
        'u2',
        { userId: 'u1', role: 'editor' },
        expect.objectContaining({ plane: 'dashboard' })
      )
    })

    it('lets the caller leave, as themselves', async () => {
      const { controller, memberships } = build()

      await controller.leave(ACCESS, USER, REQUEST)

      expect(memberships.leave).toHaveBeenCalledWith(
        REF,
        'u1',
        expect.objectContaining({ plane: 'dashboard' })
      )
    })

    it('delegates a hand-over with the receiver, the role the giver keeps and the proof', async () => {
      const { controller, actions } = build()

      await controller.transferOwnership(
        ACCESS,
        USER,
        { userId: 'u2', demoteSelfTo: 'editor', password: 'pw' },
        REQUEST
      )
      await controller.transferOwnership(ACCESS, USER, { userId: 'u3' }, REQUEST)

      expect(actions.transferOwnership).toHaveBeenNthCalledWith(
        1,
        REF,
        { userId: 'u1', role: 'editor' },
        USER,
        { toUserId: 'u2', keeps: 'editor', password: 'pw' },
        expect.objectContaining({ plane: 'dashboard' })
      )
      expect(actions.transferOwnership).toHaveBeenNthCalledWith(
        2,
        REF,
        { userId: 'u1', role: 'editor' },
        USER,
        { toUserId: 'u3', keeps: null, password: undefined },
        expect.objectContaining({ plane: 'dashboard' })
      )
    })
  })
})
