/**
 * @fileoverview Tests for the status changes an operator decides, and for the answer a member's
 * schedule or restore gets when a suspension wins the race.
 *
 * @layer Test
 */

import { AUTH_ERROR_CODES } from '../errors/auth-error-codes'
import type { AuthException } from '../errors/auth-exception'
import type { IAuthHooks } from '../interfaces/auth-hooks.interface'
import type { IMembershipRepository } from '../interfaces/membership-repository.interface'
import type { IWorkspaceRepository } from '../interfaces/workspace-repository.interface'
import {
  CONTEXT,
  NOW,
  WORKSPACE_REF,
  workspaceOptions,
  workspaceRow
} from './__tests__/workspace-service-harness'
import type { WorkspaceAccessService } from './workspace-access.service'
import type { WorkspaceEventsService } from './workspace-events.service'
import { WorkspaceService } from './workspace.service'
import type { OperatorWorkspaceChange } from './workspace.service'
import { hooksRefOf } from '../__tests__/hooks-ref-of'

const ACTOR = { plane: 'platform', id: 'p1' } as const
const MEMBER = { userId: 'u1', role: 'owner' }

function build() {
  const workspaces = {
    createWithOwner: jest.fn(),
    findById: jest.fn(),
    rename: jest.fn().mockResolvedValue('ok'),
    updateStatus: jest.fn().mockResolvedValue('ok')
  }
  const access = {
    invalidateWorkspace: jest.fn().mockResolvedValue(undefined),
    resolveMembership: jest.fn()
  }
  const events = { emit: jest.fn() }
  const service = new WorkspaceService(
    workspaces as Partial<IWorkspaceRepository> as IWorkspaceRepository,
    { countOwned: jest.fn() } as Partial<IMembershipRepository> as IMembershipRepository,
    access as Partial<WorkspaceAccessService> as WorkspaceAccessService,
    events as Partial<WorkspaceEventsService> as WorkspaceEventsService,
    hooksRefOf({} as IAuthHooks),
    workspaceOptions({})
  )
  return { service, workspaces, access, events }
}

async function code(promise: Promise<unknown>): Promise<string> {
  try {
    await promise
  } catch (error) {
    return ((error as AuthException).getResponse() as { error: { code: string } }).error.code
  }
  return 'ok'
}

const stamp = { ...WORKSPACE_REF, actorUserId: null, actorPlane: 'platform', actorId: 'p1' }

