/**
 * @fileoverview Tests for the audit trail of the workspace invitation service: the three events no
 * repository write persists reach the host's audit port after the hook, once each, and a port that
 * is absent, slow or failing changes nothing for the caller.
 *
 * @layer Test
 */

import { Logger } from '@nestjs/common'

import { COOLDOWN_MS, NOW, OWNER, build } from './__tests__/workspace-invitation-harness'
import { CONTEXT, WORKSPACE_REF, workspaceOptions } from './__tests__/workspace-service-harness'
import { WorkspaceAuditService } from './workspace-audit.service'
import { WorkspaceEventsService } from './workspace-events.service'
import { hooksRefOf } from '../__tests__/hooks-ref-of'

const PLATFORM = {
  tenantId: 't1',
  email: 'Owner@Example.com',
  workspaceName: 'Acme',
  inviterName: 'The Platform'
}

/** The audit service over a port, as the module wires it when the host provides one. */
function trailOver(append: jest.Mock): WorkspaceAuditService {
  return new WorkspaceAuditService({ append } as never, {} as never, workspaceOptions())
}

describe('WorkspaceInvitationService audit trail', () => {
  beforeEach(() => {
    jest.spyOn(Date, 'now').mockReturnValue(NOW)
    jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined)
  })
  afterEach(() => {
    jest.restoreAllMocks()
  })

  it('appends member.invited after the hook has been told, with the event the hook got', async () => {
    const record = jest.fn()
    const h = build({}, { record })

    await h.service.invite(WORKSPACE_REF, OWNER, 'a@example.com', 'viewer', CONTEXT)

    const event = h.events.emit.mock.calls[0][0]
    expect(event).toMatchObject({ type: 'member.invited', email: 'a@example.com' })
    expect(record).toHaveBeenCalledTimes(1)
    expect(record).toHaveBeenCalledWith(event)
    const [heard] = h.events.emit.mock.invocationCallOrder
    const [appended] = record.mock.invocationCallOrder
    expect(heard).toBeLessThan(appended ?? 0)
  })

  it('appends invitation.resent for a resend', async () => {
    const record = jest.fn()
    const h = build({}, { record })
    await h.service.invite(WORKSPACE_REF, OWNER, 'a@example.com', 'viewer', CONTEXT)
    jest.spyOn(Date, 'now').mockReturnValue(NOW + COOLDOWN_MS)

    await h.service.resend(WORKSPACE_REF, OWNER, 'a@example.com', CONTEXT)

    expect(record).toHaveBeenCalledTimes(2)
    expect(record).toHaveBeenLastCalledWith(
      expect.objectContaining({ type: 'invitation.resent', role: 'viewer', email: 'a@example.com' })
    )
  })

  it('appends invitation.revoked for a revoke, and nothing for a revoke that withdrew nothing', async () => {
    const record = jest.fn()
    const h = build({}, { record })
    await h.service.invite(WORKSPACE_REF, OWNER, 'a@example.com', 'viewer', CONTEXT)
    record.mockClear()

    await h.service.revoke(WORKSPACE_REF, OWNER, 'nobody@example.com', CONTEXT)
    expect(record).not.toHaveBeenCalled()

    await h.service.revoke(WORKSPACE_REF, OWNER, 'a@example.com', CONTEXT)
    expect(record).toHaveBeenCalledTimes(1)
    expect(record).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'invitation.revoked', actorUserId: 'owner-1' })
    )
  })

  it('appends the platform bootstrap invitation and its revoke', async () => {
    const record = jest.fn()
    const h = build({}, { record })

    const { workspaceId } = await h.service.inviteAsPlatform(PLATFORM, CONTEXT)
    await h.service.revokeAsPlatform({ tenantId: 't1', workspaceId }, 'owner@example.com', CONTEXT)

    expect(record.mock.calls.map(([event]) => event.type)).toEqual([
      'member.invited',
      'invitation.revoked'
    ])
  })

  it('invites without an audit port: the hook is told and the invitation is mailed', async () => {
    const h = build()

    await h.service.invite(WORKSPACE_REF, OWNER, 'a@example.com', 'viewer', CONTEXT)

    expect(h.events.emit).toHaveBeenCalledTimes(1)
    expect(h.email.sendWorkspaceInvitation).toHaveBeenCalledTimes(1)
  })

  it('answers while the port never settles, and while it throws or rejects', async () => {
    const hang = jest.fn().mockReturnValue(new Promise<void>(() => undefined))
    const reject = jest.fn().mockRejectedValue(new Error('down'))
    const sync = jest.fn().mockImplementation(() => {
      throw new Error('guarded')
    })

    for (const append of [hang, reject, sync]) {
      const h = build({}, trailOver(append))
      await expect(
        h.service.invite(WORKSPACE_REF, OWNER, 'a@example.com', 'viewer', CONTEXT)
      ).resolves.toBeUndefined()
      expect(append).toHaveBeenCalledTimes(1)
    }
  })

  // Scenario: the events service itself throws, which the real one never does (it detaches the hook).
  // Expected: the append runs after the emit, so the throw reaches the caller, the invitation stays
  // published, and the port is not called.
  it('an emitter that throws reaches the caller and nothing is appended', async () => {
    const record = jest.fn()
    const h = build({}, { record })
    h.events.emit.mockImplementation(() => {
      throw new Error('emitter')
    })

    await expect(
      h.service.invite(WORKSPACE_REF, OWNER, 'a@example.com', 'viewer', CONTEXT)
    ).rejects.toThrow('emitter')

    expect(h.email.sendWorkspaceInvitation).toHaveBeenCalledTimes(1)
    expect(await h.store.pending(WORKSPACE_REF)).toHaveLength(1)
    expect(record).not.toHaveBeenCalled()
  })

  // Scenario: the real events service with a host hook that throws, or rejects. Expected: the
  // answer of an invite, a resend and a revoke is unchanged, and each event is appended once, after
  // the hook was told.
  it.each([
    [
      'throws',
      () => {
        throw new Error('hook')
      }
    ],
    ['rejects', () => Promise.reject(new Error('hook'))]
  ])('appends once per event when the host hook %s', async (_how, behavior) => {
    const hook = jest.fn(behavior)
    const append = jest.fn().mockResolvedValue(undefined)
    const events = new WorkspaceEventsService(hooksRefOf({ onWorkspaceEvent: hook }))
    const h = build({}, trailOver(append), events)

    await expect(
      h.service.invite(WORKSPACE_REF, OWNER, 'a@example.com', 'viewer', CONTEXT)
    ).resolves.toBeUndefined()
    jest.spyOn(Date, 'now').mockReturnValue(NOW + COOLDOWN_MS)
    await expect(
      h.service.resend(WORKSPACE_REF, OWNER, 'a@example.com', CONTEXT)
    ).resolves.toBeUndefined()
    await expect(
      h.service.revoke(WORKSPACE_REF, OWNER, 'a@example.com', CONTEXT)
    ).resolves.toBeUndefined()
    await Promise.resolve()

    expect(append.mock.calls.map(([event]) => event.type)).toEqual([
      'member.invited',
      'invitation.resent',
      'invitation.revoked'
    ])
    expect(hook).toHaveBeenCalledTimes(3)
    hook.mock.invocationCallOrder.forEach((told, i) => {
      expect(told).toBeLessThan(append.mock.invocationCallOrder[i] ?? 0)
    })
  })
})
