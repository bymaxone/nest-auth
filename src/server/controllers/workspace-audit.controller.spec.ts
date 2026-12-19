/**
 * @fileoverview Tests for `WorkspaceAuditController`: what the handler asks of the service and what
 * it leaves out. The route is driven over HTTP in `test/e2e/workspace-audit.e2e-spec.ts`.
 *
 * @layer Test
 */

import { PATH_METADATA } from '@nestjs/common/constants'

import type { CurrentWorkspaceContext } from '../decorators/current-workspace.decorator'
import { WORKSPACE_PERMISSION_KEY } from '../decorators/workspace-permission.decorator'
import type { WorkspaceAuditQueryDto } from '../dto/workspace-audit-query.dto'
import type { WorkspaceAuditService } from '../services/workspace-audit.service'
import { WorkspaceAuditController } from './workspace-audit.controller'

const ACCESS: CurrentWorkspaceContext = {
  tenantId: 't1',
  workspaceId: 'w1',
  userId: 'u1',
  role: 'owner'
}

function build(): { controller: WorkspaceAuditController; list: jest.Mock } {
  const list = jest.fn().mockResolvedValue({ items: [], nextCursor: null })
  return {
    controller: new WorkspaceAuditController({
      list
    } as Partial<WorkspaceAuditService> as WorkspaceAuditService),
    list
  }
}

describe('WorkspaceAuditController', () => {
  it('mounts one route, behind the viewAudit permission', () => {
    const handler = WorkspaceAuditController.prototype.list

    expect(Reflect.getMetadata(PATH_METADATA, handler)).toBe(':workspaceId/audit')
    expect(Reflect.getMetadata(WORKSPACE_PERMISSION_KEY, handler)).toBe('viewAudit')
  })

  // Scenario: an empty query. Expected: the service receives the workspace and the reader from the
  // guard, and no filter at all.
  it('passes the guarded workspace, the reader and an empty query', async () => {
    const { controller, list } = build()

    const page = await controller.list(ACCESS, {})

    expect(list).toHaveBeenCalledWith(
      { tenantId: 't1', workspaceId: 'w1' },
      { userId: 'u1', role: 'owner' },
      {}
    )
    expect(page).toEqual({ items: [], nextCursor: null })
  })

  // Scenario: a query naming no filter. Expected: the service receives an object with no key at all,
  // not keys holding `undefined`. Why: a service that tests for a key's presence would read an
  // absent filter as one the caller set.
  it('leaves out every key the caller did not send', async () => {
    const { controller, list } = build()

    await controller.list(ACCESS, {})
    await controller.list(ACCESS, { cursor: 'c' })

    expect(list.mock.calls[0][2]).toStrictEqual({})
    expect(list.mock.calls[1][2]).toStrictEqual({ cursor: 'c' })
  })

  // Scenario: every field. Expected: types split on commas and the limit read as a number.
  it('passes every filter, splitting the types and reading the limit as a number', async () => {
    const { controller, list } = build()

    await controller.list(ACCESS, {
      from: '2026-12-01T00:00:00Z',
      to: '2026-12-02T00:00:00Z',
      types: 'member.left,member.removed',
      actorUserId: 'a',
      subjectUserId: 'b',
      cursor: 'c',
      limit: '25'
    } satisfies WorkspaceAuditQueryDto)

    expect(list.mock.calls[0][2]).toEqual({
      from: '2026-12-01T00:00:00Z',
      to: '2026-12-02T00:00:00Z',
      types: ['member.left', 'member.removed'],
      actorUserId: 'a',
      subjectUserId: 'b',
      cursor: 'c',
      limit: 25
    })
  })
})
