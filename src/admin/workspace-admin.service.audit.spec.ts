/**
 * @fileoverview The audit trail of the three workspace status changes, read through the real `AdminAuditRunner`:
 * which events a call records, what each carries, and that the runner's guarantees hold for these verbs.
 *
 * @layer Test
 */

import { AUTH_ERROR_CODES } from '@bymax-one/nest-auth'

import { AdminAuditRunner } from './admin-audit-runner'
import { PLATFORM, WORKSPACE, codeOf, setup } from './__tests__/workspace-admin.fixtures'

const REF = { tenantId: 't1', workspaceId: 'w1' }
const FUTURE = new Date(Date.now() + 86_400_000)
const row = (over: object) => ({ ...WORKSPACE, ...over })
const TARGET = { type: 'workspace', id: 'w1', tenantId: 't1' }

/** A service over the real runner and a hook that records every event; `onAdminAction` may be replaced. */
function audited(hook?: jest.Mock | null, repo: Record<string, unknown> = {}) {
  const events: Array<Record<string, unknown>> = []
  const onAdminAction =
    hook === undefined ? jest.fn((event: Record<string, unknown>) => void events.push(event)) : hook
  const hooks = onAdminAction === null ? {} : { onAdminAction }
  const env = setup({ audit: new AdminAuditRunner(hooks as never), repo })
  const trail = () => events.map(({ at, actor, ...rest }) => ({ at: typeof at, actor, ...rest }))
  return { ...env, events, trail }
}

const outcomes = (trail: Array<Record<string, unknown>>) =>
  trail.map(({ outcome, details }) => ({ outcome, details }))

