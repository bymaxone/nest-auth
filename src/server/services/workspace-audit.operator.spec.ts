/**
 * @fileoverview An operator's status change shows a workspace member who did it and when, never why
 * or by which operator account.
 *
 * @layer Test
 */

import type { StoredWorkspaceAuditEvent } from '../interfaces/workspace-audit-repository.interface'
import { NOW, WORKSPACE_REF, workspaceOptions } from './__tests__/workspace-service-harness'
import { WorkspaceAuditService } from './workspace-audit.service'

const EVENTS: StoredWorkspaceAuditEvent[] = [
  {
    ...WORKSPACE_REF,
    at: '2026-01-09T10:00:00.000Z',
    id: 'e1',
    type: 'workspace.suspended',
    actorUserId: null,
    actorPlane: 'platform',
    actorId: 'operator-77',
    reason: 'chargeback dispute'
  },
  {
    ...WORKSPACE_REF,
    at: '2026-01-09T11:00:00.000Z',
    id: 'e2',
    type: 'workspace.reactivated',
    actorUserId: null,
    actorPlane: 'platform',
    actorId: 'operator-77'
  }
]

describe('WorkspaceAuditService rows for an operator change', () => {
  beforeEach(() => {
    jest.useFakeTimers({ now: NOW })
  })
  afterEach(() => {
    jest.useRealTimers()
  })

  it('exposes neither the reason, the operator plane nor the operator id to a member', async () => {
    const repository = { list: jest.fn().mockResolvedValue({ items: EVENTS, nextCursor: null }) }
    const service = new WorkspaceAuditService(
      repository as never,
      { findById: jest.fn().mockResolvedValue(null) } as never,
      workspaceOptions()
    )

    const page = await service.list(WORKSPACE_REF, { userId: 'owner-1', role: 'owner' })

    expect(page.items.map((row) => row.type)).toEqual([
      'workspace.suspended',
      'workspace.reactivated'
    ])
    for (const row of page.items) {
      expect(Object.keys(row).sort()).toEqual(
        ['actor', 'at', 'email', 'fromRole', 'id', 'role', 'subject', 'toRole', 'type'].sort()
      )
    }
    const wire = JSON.stringify(page)
    expect(wire).not.toContain('chargeback dispute')
    expect(wire).not.toContain('operator-77')
    expect(wire).not.toContain('platform')
  })
})
