/**
 * @fileoverview The edges of the status changes of the workspace administration: what the audit names,
 * the hook context the write receives, the exact end of the grace period and a repository that answers
 * `undefined`.
 *
 * @layer Test
 */

import { AUTH_ERROR_CODES } from '@bymax-one/nest-auth'

import { PLATFORM, WORKSPACE, codeOf, setup } from './__tests__/workspace-admin.fixtures'

const REF = { tenantId: 't1', workspaceId: 'w1' }

describe('WorkspaceAdminService status changes: edges', () => {
  // Scenario: an operator suspends a workspace. Expected: the audit names a workspace target with its tenant and
  // id, and the write receives a hook context with no request data.
  it('audits the workspace as the target and writes with an empty request context', async () => {
    const env = setup()

    await env.service.suspendWorkspace(REF, PLATFORM)

    const audited = env.audit.open.mock.calls[0]?.[0] as { target: unknown }
    expect(audited.target).toEqual({ type: 'workspace', id: 'w1', tenantId: 't1' })
    expect(env.lifecycle.changeStatusForOperator.mock.calls[0]?.[1]).toEqual({
      tenantId: 't1',
      plane: 'platform',
      ip: '',
      userAgent: '',
      sanitizedHeaders: {}
    })
  })

  // Scenario: the grace period ends at this very instant. Expected: the workspace is already past it, so the
  // restore answers 404 and writes nothing; one millisecond earlier it is restored.
  it('treats the instant the grace period ends as past it', async () => {
    jest.useFakeTimers({ now: new Date('2026-12-26T10:00:00.000Z') })
    try {
      const at = (offset: number) => ({
        ...WORKSPACE,
        status: 'pending_deletion',
        deletionScheduledAt: new Date(Date.now() + offset)
      })
      const env = setup()
      env.repo['findById']?.mockResolvedValue(at(0))

      await expect(codeOf(env.service.restoreWorkspace(REF, PLATFORM))).resolves.toBe(
        AUTH_ERROR_CODES.WORKSPACE_NOT_FOUND
      )
      expect(env.lifecycle.changeStatusForOperator).not.toHaveBeenCalled()

      env.repo['findById']?.mockResolvedValue(at(1))
      await env.service.restoreWorkspace(REF, PLATFORM)
      expect(env.lifecycle.changeStatusForOperator).toHaveBeenCalledTimes(1)
    } finally {
      jest.useRealTimers()
    }
  })

  // Scenario: a repository that answers `undefined` for a workspace it does not hold. Expected: 404, as for null.
  it('answers 404 when the repository answers undefined', async () => {
    const env = setup()
    env.repo['findById']?.mockResolvedValue(undefined)

    await expect(codeOf(env.service.suspendWorkspace(REF, PLATFORM))).resolves.toBe(
      AUTH_ERROR_CODES.WORKSPACE_NOT_FOUND
    )
  })

  describe('a repository that answers another workspace of the same tenant', () => {
    const OTHER_ROW = { ...WORKSPACE, id: 'w2' }

    // Scenario: the lookup of a status change returns a row whose id is not the one asked for. Expected: 404 and
    // no write, since the change would otherwise be judged on, and applied to, a different workspace.
    it('answers 404 and writes nothing for a status change', async () => {
      const env = setup()
      env.repo['findById']?.mockResolvedValue(OTHER_ROW)

      await expect(codeOf(env.service.suspendWorkspace(REF, PLATFORM))).resolves.toBe(
        AUTH_ERROR_CODES.WORKSPACE_NOT_FOUND
      )
      expect(env.lifecycle.changeStatusForOperator).not.toHaveBeenCalled()
    })

    // Scenario: the same wrong row on a read that only checks the workspace exists. Expected: 404 and the
    // members are not listed.
    it('answers 404 and reads nothing further for a members page', async () => {
      const env = setup()
      env.repo['findById']?.mockResolvedValue(OTHER_ROW)

      await expect(codeOf(env.service.listMembers(REF, PLATFORM))).resolves.toBe(
        AUTH_ERROR_CODES.WORKSPACE_NOT_FOUND
      )
      expect(env.members.listMembers).not.toHaveBeenCalled()
    })
  })
})