describe('WorkspaceAdminService audit trail', () => {
  // Scenario: each verb on a workspace in the status it starts from. Expected: `requested` carries `to`, the
  // closing event adds the status read before the write as `from`; the action, the actor and the target never vary.
  it.each([
    ['suspend', 'auth.workspace.suspended', row({}), 'active', 'suspended'],
    [
      'reactivate',
      'auth.workspace.reactivated',
      row({ status: 'suspended' }),
      'suspended',
      'active'
    ],
    [
      'restore',
      'auth.workspace.restored',
      row({ status: 'pending_deletion', deletionScheduledAt: FUTURE }),
      'pending_deletion',
      'active'
    ]
  ] as const)('records %s as requested then succeeded', async (verb, action, before, from, to) => {
    const env = audited()
    env.repo['findById']?.mockResolvedValue(before)

    await env.service[`${verb}Workspace`](REF, PLATFORM)

    expect(env.trail()).toEqual([
      {
        at: 'string',
        actor: expect.objectContaining({ id: 'p1' }),
        action,
        target: TARGET,
        outcome: 'requested',
        details: { to }
      },
      {
        at: 'string',
        actor: expect.objectContaining({ id: 'p1' }),
        action,
        target: TARGET,
        outcome: 'succeeded',
        details: { to, from }
      }
    ])
  })

  // Scenario: a repeat. Expected: `from` equals `to`.
  it.each([
    ['suspend', 'suspended'],
    ['reactivate', 'active']
  ] as const)('shows a repeat of %s with from equal to to', async (verb, status) => {
    const env = audited()
    env.repo['findById']?.mockResolvedValue(row({ status }))

    await env.service[`${verb}Workspace`](REF, PLATFORM)

    expect(outcomes(env.trail())).toEqual([
      { outcome: 'requested', details: { to: status } },
      { outcome: 'succeeded', details: { to: status, from: status } }
    ])
  })

  // Scenario: the status refuses the verb. Expected: `failed`, with the status that refused it as `from`.
  it.each([
    ['suspend', 'pending_deletion', 'suspended'],
    ['reactivate', 'pending_deletion', 'active'],
    ['restore', 'suspended', 'active']
  ] as const)(
    'shows the conflict of %s with the status that refused it',
    async (verb, status, to) => {
      const env = audited()
      env.repo['findById']?.mockResolvedValue(row({ status }))

      await expect(codeOf(env.service[`${verb}Workspace`](REF, PLATFORM))).resolves.toBe(
        AUTH_ERROR_CODES.WORKSPACE_STATUS_CONFLICT
      )

      expect(outcomes(env.trail())).toEqual([
        { outcome: 'requested', details: { to } },
        { outcome: 'failed', details: { to, from: status } }
      ])
    }
  )

  // Scenario: an unknown workspace. Expected: the attempt is recorded, and the failure has no `from`.
  it.each(['suspend', 'reactivate', 'restore'] as const)(
    'records an attempt of %s on an unknown workspace with no from',
    async (verb) => {
      const env = audited()
      env.repo['findById']?.mockResolvedValue(null)

      await expect(codeOf(env.service[`${verb}Workspace`](REF, PLATFORM))).resolves.toBe(
        AUTH_ERROR_CODES.WORKSPACE_NOT_FOUND
      )

      const to = verb === 'suspend' ? 'suspended' : 'active'
      expect(outcomes(env.trail())).toEqual([
        { outcome: 'requested', details: { to } },
        { outcome: 'failed', details: { to } }
      ])
    }
  )

  // Scenario: the write loses a race to another operator who made the same change. Expected: a repeat, so the
  // closing event is `succeeded` and `from` is the status just re-read, which equals `to`.
  it.each([
    ['suspend', 'suspended', row({}), row({ status: 'suspended' })],
    ['reactivate', 'active', row({ status: 'suspended' }), row({})]
  ] as const)(
    'reports the status just re-read when %s lost a race to the same change',
    async (verb, to, first, again) => {
      const env = audited()
      env.repo['findById']?.mockResolvedValueOnce(first).mockResolvedValue(again)
      env.lifecycle.changeStatusForOperator.mockResolvedValue('status_conflict')

      await env.service[`${verb}Workspace`](REF, PLATFORM)

      expect(outcomes(env.trail())).toEqual([
        { outcome: 'requested', details: { to } },
        { outcome: 'succeeded', details: { to, from: to } }
      ])
    }
  )

  // Scenario: the write loses a race and the workspace now holds another status. Expected: `failed`, with the
  // status that refused it as `from`, not the one read before the write.
  it('reports the refusing status when the write lost a race to another status', async () => {
    const env = audited()
    env.repo['findById']
      ?.mockResolvedValueOnce(row({}))
      .mockResolvedValueOnce(row({ status: 'pending_deletion' }))
    env.lifecycle.changeStatusForOperator.mockResolvedValue('status_conflict')

    await expect(codeOf(env.service.suspendWorkspace(REF, PLATFORM))).resolves.toBe(
      AUTH_ERROR_CODES.WORKSPACE_STATUS_CONFLICT
    )

    expect(outcomes(env.trail())[1]).toEqual({
      outcome: 'failed',
      details: { to: 'suspended', from: 'pending_deletion' }
    })
  })

  // Scenario: a restore loses a race and the workspace was finalized. Expected: `failed` with `from: 'deleted'`.
  it('reports the refusing status when a restore lost a race', async () => {
    const env = audited()
    env.repo['findById']
      ?.mockResolvedValueOnce(row({ status: 'pending_deletion', deletionScheduledAt: FUTURE }))
      .mockResolvedValueOnce(row({ status: 'deleted' }))
    env.lifecycle.changeStatusForOperator.mockResolvedValue('status_conflict')

    await expect(codeOf(env.service.restoreWorkspace(REF, PLATFORM))).resolves.toBe(
      AUTH_ERROR_CODES.WORKSPACE_STATUS_CONFLICT
    )

    expect(outcomes(env.trail())[1]).toEqual({
      outcome: 'failed',
      details: { to: 'active', from: 'deleted' }
    })
  })

  // Scenario: a lost race after which the workspace is gone. Expected: `from` stays the last status read.
  it('keeps the last status read when the workspace is gone after a lost race', async () => {
    const env = audited()
    env.repo['findById']?.mockResolvedValueOnce(row({})).mockResolvedValueOnce(null)
    env.lifecycle.changeStatusForOperator.mockResolvedValue('status_conflict')

    await expect(codeOf(env.service.suspendWorkspace(REF, PLATFORM))).resolves.toBe(
      AUTH_ERROR_CODES.WORKSPACE_NOT_FOUND
    )

    expect(outcomes(env.trail())[1]).toEqual({
      outcome: 'failed',
      details: { to: 'suspended', from: 'active' }
    })
  })

  // Scenario: a reason. Expected: it is in no event.
  it('keeps the reason out of every event', async () => {
    const env = audited()

    await env.service.suspendWorkspace(REF, PLATFORM, { reason: 'secret reason' })

    expect(JSON.stringify(env.events)).not.toContain('secret reason')
  })

  describe('what the runner guarantees', () => {
    // Scenario: the hook fails on `requested`. Expected: 503 `auth.audit_failed`, and nothing was read or written.
    it('refuses and writes nothing when the hook fails on requested', async () => {
      const hook = jest.fn().mockRejectedValue(new Error('sink down'))
      const env = audited(hook)

      await expect(codeOf(env.service.suspendWorkspace(REF, PLATFORM))).resolves.toBe(
        AUTH_ERROR_CODES.AUDIT_FAILED
      )

      expect(hook).toHaveBeenCalledTimes(1)
      expect(env.repo['findById']).not.toHaveBeenCalled()
      expect(env.lifecycle.changeStatusForOperator).not.toHaveBeenCalled()
    })

    // Scenario: the host wired no `onAdminAction`. Expected: 503 `auth.audit_unavailable`, nothing written.
    it('refuses and writes nothing when there is no hook', async () => {
      const env = audited(null)

      await expect(codeOf(env.service.reactivateWorkspace(REF, PLATFORM))).resolves.toBe(
        AUTH_ERROR_CODES.AUDIT_UNAVAILABLE
      )
      expect(env.lifecycle.changeStatusForOperator).not.toHaveBeenCalled()
    })

    // Scenario: the action throws. Expected: `failed` is recorded and the original error is the one rethrown.
    it('records failed and rethrows the original error', async () => {
      const env = audited()
      const boom = new Error('store down')
      env.lifecycle.changeStatusForOperator.mockRejectedValue(boom)

      await expect(env.service.suspendWorkspace(REF, PLATFORM)).rejects.toBe(boom)

      expect(outcomes(env.trail())[1]).toEqual({
        outcome: 'failed',
        details: { to: 'suspended', from: 'active' }
      })
    })

    // Scenario: the hook fails on the closing event. Expected: the call still succeeds.
    it('does not fail the call when the closing event cannot be recorded', async () => {
      const hook = jest
        .fn()
        .mockResolvedValueOnce(undefined)
        .mockRejectedValue(new Error('sink down'))
      const env = audited(hook)

      await expect(env.service.suspendWorkspace(REF, PLATFORM)).resolves.toMatchObject({ id: 'w1' })
      expect(env.lifecycle.changeStatusForOperator).toHaveBeenCalledTimes(1)
    })
  })
})