describe('WorkspaceService.changeStatusForOperator', () => {
  beforeEach(() => {
    jest.useFakeTimers().setSystemTime(NOW)
  })
  afterEach(() => {
    jest.useRealTimers()
  })

  const instant = new Date(NOW.getTime() + 1000)
  const cases: [string, OperatorWorkspaceChange, object][] = [
    [
      'suspend',
      { ref: WORKSPACE_REF, actor: ACTOR, action: 'suspend', reason: 'abuse' },
      {
        status: 'suspended',
        expectedStatus: 'active',
        audit: { type: 'workspace.suspended', ...stamp, at: NOW.toISOString(), reason: 'abuse' }
      }
    ],
    [
      'suspend without a reason',
      { ref: WORKSPACE_REF, actor: ACTOR, action: 'suspend' },
      {
        status: 'suspended',
        expectedStatus: 'active',
        audit: { type: 'workspace.suspended', ...stamp, at: NOW.toISOString() }
      }
    ],
    [
      'reactivate',
      { ref: WORKSPACE_REF, actor: ACTOR, action: 'reactivate' },
      {
        status: 'active',
        expectedStatus: 'suspended',
        audit: { type: 'workspace.reactivated', ...stamp, at: NOW.toISOString() }
      }
    ],
    [
      'restore',
      {
        ref: WORKSPACE_REF,
        actor: { plane: 'dashboard', id: 'd1' },
        action: 'restore',
        expectedDeletionScheduledAt: instant
      },
      {
        status: 'active',
        expectedStatus: 'pending_deletion',
        expectedDeletionScheduledAt: instant,
        audit: {
          type: 'workspace.restored',
          ...stamp,
          actorPlane: 'dashboard',
          actorId: 'd1',
          at: NOW.toISOString()
        }
      }
    ]
  ]

  it.each(cases)(
    'writes %s with no member actor, bumps the cache and reports the event',
    async (_name, change, expected) => {
      const { service, workspaces, access, events } = build()

      await expect(service.changeStatusForOperator(change, CONTEXT)).resolves.toBe('applied')

      expect(workspaces.updateStatus).toHaveBeenCalledWith({
        ...WORKSPACE_REF,
        deletionScheduledAt: null,
        ...expected
      })
      expect(access.invalidateWorkspace).toHaveBeenCalledWith(WORKSPACE_REF)
      expect(events.emit).toHaveBeenCalledWith((expected as { audit: object }).audit, CONTEXT)
    }
  )

  it('answers a refused status without bumping or reporting', async () => {
    const { service, workspaces, access, events } = build()
    workspaces.updateStatus.mockResolvedValue('status_conflict')

    await expect(
      service.changeStatusForOperator(
        { ref: WORKSPACE_REF, actor: ACTOR, action: 'reactivate' },
        CONTEXT
      )
    ).resolves.toBe('status_conflict')
    expect(access.invalidateWorkspace).not.toHaveBeenCalled()
    expect(events.emit).not.toHaveBeenCalled()
  })

  it('answers workspace-not-found when the workspace is gone', async () => {
    const { service, workspaces, events } = build()
    workspaces.updateStatus.mockResolvedValue('not_found')

    await expect(
      code(
        service.changeStatusForOperator(
          { ref: WORKSPACE_REF, actor: ACTOR, action: 'suspend' },
          CONTEXT
        )
      )
    ).resolves.toBe(AUTH_ERROR_CODES.WORKSPACE_NOT_FOUND)
    expect(events.emit).not.toHaveBeenCalled()
  })

  it('fails when the bump fails, and still reports the change it wrote', async () => {
    const { service, access, events } = build()
    access.invalidateWorkspace.mockRejectedValue(new Error('redis down'))

    await expect(
      service.changeStatusForOperator(
        { ref: WORKSPACE_REF, actor: ACTOR, action: 'suspend' },
        CONTEXT
      )
    ).rejects.toThrow('redis down')
    expect(events.emit).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'workspace.suspended' }),
      CONTEXT
    )
  })
})

describe('a member losing a race to a suspension', () => {
  it('answers a schedule with the status conflict', async () => {
    const { service, workspaces, access } = build()
    workspaces.updateStatus.mockResolvedValue('status_conflict')
    workspaces.findById.mockResolvedValue(workspaceRow({ status: 'suspended' }))

    await expect(code(service.scheduleDeletion(WORKSPACE_REF, MEMBER, CONTEXT))).resolves.toBe(
      AUTH_ERROR_CODES.WORKSPACE_STATUS_CONFLICT
    )
    expect(access.invalidateWorkspace).not.toHaveBeenCalled()
  })

  it('answers a restore with the status conflict', async () => {
    const { service, workspaces } = build()
    workspaces.findById
      .mockResolvedValueOnce(
        workspaceRow({ status: 'pending_deletion', deletionScheduledAt: null })
      )
      .mockResolvedValueOnce(workspaceRow({ status: 'suspended' }))
    workspaces.updateStatus.mockResolvedValue('status_conflict')

    await expect(code(service.restore(WORKSPACE_REF, MEMBER, CONTEXT))).resolves.toBe(
      AUTH_ERROR_CODES.WORKSPACE_STATUS_CONFLICT
    )
  })
})

describe('finalizeDeletion after an operator change', () => {
  it.each([
    ['a suspended workspace', workspaceRow({ status: 'suspended' })],
    ['a workspace reactivated with no schedule', workspaceRow({ deletionScheduledAt: null })]
  ])('keeps %s: nothing is finalized', async (_name, found) => {
    const { service, workspaces } = build()
    workspaces.findById.mockResolvedValue(found)

    await expect(service.finalizeDeletion(WORKSPACE_REF)).resolves.toBe('not_pending')
    expect(workspaces.updateStatus).not.toHaveBeenCalled()
  })
})
