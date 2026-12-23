/**
 * @fileoverview `WorkspaceAdminService`: who may read, what each read validates, what it returns, and that a
 * read needs no audit hook.
 *
 * @layer Test
 */

import { AUTH_ERROR_CODES, AuthException } from '@bymax-one/nest-auth'
import { WorkspaceAdminService } from './workspace-admin.service'

const DASH = { plane: 'dashboard', userId: 'a1', role: 'ADMIN', tenantId: 't1' } as const
const PLATFORM = { plane: 'platform', userId: 'p1', role: 'SUPER' } as const
const OPTIONS = { workspaces: { deletionGraceDays: 30, roles: { ownerRole: 'OWNER' } } }
const WORKSPACE = {
  id: 'w1',
  tenantId: 't1',
  name: 'Acme',
  status: 'active',
  createdAt: new Date('2026-01-01T00:00:00.000Z'),
  deletionScheduledAt: null
}
const ROW = { workspace: WORKSPACE, memberCount: 4, ownerUserIds: ['u1', 'u2'], ownerCount: 2 }
const COUNTS = {
  total: 5,
  byStatus: { active: 3, pending_deletion: 1, suspended: 1, deleted: 0 }
}

interface Setup {
  repo?: Record<string, unknown>
  invitations?: boolean | { countPending: jest.Mock; list?: jest.Mock }
  user?: unknown
  options?: unknown
}

function setup(over: Setup = {}) {
  const repo = {
    findById: jest.fn().mockResolvedValue(WORKSPACE),
    list: jest.fn().mockResolvedValue({ items: [ROW], nextCursor: null }),
    count: jest.fn().mockResolvedValue(COUNTS),
    listAcrossTenants: jest.fn().mockResolvedValue({ items: [ROW], nextCursor: 'c' }),
    countAcrossTenants: jest.fn().mockResolvedValue({ ...COUNTS, tenants: 2 }),
    ...over.repo
  }
  const users = {
    findById: jest.fn(async ({ id }: { id: string }) =>
      over.user !== undefined
        ? over.user
        : { id, tenantId: 't1', name: `Name ${id}`, email: `${id}@example.com`, passwordHash: 'h' }
    )
  }
  const members = { listMembers: jest.fn().mockResolvedValue({ items: [], nextCursor: null }) }
  const invitations =
    over.invitations === false
      ? undefined
      : typeof over.invitations === 'object'
        ? over.invitations
        : {
            countPending: jest.fn().mockResolvedValue(2),
            list: jest.fn().mockResolvedValue({ items: [], nextCursor: null })
          }
  const service = new WorkspaceAdminService(
    (over.options ?? OPTIONS) as never,
    repo as never,
    users as never,
    members as never,
    invitations as never
  )
  return { service, repo, users, members, invitations }
}

const code = async (work: Promise<unknown>): Promise<unknown> => {
  try {
    await work
  } catch (error) {
    if (error instanceof AuthException) return error.getResponse()
    throw error
  }
  return undefined
}
const codeOf = async (work: Promise<unknown>): Promise<unknown> =>
  ((await code(work)) as { error?: { code?: string } } | undefined)?.error?.code

