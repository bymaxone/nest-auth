/**
 * @fileoverview The status changes of the workspace administration: who may make them, what is audited, how a
 * repeat, a lost race and a wrong status answer.
 *
 * @layer Test
 */

import { AUTH_ERROR_CODES } from '@bymax-one/nest-auth'

import { DASH, PLATFORM, WORKSPACE, codeOf, setup } from './__tests__/workspace-admin.fixtures'

const REF = { tenantId: 't1', workspaceId: 'w1' }
const row = (over: object) => ({ ...WORKSPACE, ...over })
const FUTURE = new Date(Date.now() + 86_400_000)
const PAST = new Date(Date.now() - 1000)

describe('WorkspaceAdminService status changes', () => {
  describe('suspendWorkspace', () => {
    // Scenario: the input is a bare string, a number, a boolean or an array. Expected: auth.validation before
    // the audit event opens or the write runs.
    it.each(['abuse', 5, true, ['abuse']])(
      'refuses the input %p instead of suspending without a reason',
      async (input) => {
        const env = setup()
        await expect(
          codeOf(env.service.suspendWorkspace(REF, PLATFORM, input as never))
        ).resolves.toBe(AUTH_ERROR_CODES.VALIDATION)
        expect(env.audit.open).not.toHaveBeenCalled()
        expect(env.lifecycle.changeStatusForOperator).not.toHaveBeenCalled()
      }
    )

    // Scenario: the input is absent or null. Expected: the workspace is suspended with no reason.
    it.each([undefined, null])('suspends with no reason for input %p', async (input) => {
      const env = setup()
      await env.service.suspendWorkspace(REF, PLATFORM, input as never)
      expect(env.lifecycle.changeStatusForOperator).toHaveBeenCalledTimes(1)
    })

    it('audits first, writes as the platform operator and returns the workspace', async () => {
      const env = setup()
      const order: string[] = []
      env.audit.open.mockImplementation(async () => {
        order.push('audit')
        return { close: env.audit.close }
      })
      env.lifecycle.changeStatusForOperator.mockImplementation(async () => {
        order.push('write')
        return 'applied'
      })

      const summary = await env.service.suspendWorkspace(REF, PLATFORM, { reason: 'abuse' })

      expect(order).toEqual(['audit', 'write'])
      expect(summary.id).toBe('w1')
      expect(env.lifecycle.changeStatusForOperator).toHaveBeenCalledWith(
        {
          ref: REF,
          actor: { plane: 'platform', id: 'p1' },
          action: 'suspend',
          reason: 'abuse'
        },
        expect.objectContaining({ plane: 'platform', tenantId: 't1' })
      )
    })

    it('keeps the reason out of what the audit sees', async () => {
      const env = setup()

      await env.service.suspendWorkspace(REF, PLATFORM, { reason: 'secret reason' })

      const audited = env.audit.open.mock.calls[0]?.[0] as Record<string, unknown>
      expect(audited['action']).toBe('auth.workspace.suspended')
      expect(JSON.stringify(audited)).not.toContain('secret reason')
    })

    it('refuses a dashboard actor before the audit', async () => {
      const env = setup()

      await expect(codeOf(env.service.suspendWorkspace(REF, DASH))).resolves.toBe(
        AUTH_ERROR_CODES.FORBIDDEN
      )
      expect(env.audit.open).not.toHaveBeenCalled()
    })

    it.each([[''], ['x'.repeat(501)], [3], ['a\u0000b'], ['\ud800']])(
      'refuses the reason %p before the audit',
      async (reason) => {
        const env = setup()

        await expect(codeOf(env.service.suspendWorkspace(REF, PLATFORM, { reason }))).resolves.toBe(
          AUTH_ERROR_CODES.VALIDATION
        )
        expect(env.audit.open).not.toHaveBeenCalled()
      }
    )

    it('writes nothing when the audit cannot be recorded', async () => {
      const env = setup()
      env.audit.open.mockRejectedValue(new Error('no sink'))

      await expect(env.service.suspendWorkspace(REF, PLATFORM)).rejects.toThrow('no sink')
      expect(env.lifecycle.changeStatusForOperator).not.toHaveBeenCalled()
    })

    it("answers an unknown and another tenant's workspace alike", async () => {
      const env = setup()
      env.repo['findById']?.mockResolvedValueOnce(null)
      await expect(codeOf(env.service.suspendWorkspace(REF, PLATFORM))).resolves.toBe(
        AUTH_ERROR_CODES.WORKSPACE_NOT_FOUND
      )
      env.repo['findById']?.mockResolvedValueOnce(row({ tenantId: 't2' }))
      await expect(codeOf(env.service.suspendWorkspace(REF, PLATFORM))).resolves.toBe(
        AUTH_ERROR_CODES.WORKSPACE_NOT_FOUND
      )
    })

    it.each(['pending_deletion', 'deleted'])('answers 409 for a %s workspace', async (status) => {
      const env = setup()
      env.repo['findById']?.mockResolvedValue(row({ status }))

      await expect(codeOf(env.service.suspendWorkspace(REF, PLATFORM))).resolves.toBe(
        AUTH_ERROR_CODES.WORKSPACE_STATUS_CONFLICT
      )
      expect(env.lifecycle.changeStatusForOperator).not.toHaveBeenCalled()
    })

    it('repeats on a suspended workspace: no write, but the cache is bumped again', async () => {
      const env = setup()
      env.repo['findById']?.mockResolvedValue(row({ status: 'suspended' }))
      env.access.invalidateWorkspace.mockRejectedValueOnce(new Error('redis down'))

      await expect(env.service.suspendWorkspace(REF, PLATFORM)).rejects.toThrow('redis down')
      await expect(env.service.suspendWorkspace(REF, PLATFORM)).resolves.toMatchObject({
        id: 'w1'
      })

      expect(env.lifecycle.changeStatusForOperator).not.toHaveBeenCalled()
      expect(env.access.invalidateWorkspace).toHaveBeenCalledTimes(2)
    })

    it('treats a lost race to the same status as a repeat', async () => {
      const env = setup()
      env.repo['findById']
        ?.mockResolvedValueOnce(row({}))
        .mockResolvedValueOnce(row({ status: 'suspended' }))
      env.lifecycle.changeStatusForOperator.mockResolvedValue('status_conflict')

      await expect(env.service.suspendWorkspace(REF, PLATFORM)).resolves.toBeDefined()
      expect(env.access.invalidateWorkspace).toHaveBeenCalledWith(REF)
    })

    it.each([
      [
        'another status',
        row({ status: 'pending_deletion' }),
        AUTH_ERROR_CODES.WORKSPACE_STATUS_CONFLICT
      ],
      ['no workspace', null, AUTH_ERROR_CODES.WORKSPACE_NOT_FOUND]
    ])('answers a lost race that left %s', async (_name, again, expected) => {
      const env = setup()
      env.repo['findById']?.mockResolvedValueOnce(row({})).mockResolvedValueOnce(again)
      env.lifecycle.changeStatusForOperator.mockResolvedValue('status_conflict')

      await expect(codeOf(env.service.suspendWorkspace(REF, PLATFORM))).resolves.toBe(expected)
      expect(env.access.invalidateWorkspace).not.toHaveBeenCalled()
    })
  })

  describe('with no directory on the repository', () => {
    const NAMED = {
      id: 'w1',
      tenantId: 't1',
      name: 'Acme',
      createdAt: '2026-01-01T00:00:00.000Z'
    }
    const later = (over: object) => ({ ...WORKSPACE, ...over })

    // Scenario: the host implements no `list`. Expected: each action writes, then answers with the workspace's own
    // fields read back through `findById`, and none of the four directory members is present, not even as null.
    it.each([
      [
        'suspendWorkspace',
        (service: ReturnType<typeof setup>['service']) => service.suspendWorkspace(REF, PLATFORM),
        row({}),
        later({ status: 'suspended' }),
        { ...NAMED, status: 'suspended', deletionScheduledAt: null }
      ],
      [
        'reactivateWorkspace',
        (service: ReturnType<typeof setup>['service']) =>
          service.reactivateWorkspace(REF, PLATFORM),
        row({ status: 'suspended' }),
        later({}),
        { ...NAMED, status: 'active', deletionScheduledAt: null }
      ],
      [
        'restoreWorkspace',
        (service: ReturnType<typeof setup>['service']) => service.restoreWorkspace(REF, PLATFORM),
        row({ status: 'pending_deletion', deletionScheduledAt: FUTURE }),
        later({}),
        { ...NAMED, status: 'active', deletionScheduledAt: null }
      ]
    ])('%s answers the workspace fields alone', async (_name, call, before, after, expected) => {
      const env = setup({ repo: { list: undefined } })
      env.repo['findById']?.mockResolvedValueOnce(before).mockResolvedValue(after)

      const answer = await call(env.service)

      expect(answer).toStrictEqual(expected)
      expect(env.lifecycle.changeStatusForOperator).toHaveBeenCalledTimes(1)
      expect(env.users.findById).not.toHaveBeenCalled()
    })

    // Scenario: the read-back finds another tenant's row or none. Expected: 404, as everywhere else.
    it.each([
      ['another tenant', row({ tenantId: 't2' })],
      ['no workspace', null],
      ['an undefined answer', undefined]
    ])('answers 404 when the read-back finds %s', async (_n, again) => {
      const env = setup({ repo: { list: undefined } })
      env.repo['findById']?.mockResolvedValueOnce(row({})).mockResolvedValueOnce(again)

      await expect(codeOf(env.service.suspendWorkspace(REF, PLATFORM))).resolves.toBe(
        AUTH_ERROR_CODES.WORKSPACE_NOT_FOUND
      )
    })

    // Scenario: `getWorkspace` on the same host. Expected: still 501.
    it('keeps getWorkspace at 501', async () => {
      const env = setup({ repo: { list: undefined } })

      await expect(codeOf(env.service.getWorkspace(REF, PLATFORM))).resolves.toBe(
        AUTH_ERROR_CODES.FEATURE_NOT_CONFIGURED
      )
    })
  })

  describe('with a directory that fails', () => {
    // Scenario: the write goes through and `list` then fails. Expected: the call fails with that error, the
    // closing event is `succeeded` (the write was made), and a repeat answers as the JSDoc says.
    it('fails after the write; a repeat of suspend succeeds and of restore answers 409', async () => {
      const env = setup()
      env.repo['list']?.mockRejectedValueOnce(new Error('list down'))

      await expect(env.service.suspendWorkspace(REF, PLATFORM)).rejects.toThrow('list down')
      expect(env.lifecycle.changeStatusForOperator).toHaveBeenCalledTimes(1)
      expect(env.audit.close).toHaveBeenCalledWith('succeeded', { from: 'active' })

      env.repo['findById']?.mockResolvedValue(row({ status: 'suspended' }))
      await expect(env.service.suspendWorkspace(REF, PLATFORM)).resolves.toMatchObject({ id: 'w1' })

      env.repo['findById']?.mockResolvedValue(row({}))
      await expect(codeOf(env.service.restoreWorkspace(REF, PLATFORM))).resolves.toBe(
        AUTH_ERROR_CODES.WORKSPACE_STATUS_CONFLICT
      )
    })
  })

  describe('with a row that names no tenant', () => {
    const OWNER_WITHOUT_TENANT = { id: 'u1', name: 'X', email: 'x@example.com' }

    // Scenario: an owner's user row names no tenant. The write and its audit close happen before the answer is
    // read back. Expected: the status is written, the closing event is `succeeded`, and the call then answers
    // `auth.internal`; a repeat answers `auth.internal` too, until the repository is fixed.
    it.each([
      ['suspendWorkspace', 'active', 'suspended'],
      ['reactivateWorkspace', 'suspended', 'active']
    ] as const)(
      '%s writes, closes as succeeded, then answers internal for an owner row with no tenant',
      async (verb, from, to) => {
        const env = setup({ user: OWNER_WITHOUT_TENANT })
        env.repo['findById']?.mockResolvedValue(row({ status: from }))

        await expect(codeOf(env.service[verb](REF, PLATFORM))).resolves.toBe(
          AUTH_ERROR_CODES.INTERNAL
        )
        expect(env.lifecycle.changeStatusForOperator).toHaveBeenCalledTimes(1)
        expect(env.audit.close).toHaveBeenCalledWith('succeeded', { from })

        env.repo['findById']?.mockResolvedValue(row({ status: to }))
        await expect(codeOf(env.service[verb](REF, PLATFORM))).resolves.toBe(
          AUTH_ERROR_CODES.INTERNAL
        )
        expect(env.lifecycle.changeStatusForOperator).toHaveBeenCalledTimes(1)
      }
    )

    // Scenario: the same owner row on a restore. Expected: the write is made and the closing event is `succeeded`
    // before the read-back answers `auth.internal`.
    it('restoreWorkspace writes, closes as succeeded, then answers internal', async () => {
      const env = setup({ user: OWNER_WITHOUT_TENANT })
      env.repo['findById']?.mockResolvedValue(
        row({ status: 'pending_deletion', deletionScheduledFor: FUTURE })
      )

      await expect(codeOf(env.service.restoreWorkspace(REF, PLATFORM))).resolves.toBe(
        AUTH_ERROR_CODES.INTERNAL
      )
      expect(env.lifecycle.changeStatusForOperator).toHaveBeenCalledTimes(1)
      expect(env.audit.close).toHaveBeenCalledWith('succeeded', expect.anything())
    })

    // Scenario: the workspace row itself names no tenant. Expected: the read before the write refuses it, so
    // nothing is written; this is the case that differs from an owner row.
    it('refuses a workspace row with no tenant before the write', async () => {
      const env = setup()
      env.repo['findById']?.mockResolvedValue({ ...row({}), tenantId: undefined })

      await expect(codeOf(env.service.suspendWorkspace(REF, PLATFORM))).resolves.toBe(
        AUTH_ERROR_CODES.INTERNAL
      )
      expect(env.lifecycle.changeStatusForOperator).not.toHaveBeenCalled()
    })
  })

  describe('reactivateWorkspace', () => {
    it('moves a suspended workspace to active as the platform operator', async () => {
      const env = setup()
      env.repo['findById']?.mockResolvedValue(row({ status: 'suspended' }))

      await env.service.reactivateWorkspace(REF, PLATFORM)

      expect(env.lifecycle.changeStatusForOperator).toHaveBeenCalledWith(
        { ref: REF, actor: { plane: 'platform', id: 'p1' }, action: 'reactivate' },
        expect.anything()
      )
      expect(env.audit.open.mock.calls[0]?.[0]).toMatchObject({
        action: 'auth.workspace.reactivated'
      })
    })

    it('refuses a dashboard actor', async () => {
      const env = setup()

      await expect(codeOf(env.service.reactivateWorkspace(REF, DASH))).resolves.toBe(
        AUTH_ERROR_CODES.FORBIDDEN
      )
    })

    it('repeats on an active workspace: no write, the cache is bumped', async () => {
      const env = setup()

      await env.service.reactivateWorkspace(REF, PLATFORM)

      expect(env.lifecycle.changeStatusForOperator).not.toHaveBeenCalled()
      expect(env.access.invalidateWorkspace).toHaveBeenCalledWith(REF)
    })

    it('answers 409 for a workspace pending deletion', async () => {
      const env = setup()
      env.repo['findById']?.mockResolvedValue(row({ status: 'pending_deletion' }))

      await expect(codeOf(env.service.reactivateWorkspace(REF, PLATFORM))).resolves.toBe(
        AUTH_ERROR_CODES.WORKSPACE_STATUS_CONFLICT
      )
    })
  })

  describe('restoreWorkspace', () => {
    const pending = (due: Date | null) =>
      row({ status: 'pending_deletion', deletionScheduledAt: due })

    it.each([
      ['a platform actor', PLATFORM, 'platform', 'p1'],
      ['a dashboard actor of the tenant', DASH, 'dashboard', 'a1']
    ] as const)('restores for %s, naming the instant it read', async (_n, actor, plane, id) => {
      const env = setup()
      env.repo['findById']?.mockResolvedValue(pending(FUTURE))

      await env.service.restoreWorkspace(REF, actor)

      expect(env.lifecycle.changeStatusForOperator).toHaveBeenCalledWith(
        { ref: REF, actor: { plane, id }, action: 'restore', expectedDeletionScheduledAt: FUTURE },
        expect.anything()
      )
      expect(env.audit.open.mock.calls[0]?.[0]).toMatchObject({ action: 'auth.workspace.restored' })
    })

    it('restores a workspace that records no instant', async () => {
      const env = setup()
      env.repo['findById']?.mockResolvedValue(pending(null))

      await env.service.restoreWorkspace(REF, PLATFORM)

      expect(env.lifecycle.changeStatusForOperator).toHaveBeenCalledWith(
        expect.objectContaining({ expectedDeletionScheduledAt: null }),
        expect.anything()
      )
    })

    it('refuses a dashboard actor of another tenant, and answers a foreign ref as unknown', async () => {
      const env = setup()
      await expect(
        codeOf(env.service.restoreWorkspace({ tenantId: 't2', workspaceId: 'w1' }, DASH))
      ).resolves.toBe(AUTH_ERROR_CODES.FORBIDDEN)
      env.repo['findById']?.mockResolvedValue(row({ tenantId: 't2', status: 'pending_deletion' }))
      await expect(codeOf(env.service.restoreWorkspace(REF, DASH))).resolves.toBe(
        AUTH_ERROR_CODES.WORKSPACE_NOT_FOUND
      )
    })

    it.each(['active', 'suspended', 'deleted'])(
      'answers 409 for a %s workspace',
      async (status) => {
        const env = setup()
        env.repo['findById']?.mockResolvedValue(row({ status }))

        await expect(codeOf(env.service.restoreWorkspace(REF, PLATFORM))).resolves.toBe(
          AUTH_ERROR_CODES.WORKSPACE_STATUS_CONFLICT
        )
        expect(env.lifecycle.changeStatusForOperator).not.toHaveBeenCalled()
      }
    )

    it('answers 404 past the grace period', async () => {
      const env = setup()
      env.repo['findById']?.mockResolvedValue(pending(PAST))

      await expect(codeOf(env.service.restoreWorkspace(REF, PLATFORM))).resolves.toBe(
        AUTH_ERROR_CODES.WORKSPACE_NOT_FOUND
      )
    })

    it.each([
      ['it is gone', null, AUTH_ERROR_CODES.WORKSPACE_NOT_FOUND],
      ['it was finalized', row({ status: 'deleted' }), AUTH_ERROR_CODES.WORKSPACE_STATUS_CONFLICT]
    ])('answers a lost race when %s', async (_n, again, expected) => {
      const env = setup()
      env.repo['findById']?.mockResolvedValueOnce(pending(FUTURE)).mockResolvedValueOnce(again)
      env.lifecycle.changeStatusForOperator.mockResolvedValue('status_conflict')

      await expect(codeOf(env.service.restoreWorkspace(REF, PLATFORM))).resolves.toBe(expected)
    })
  })
})
