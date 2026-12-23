/**
 * @fileoverview `WorkspaceAdminService`: the authorization of every read, the projection of the members page and
 * the tenant of the owner lookup.
 *
 * @layer Test
 */

import { AUTH_ERROR_CODES, AuthException } from '@bymax-one/nest-auth'
import { codeOf, DASH, ROW, setup, WORKSPACE } from './__tests__/workspace-admin.fixtures'

describe('WorkspaceAdminService reads', () => {
  describe('authorization of every read', () => {
    const OTHER = { tenantId: 't2', workspaceId: 'w1' }
    const SYSTEM = { system: true, name: 'job' } as const
    type Subject = ReturnType<typeof setup>['service']
    const reads: Array<
      [string, (service: Subject, actor: unknown, tenantId: string) => Promise<unknown>]
    > = [
      ['listWorkspaces', (s, a, t) => s.listWorkspaces({ tenantId: t }, a as never)],
      ['countWorkspaces', (s, a, t) => s.countWorkspaces({ tenantId: t }, a as never)],
      ['getWorkspace', (s, a, t) => s.getWorkspace({ ...OTHER, tenantId: t }, a as never)],
      ['listMembers', (s, a, t) => s.listMembers({ ...OTHER, tenantId: t }, a as never)],
      [
        'listPendingInvitations',
        (s, a, t) => s.listPendingInvitations({ ...OTHER, tenantId: t }, a as never)
      ],
      ['listWorkspacesAcrossTenants', (s, a) => s.listWorkspacesAcrossTenants({}, a as never)],
      ['countWorkspacesAcrossTenants', (s, a) => s.countWorkspacesAcrossTenants(a as never)]
    ]

    function expectNoRead(env: ReturnType<typeof setup>): void {
      const { repo, users, members, invitations } = env
      for (const method of Object.values(repo)) expect(method).not.toHaveBeenCalled()
      expect(users.findById).not.toHaveBeenCalled()
      expect(members.listMembers).not.toHaveBeenCalled()
      const calls = invitations as { list: jest.Mock; countPending: jest.Mock }
      expect(calls.list).not.toHaveBeenCalled()
      expect(calls.countPending).not.toHaveBeenCalled()
    }

    // Scenario: a dashboard actor of tenant t1 reaches for tenant t2, or for every tenant. Expected: forbidden,
    // and no repository, user, member or invitation read happened.
    it.each(reads)(
      '%s refuses a dashboard actor of another tenant before any read',
      async (_name, call) => {
        const env = setup()

        await expect(codeOf(call(env.service, DASH, 't2'))).resolves.toBe(
          AUTH_ERROR_CODES.FORBIDDEN
        )

        expectNoRead(env)
      }
    )

    // Scenario: a system actor on any read. Expected: forbidden, since these reads are for people, and no read.
    it.each(reads)('%s refuses a system actor before any read', async (_name, call) => {
      const env = setup()

      await expect(codeOf(call(env.service, SYSTEM, 't1'))).resolves.toBe(
        AUTH_ERROR_CODES.FORBIDDEN
      )

      expectNoRead(env)
    })
  })

  describe('listMembers projection', () => {
    const ref = { tenantId: 't1', workspaceId: 'w1' }
    const MEMBER = {
      tenantId: 't1',
      workspaceId: 'w1',
      userId: 'u1',
      role: 'OWNER',
      status: 'active',
      invitedByUserId: null,
      createdAt: new Date('2026-01-01T00:00:00.000Z'),
      updatedAt: new Date('2026-01-02T00:00:00.000Z')
    }

    // Scenario: the host's row and page carry more than AuthMembership names. Expected: only its fields and
    // `items` / `nextCursor` come back.
    it('hands on only the fields of a membership and of a page', async () => {
      const { service, members } = setup()
      members.listMembers.mockResolvedValue({
        items: [{ ...MEMBER, user: { passwordHash: 'h' }, inviteToken: 'tok' }],
        nextCursor: 'n',
        debug: 'x'
      })

      const page = await service.listMembers(ref, DASH, { limit: 5 })

      expect(page).toStrictEqual({ items: [MEMBER], nextCursor: 'n' })
    })

    // Scenario: a repository that ignores the limit. Expected: auth.internal, never the longer page.
    it('refuses a page longer than the limit', async () => {
      const { service, members } = setup()
      members.listMembers.mockResolvedValue({ items: [MEMBER, MEMBER, MEMBER], nextCursor: null })

      await expect(codeOf(service.listMembers(ref, DASH, { limit: 1 }))).resolves.toBe(
        AUTH_ERROR_CODES.INTERNAL
      )
    })

    // Scenario: a malformed row. Expected: auth.internal.
    it.each([
      ['a status outside the two', { ...MEMBER, status: 'gone' }],
      ['an inviter that is not an id or null', { ...MEMBER, invitedByUserId: 5 }],
      ['an empty inviter', { ...MEMBER, invitedByUserId: '' }],
      ['an invalid date', { ...MEMBER, createdAt: 'nope' }],
      ['a missing role', { ...MEMBER, role: undefined }],
      ['a row that is not an object', 7]
    ])('fails on %s', async (_name, row) => {
      const { service, members } = setup()
      members.listMembers.mockResolvedValue({ items: [row], nextCursor: null })

      await expect(codeOf(service.listMembers(ref, DASH))).resolves.toBe(AUTH_ERROR_CODES.INTERNAL)
    })

    // Scenario: a date the host's object cannot give as a number (a Temporal-like `valueOf` that throws), or no date at
    // all. Expected: auth.internal with the host's error as the cause, never the host's own error.
    const hostile = (): object => ({
      valueOf: () => {
        throw new TypeError('host secret text')
      }
    })
    it.each([
      ['createdAt', hostile()],
      ['updatedAt', hostile()],
      ['createdAt', null],
      ['updatedAt', null],
      ['createdAt', undefined]
    ])('fails on a membership %s of %p', async (key, value) => {
      const { service, members } = setup()
      members.listMembers.mockResolvedValue({
        items: [{ ...MEMBER, [key]: value }],
        nextCursor: null
      })

      const failure = await service.listMembers(ref, DASH).catch((error: unknown) => error)

      expect(failure).toBeInstanceOf(AuthException)
      expect(JSON.stringify((failure as AuthException).getResponse())).not.toContain('host secret')
      expect(
        ((failure as AuthException).getResponse() as { error: { code: string } }).error.code
      ).toBe(AUTH_ERROR_CODES.INTERNAL)
    })

    // Scenario: the host's hostile date. Expected: the host's error is the cause.
    it('keeps the host error as the cause of the fault', async () => {
      const { service, members } = setup()
      members.listMembers.mockResolvedValue({
        items: [{ ...MEMBER, createdAt: hostile() }],
        nextCursor: null
      })

      const failure = (await service.listMembers(ref, DASH).catch((e: unknown) => e)) as Error

      expect(failure.cause).toBeInstanceOf(TypeError)
    })

    // Scenario: a date-library object whose `valueOf` answers a number. Expected: accepted, as the time it gives.
    it('accepts a date object whose valueOf answers a number', async () => {
      const { service, members } = setup()
      const time = Date.parse('2026-03-04T05:06:07.000Z')
      members.listMembers.mockResolvedValue({
        items: [{ ...MEMBER, createdAt: { valueOf: () => time } }],
        nextCursor: null
      })

      const page = await service.listMembers(ref, DASH)

      expect(page.items[0]?.createdAt).toStrictEqual(new Date(time))
    })

    // Scenario: a row that omits the inviter, as the guard and the tenant route accept. Expected: read as null.
    it('reads an omitted inviter as null', async () => {
      const { service, members } = setup()
      const { invitedByUserId: _omitted, ...bare } = MEMBER
      members.listMembers.mockResolvedValue({ items: [bare], nextCursor: null })

      const page = await service.listMembers(ref, DASH)

      expect(page.items[0]).toStrictEqual(MEMBER)
    })

    // Scenario: an inviter id. Expected: kept.
    it('keeps the inviter of a membership', async () => {
      const { service, members } = setup()
      members.listMembers.mockResolvedValue({
        items: [{ ...MEMBER, invitedByUserId: 'u9', status: 'suspended' }],
        nextCursor: null
      })

      const page = await service.listMembers(ref, DASH)

      expect(page.items[0]).toMatchObject({ invitedByUserId: 'u9', status: 'suspended' })
    })
  })

  describe('workspace dates', () => {
    const hostile = (): object => ({
      valueOf: () => {
        throw new TypeError('host secret text')
      }
    })

    // Scenario: a workspace whose date throws on conversion, or is null where a date is owed. Expected: auth.internal.
    it.each([
      ['createdAt', hostile()],
      ['deletionScheduledAt', hostile()],
      ['createdAt', null],
      ['createdAt', undefined]
    ])('fails on a workspace %s of %p', async (key, value) => {
      const { service, repo } = setup()
      repo.list?.mockResolvedValue({
        items: [{ ...ROW, workspace: { ...WORKSPACE, [key]: value } }],
        nextCursor: null
      })

      const failure = await service
        .listWorkspaces({ tenantId: 't1' }, DASH)
        .catch((e: unknown) => e)

      expect(failure).toBeInstanceOf(AuthException)
      expect(JSON.stringify((failure as AuthException).getResponse())).not.toContain('host secret')
      expect(
        ((failure as AuthException).getResponse() as { error: { code: string } }).error.code
      ).toBe(AUTH_ERROR_CODES.INTERNAL)
    })

    // Scenario: a hostile workspace date. Expected: the host's error is the cause.
    it('keeps the host error as the cause of the fault', async () => {
      const { service, repo } = setup()
      repo.list?.mockResolvedValue({
        items: [{ ...ROW, workspace: { ...WORKSPACE, createdAt: hostile() } }],
        nextCursor: null
      })

      const failure = (await service
        .listWorkspaces({ tenantId: 't1' }, DASH)
        .catch((e: unknown) => e)) as Error

      expect(failure.cause).toBeInstanceOf(TypeError)
    })
  })

  describe('owner lookup', () => {
    // Scenario: a row with an owner. Expected: the user is read inside the workspace's tenant.
    it('passes the tenant to the user lookup', async () => {
      const { service, users } = setup()

      await service.listWorkspaces({ tenantId: 't1' }, DASH)

      expect(users.findById).toHaveBeenCalledWith({ id: 'u1', tenantId: 't1' })
    })
  })
})