describe('WorkspaceAdminService', () => {
  // Scenario: constructed without a workspaces group. Expected: it refuses to exist.
  it('refuses to be built with workspaces off', () => {
    expect(() => setup({ options: {} })).toThrow('workspaces.enabled')
  })

  // Scenario: no `onAdminAction` hook exists anywhere. Expected: every read still answers.
  it('answers every read with no audit hook anywhere', async () => {
    const { service } = setup()
    const ref = { tenantId: 't1', workspaceId: 'w1' }

    await expect(service.listWorkspaces({ tenantId: 't1' }, DASH)).resolves.toBeDefined()
    await expect(service.countWorkspaces({ tenantId: 't1' }, DASH)).resolves.toBeDefined()
    await expect(service.getWorkspace(ref, DASH)).resolves.toBeDefined()
    await expect(service.listMembers(ref, DASH)).resolves.toBeDefined()
    await expect(service.listPendingInvitations(ref, DASH)).resolves.toBeDefined()
    await expect(service.listWorkspacesAcrossTenants({}, PLATFORM)).resolves.toBeDefined()
    await expect(service.countWorkspacesAcrossTenants(PLATFORM)).resolves.toBeDefined()
  })

  describe('describeConfig', () => {
    // Scenario: a full repository and invitations. Expected: every bound and capability, no secret.
    it('lists every bound and capability', () => {
      const config = setup().service.describeConfig()

      expect(config).toEqual({
        isDirectoryConfigured: true,
        maxPageSize: 100,
        defaultPageSize: 25,
        deletionGraceDays: 30,
        statuses: ['active', 'pending_deletion', 'suspended', 'deleted'],
        maxQueryLength: 128,
        maxTenantIds: 50,
        maxOwnersPerRow: 3,
        invitationCountTimeoutMs: 2000,
        capabilities: {
          list: true,
          count: true,
          listAcrossTenants: true,
          countAcrossTenants: true,
          invitations: true
        }
      })
      expect(JSON.stringify(config)).not.toMatch(/secret|hash|password|token/iu)
    })

    // Scenario: a repository without the directory methods and no invitations. Expected: all false.
    it('reports a repository without the directory methods', () => {
      const bare = {
        findById: jest.fn(),
        list: undefined,
        count: undefined,
        listAcrossTenants: undefined,
        countAcrossTenants: undefined
      }
      const { service } = setup({ repo: bare as never, invitations: false })

      expect(service.describeConfig()).toMatchObject({
        isDirectoryConfigured: false,
        capabilities: {
          list: false,
          count: false,
          listAcrossTenants: false,
          countAcrossTenants: false,
          invitations: false
        }
      })
    })
  })

  describe('listWorkspaces', () => {
    // Scenario: a dashboard actor lists its own tenant. Expected: summaries with owners and the count, the
    // library's owner role and the default limit sent to the host, no field of the user row beyond the three.
    it('returns summaries and sends the owner role and the default limit', async () => {
      const { service, repo } = setup()

      const page = await service.listWorkspaces(
        { tenantId: 't1', query: 'ac', statuses: ['active'] },
        DASH
      )

      expect(repo.list).toHaveBeenCalledWith({
        tenantId: 't1',
        ownerRole: 'OWNER',
        query: 'ac',
        statuses: ['active'],
        limit: 25
      })
      expect(page).toEqual({
        items: [
          {
            id: 'w1',
            tenantId: 't1',
            name: 'Acme',
            status: 'active',
            createdAt: '2026-01-01T00:00:00.000Z',
            deletionScheduledAt: null,
            memberCount: 4,
            owners: [
              { userId: 'u1', name: 'Name u1', email: 'u1@example.com' },
              { userId: 'u2', name: 'Name u2', email: 'u2@example.com' }
            ],
            ownerCount: 2,
            pendingInvitationCount: 2
          }
        ],
        nextCursor: null
      })
      expect(JSON.stringify(page)).not.toContain('passwordHash')
    })

    // Scenario: a scheduled deletion. Expected: the instant is an ISO string.
    it('serialises a deletion instant', async () => {
      const row = {
        ...ROW,
        workspace: { ...WORKSPACE, status: 'pending_deletion', deletionScheduledAt: new Date(0) }
      }
      const { service } = setup({
        repo: { list: jest.fn().mockResolvedValue({ items: [row], nextCursor: null }) }
      })

      const page = await service.listWorkspaces({ tenantId: 't1' }, DASH)

      expect(page.items[0]?.deletionScheduledAt).toBe('1970-01-01T00:00:00.000Z')
    })

    // Scenario: another tenant's dashboard actor, and a platform actor. Expected: forbidden; allowed.
    it('refuses a foreign dashboard actor and allows a platform actor', async () => {
      const { service, repo } = setup()

      await expect(codeOf(service.listWorkspaces({ tenantId: 't2' }, DASH))).resolves.toBe(
        AUTH_ERROR_CODES.FORBIDDEN
      )
      expect(repo.list).not.toHaveBeenCalled()
      await expect(service.listWorkspaces({ tenantId: 't1' }, PLATFORM)).resolves.toBeDefined()
    })

    // Scenario: a malformed actor. Expected: validation, nothing read.
    it('refuses a malformed actor', async () => {
      const { service, repo } = setup()

      await expect(codeOf(service.listWorkspaces({ tenantId: 't1' }, {} as never))).resolves.toBe(
        AUTH_ERROR_CODES.VALIDATION
      )
      expect(repo.list).not.toHaveBeenCalled()
    })

    // Scenario: bounds. Expected: each is refused with validation, never clamped, and nothing is read.
    it.each([
      ['limit 0', { limit: 0 }],
      ['limit 101', { limit: 101 }],
      ['limit NaN', { limit: Number.NaN }],
      ['limit "5"', { limit: '5' }],
      ['query too long', { query: 'x'.repeat(129) }],
      ['query empty', { query: '' }],
      ['cursor too long', { cursor: 'x'.repeat(4097) }],
      ['cursor not a string', { cursor: 5 }],
      ['statuses empty', { statuses: [] }],
      ['statuses unknown', { statuses: ['gone'] }],
      ['statuses duplicate', { statuses: ['active', 'active'] }],
      [
        'statuses too many',
        { statuses: ['active', 'pending_deletion', 'suspended', 'deleted', 'active'] }
      ],
      ['statuses not an array', { statuses: 'active' }],
      ['statuses holds a non-string', { statuses: [1] }]
    ])('refuses %s', async (_name, extra) => {
      const { service, repo } = setup()

      await expect(
        codeOf(service.listWorkspaces({ tenantId: 't1', ...extra } as never, DASH))
      ).resolves.toBe(AUTH_ERROR_CODES.VALIDATION)
      expect(repo.list).not.toHaveBeenCalled()
    })

    // Scenario: a missing or non-string tenant. Expected: validation.
    it('refuses a missing tenant', async () => {
      const { service } = setup()

      await expect(codeOf(service.listWorkspaces({} as never, PLATFORM))).resolves.toBe(
        AUTH_ERROR_CODES.VALIDATION
      )
    })

    // Scenario: the limit and a cursor at their ceilings. Expected: accepted and passed through.
    it('accepts a limit of 100 and a cursor of 4096 characters', async () => {
      const { service, repo } = setup()
      const cursor = 'x'.repeat(4096)

      await service.listWorkspaces({ tenantId: 't1', limit: 100, cursor }, DASH)

      expect(repo.list).toHaveBeenCalledWith(expect.objectContaining({ limit: 100, cursor }))
    })

    // Scenario: a repository without `list`. Expected: feature_not_configured.
    it('answers feature_not_configured without a list method', async () => {
      const { service } = setup({ repo: { list: undefined } })

      await expect(codeOf(service.listWorkspaces({ tenantId: 't1' }, DASH))).resolves.toBe(
        AUTH_ERROR_CODES.FEATURE_NOT_CONFIGURED
      )
    })

    // Scenario: the host returns a row of another tenant in a page. Expected: auth.internal.
    it('answers internal for a row of another tenant', async () => {
      const foreign = { ...ROW, workspace: { ...WORKSPACE, tenantId: 't2' } }
      const { service } = setup({
        repo: { list: jest.fn().mockResolvedValue({ items: [foreign], nextCursor: null }) }
      })

      await expect(codeOf(service.listWorkspaces({ tenantId: 't1' }, DASH))).resolves.toBe(
        AUTH_ERROR_CODES.INTERNAL
      )
    })

    // Scenario: malformed rows of every kind. Expected: auth.internal.
    it.each([
      ['not an object', 5],
      ['no workspace', { ...ROW, workspace: null }],
      ['empty id', { ...ROW, workspace: { ...WORKSPACE, id: '' } }],
      ['unknown status', { ...ROW, workspace: { ...WORKSPACE, status: 'weird' } }],
      ['bad date', { ...ROW, workspace: { ...WORKSPACE, createdAt: 'nope' } }],
      ['bad deletion date', { ...ROW, workspace: { ...WORKSPACE, deletionScheduledAt: 'nope' } }],
      ['negative member count', { ...ROW, memberCount: -1 }],
      ['fractional owner count', { ...ROW, ownerCount: 1.5 }],
      ['owners not an array', { ...ROW, ownerUserIds: 'u1' }],
      ['four owners', { ...ROW, ownerUserIds: ['a', 'b', 'c', 'd'], ownerCount: 4 }],
      ['empty owner id', { ...ROW, ownerUserIds: [''] }],
      ['non-string owner id', { ...ROW, ownerUserIds: [1] }],
      ['more owners than the count', { ...ROW, ownerUserIds: ['a', 'b'], ownerCount: 1 }]
    ])('answers internal for a row that is %s', async (_name, row) => {
      const { service } = setup({
        repo: { list: jest.fn().mockResolvedValue({ items: [row], nextCursor: null }) }
      })

      await expect(codeOf(service.listWorkspaces({ tenantId: 't1' }, DASH))).resolves.toBe(
        AUTH_ERROR_CODES.INTERNAL
      )
    })

    // Scenario: a deletion instant given as a string and as a date. Expected: both read.
    it('reads dates given as strings', async () => {
      const row = {
        ...ROW,
        workspace: {
          ...WORKSPACE,
          createdAt: '2026-02-01T00:00:00.000Z',
          deletionScheduledAt: undefined
        }
      }
      const { service } = setup({
        repo: { list: jest.fn().mockResolvedValue({ items: [row], nextCursor: null }) }
      })

      const page = await service.listWorkspaces({ tenantId: 't1' }, DASH)

      expect(page.items[0]?.createdAt).toBe('2026-02-01T00:00:00.000Z')
    })

    // Scenario: an owner whose user is gone, one of another tenant, one with non-string fields. Expected:
    // the id stays; the rest is empty.
    it.each([
      ['gone', null],
      ['of another tenant', { id: 'u1', tenantId: 't2', name: 'X', email: 'x@example.com' }],
      ['without a name or address', { id: 'u1', tenantId: 't1', name: 5, email: null }]
    ])('keeps only the id of an owner who is %s', async (_name, user) => {
      const { service } = setup({ user })

      const page = await service.listWorkspaces({ tenantId: 't1' }, DASH)

      expect(page.items[0]?.owners[0]).toEqual({ userId: 'u1', name: '', email: '' })
    })

    // Scenario: the invitation count fails, stalls, or invitations are not mounted. Expected: `null`.
    it.each([
      ['rejects', { countPending: jest.fn().mockRejectedValue(new Error('down')) }],
      ['is not mounted', false]
    ])('reads the invitation count as null when it %s', async (_name, invitations) => {
      const { service } = setup({ invitations: invitations as never })

      const page = await service.listWorkspaces({ tenantId: 't1' }, DASH)

      expect(page.items[0]?.pendingInvitationCount).toBeNull()
    })

    // Scenario: the invitation count never answers. Expected: the row reads `null` after the timeout.
    it('reads the invitation count as null when it stalls', async () => {
      jest.useFakeTimers()
      try {
        const { service } = setup({
          invitations: { countPending: jest.fn(() => new Promise(() => {})) }
        })

        const pending = service.listWorkspaces({ tenantId: 't1' }, DASH)
        await jest.advanceTimersByTimeAsync(2000)
        const page = await pending

        expect(page.items[0]?.pendingInvitationCount).toBeNull()
      } finally {
        jest.useRealTimers()
      }
    })

    // Scenario: a page of 25 rows. Expected: no more than ten owner reads at once.
    it('reads at most ten rows at a time', async () => {
      let live = 0
      let peak = 0
      const repo = {
        list: jest.fn().mockResolvedValue({
          items: Array.from({ length: 25 }, (_v, i) => ({
            ...ROW,
            workspace: { ...WORKSPACE, id: `w${i}` },
            ownerUserIds: ['u1'],
            ownerCount: 1
          })),
          nextCursor: null
        })
      }
      const { service, users } = setup({ repo })
      users.findById.mockImplementation(async ({ id }: { id: string }) => {
        live += 1
        peak = Math.max(peak, live)
        await Promise.resolve()
        live -= 1
        return { id, tenantId: 't1', name: 'N', email: 'n@example.com' }
      })

      await service.listWorkspaces({ tenantId: 't1', limit: 100 }, DASH)

      expect(peak).toBeLessThanOrEqual(10)
      expect(peak).toBeGreaterThan(1)
    })
  })

  describe('countWorkspaces', () => {
    // Scenario: a valid tenant. Expected: every state present.
    it('returns every state', async () => {
      const { service, repo } = setup()

      await expect(service.countWorkspaces({ tenantId: 't1' }, DASH)).resolves.toEqual(COUNTS)
      expect(repo.count).toHaveBeenCalledWith({ tenantId: 't1' })
    })

    // Scenario: malformed answers. Expected: auth.internal.
    it.each([
      ['no total', { byStatus: COUNTS.byStatus }],
      ['no byStatus', { total: 1 }],
      ['a state missing', { total: 1, byStatus: { active: 1 } }],
      ['a negative state', { total: 1, byStatus: { ...COUNTS.byStatus, active: -1 } }],
      ['null', null]
    ])('answers internal for counts with %s', async (_name, answer) => {
      const { service } = setup({ repo: { count: jest.fn().mockResolvedValue(answer) } })

      await expect(codeOf(service.countWorkspaces({ tenantId: 't1' }, DASH))).resolves.toBe(
        AUTH_ERROR_CODES.INTERNAL
      )
    })

    // Scenario: a foreign tenant, a missing method. Expected: forbidden; feature_not_configured.
    it('refuses a foreign tenant and a missing method', async () => {
      const { service } = setup()
      const bare = setup({ repo: { count: undefined } }).service

      await expect(codeOf(service.countWorkspaces({ tenantId: 't2' }, DASH))).resolves.toBe(
        AUTH_ERROR_CODES.FORBIDDEN
      )
      await expect(codeOf(bare.countWorkspaces({ tenantId: 't1' }, DASH))).resolves.toBe(
        AUTH_ERROR_CODES.FEATURE_NOT_CONFIGURED
      )
    })
  })

  describe('across tenants', () => {
    // Scenario: a platform actor lists, with and without `tenantIds`. Expected: passed through.
    it('lists for a platform actor', async () => {
      const { service, repo } = setup()

      const page = await service.listWorkspacesAcrossTenants(
        { tenantIds: ['t1'], limit: 5 },
        PLATFORM
      )

      expect(repo.listAcrossTenants).toHaveBeenCalledWith({
        ownerRole: 'OWNER',
        limit: 5,
        tenantIds: ['t1']
      })
      expect(page.nextCursor).toBe('c')
      await service.listWorkspacesAcrossTenants({}, PLATFORM)
      expect(repo.listAcrossTenants).toHaveBeenLastCalledWith({ ownerRole: 'OWNER', limit: 25 })
    })

    // Scenario: a dashboard actor. Expected: forbidden for every across-tenants method.
    it('refuses a dashboard actor', async () => {
      const { service, repo } = setup()

      await expect(codeOf(service.listWorkspacesAcrossTenants({}, DASH))).resolves.toBe(
        AUTH_ERROR_CODES.FORBIDDEN
      )
      await expect(codeOf(service.countWorkspacesAcrossTenants(DASH))).resolves.toBe(
        AUTH_ERROR_CODES.FORBIDDEN
      )
      expect(repo.listAcrossTenants).not.toHaveBeenCalled()
      expect(repo.countAcrossTenants).not.toHaveBeenCalled()
    })

    // Scenario: a null parameter object. Expected: validation.
    it('refuses a null parameter object', async () => {
      const { service } = setup()

      await expect(
        codeOf(service.listWorkspacesAcrossTenants(null as never, PLATFORM))
      ).resolves.toBe(AUTH_ERROR_CODES.VALIDATION)
    })

    // Scenario: tenant bounds. Expected: 51 tenants, a duplicate, an empty list, a non-array are refused.
    it.each([
      ['51 tenants', Array.from({ length: 51 }, (_v, i) => `t${i}`)],
      ['a duplicate', ['t1', 't1']],
      ['an empty list', []],
      ['a non-array', 't1']
    ])('refuses %s', async (_name, tenantIds) => {
      const { service, repo } = setup()

      await expect(
        codeOf(service.listWorkspacesAcrossTenants({ tenantIds } as never, PLATFORM))
      ).resolves.toBe(AUTH_ERROR_CODES.VALIDATION)
      expect(repo.listAcrossTenants).not.toHaveBeenCalled()
    })

    // Scenario: the host returns a row of a tenant not asked for. Expected: auth.internal.
    it('answers internal for a row outside the tenants asked for', async () => {
      const { service } = setup()

      await expect(
        codeOf(service.listWorkspacesAcrossTenants({ tenantIds: ['t9'] }, PLATFORM))
      ).resolves.toBe(AUTH_ERROR_CODES.INTERNAL)
    })

    // Scenario: counting, and a bad tenant total. Expected: the counts plus the tenants; internal.
    it('counts across tenants and refuses a bad tenant total', async () => {
      const { service } = setup()
      const bad = setup({
        repo: { countAcrossTenants: jest.fn().mockResolvedValue({ ...COUNTS, tenants: -1 }) }
      }).service
      const none = setup({
        repo: { countAcrossTenants: jest.fn().mockResolvedValue(null) }
      }).service

      await expect(service.countWorkspacesAcrossTenants(PLATFORM)).resolves.toEqual({
        ...COUNTS,
        tenants: 2
      })
      await expect(codeOf(bad.countWorkspacesAcrossTenants(PLATFORM))).resolves.toBe(
        AUTH_ERROR_CODES.INTERNAL
      )
      await expect(codeOf(none.countWorkspacesAcrossTenants(PLATFORM))).resolves.toBe(
        AUTH_ERROR_CODES.INTERNAL
      )
    })

    // Scenario: missing methods. Expected: feature_not_configured.
    it('answers feature_not_configured without the methods', async () => {
      const { service } = setup({
        repo: { listAcrossTenants: undefined, countAcrossTenants: undefined }
      })

      await expect(codeOf(service.listWorkspacesAcrossTenants({}, PLATFORM))).resolves.toBe(
        AUTH_ERROR_CODES.FEATURE_NOT_CONFIGURED
      )
      await expect(codeOf(service.countWorkspacesAcrossTenants(PLATFORM))).resolves.toBe(
        AUTH_ERROR_CODES.FEATURE_NOT_CONFIGURED
      )
    })
  })

  describe('getWorkspace', () => {
    const ref = { tenantId: 't1', workspaceId: 'w1' }

    // Scenario: an existing workspace. Expected: the summary, read through `list` with the id and limit 1.
    it('reads one workspace through the list', async () => {
      const { service, repo } = setup()

      const found = await service.getWorkspace(ref, DASH)

      expect(found.id).toBe('w1')
      expect(repo.list).toHaveBeenCalledWith({
        tenantId: 't1',
        workspaceId: 'w1',
        ownerRole: 'OWNER',
        limit: 1
      })
    })

    // Scenario: nothing found, a row of another tenant, a row with another id. Expected: not found, alike.
    it.each([
      ['an empty page', { items: [], nextCursor: null }],
      [
        'a row of another tenant',
        { items: [{ ...ROW, workspace: { ...WORKSPACE, tenantId: 't2' } }], nextCursor: null }
      ],
      [
        'a row of another workspace',
        { items: [{ ...ROW, workspace: { ...WORKSPACE, id: 'w2' } }], nextCursor: null }
      ]
    ])('answers not found for %s', async (_name, answer) => {
      const { service } = setup({ repo: { list: jest.fn().mockResolvedValue(answer) } })

      await expect(codeOf(service.getWorkspace(ref, DASH))).resolves.toBe(
        AUTH_ERROR_CODES.WORKSPACE_NOT_FOUND
      )
    })

    // Scenario: a malformed ref, a foreign actor. Expected: validation; forbidden.
    it('refuses a malformed reference and a foreign actor', async () => {
      const { service } = setup()

      await expect(codeOf(service.getWorkspace({ tenantId: 't1' } as never, DASH))).resolves.toBe(
        AUTH_ERROR_CODES.VALIDATION
      )
      await expect(codeOf(service.getWorkspace(null as never, DASH))).resolves.toBe(
        AUTH_ERROR_CODES.VALIDATION
      )
      await expect(codeOf(service.getWorkspace({ ...ref, tenantId: 't2' }, DASH))).resolves.toBe(
        AUTH_ERROR_CODES.FORBIDDEN
      )
    })
  })

  describe('listMembers and listPendingInvitations', () => {
    const ref = { tenantId: 't1', workspaceId: 'w1' }

    // Scenario: members of a workspace of any status. Expected: the member service is asked with the page.
    it('lists members with an explicit limit', async () => {
      const { service, members } = setup()

      await service.listMembers(ref, DASH, { cursor: 'c', limit: 10 })
      await service.listMembers(ref, DASH)

      expect(members.listMembers).toHaveBeenNthCalledWith(1, ref, { cursor: 'c', limit: 10 })
      expect(members.listMembers).toHaveBeenNthCalledWith(2, ref, { limit: 25 })
    })

    // Scenario: invitations. Expected: the invitation service is asked with the page.
    it('lists pending invitations with an explicit limit', async () => {
      const { service, invitations } = setup()

      await service.listPendingInvitations(ref, DASH, { limit: 7 })

      expect((invitations as { list: jest.Mock }).list).toHaveBeenCalledWith(ref, { limit: 7 })
    })

    // Scenario: a missing or foreign workspace. Expected: not found, nothing listed.
    it.each([
      ['missing', null],
      ['of another tenant', { ...WORKSPACE, tenantId: 't2' }]
    ])('answers not found for a %s workspace', async (_name, found) => {
      const { service, members } = setup({ repo: { findById: jest.fn().mockResolvedValue(found) } })

      await expect(codeOf(service.listMembers(ref, DASH))).resolves.toBe(
        AUTH_ERROR_CODES.WORKSPACE_NOT_FOUND
      )
      await expect(codeOf(service.listPendingInvitations(ref, DASH))).resolves.toBe(
        AUTH_ERROR_CODES.WORKSPACE_NOT_FOUND
      )
      expect(members.listMembers).not.toHaveBeenCalled()
    })

    // Scenario: page bounds and shape. Expected: validation.
    it.each([
      ['a limit of 101', { limit: 101 }],
      ['a limit of 0', { limit: 0 }],
      ['a long cursor', { cursor: 'x'.repeat(4097) }],
      ['a non-object page', 5]
    ])('refuses %s', async (_name, page) => {
      const { service } = setup()

      await expect(codeOf(service.listMembers(ref, DASH, page as never))).resolves.toBe(
        AUTH_ERROR_CODES.VALIDATION
      )
      await expect(codeOf(service.listPendingInvitations(ref, DASH, page as never))).resolves.toBe(
        AUTH_ERROR_CODES.VALIDATION
      )
    })

    // Scenario: a page with only a cursor, and a reference with only a workspace. Expected: accepted with the
    // default limit; validation.
    it('reads a cursor alone and refuses a reference without a tenant', async () => {
      const { service, members } = setup()

      await service.listMembers(ref, DASH, { cursor: 'c' })

      expect(members.listMembers).toHaveBeenCalledWith(ref, { cursor: 'c', limit: 25 })
      await expect(codeOf(service.listMembers({ workspaceId: 'w1' } as never, DASH))).resolves.toBe(
        AUTH_ERROR_CODES.VALIDATION
      )
    })

    // Scenario: a foreign actor. Expected: forbidden.
    it('refuses a foreign actor', async () => {
      const { service } = setup()

      await expect(codeOf(service.listMembers({ ...ref, tenantId: 't2' }, DASH))).resolves.toBe(
        AUTH_ERROR_CODES.FORBIDDEN
      )
    })

    // Scenario: invitations not mounted. Expected: feature_not_configured.
    it('answers feature_not_configured without invitations', async () => {
      const { service } = setup({ invitations: false })

      await expect(codeOf(service.listPendingInvitations(ref, DASH))).resolves.toBe(
        AUTH_ERROR_CODES.FEATURE_NOT_CONFIGURED
      )
    })
  })
})
