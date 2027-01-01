/**
 * @fileoverview `AuthAccountAdminService`: who may read, what each read validates, what it returns and
 * that nothing replayable leaves it.
 *
 * @layer Test
 */

import { AUTH_ERROR_CODES, AuthException } from '@bymax-one/nest-auth'
import type { AdminAuditEvent, IUserDirectoryRepository } from '@bymax-one/nest-auth'

import { AuthAccountAdminService } from './account-admin.service'
import { AdminAuditRunner } from './admin-audit-runner'

const DASH = { plane: 'dashboard', userId: 'a1', role: 'ADMIN', tenantId: 't1' } as const
const PLATFORM = { plane: 'platform', userId: 'p1', role: 'SUPER' } as const
const STATUSES = { active: 'active', suspended: 'suspended' }
const ROW = {
  id: 'u1',
  tenantId: 't1',
  email: 'ann@example.com',
  name: 'Ann',
  role: 'MEMBER',
  status: 'active',
  emailVerified: true,
  mfaEnabled: false,
  oauthProvider: null,
  lastLoginAt: null,
  createdAt: '2026-01-01T00:00:00.000Z',
  passwordHash: 'hash',
  mfaSecret: 'secret'
}
const COUNTS = {
  total: 1,
  byStatus: { active: 1 },
  byRole: { MEMBER: 1 },
  emailUnverified: 0,
  mfaEnabled: 0
}

interface Setup {
  directory?: Partial<IUserDirectoryRepository> | null
  sessionsEnabled?: boolean
  workspaces?: boolean
  hook?: boolean
  lockout?: number
  blocked?: string[]
  found?: unknown
}

/** Fresh session-store double per call, so call counts never leak between tests. */
const sessionsDouble = () => ({
  listSessions: jest.fn().mockResolvedValue([
    {
      id: 's1',
      sessionHash: 'HASH',
      device: 'Firefox',
      ip: '203.0.113.7',
      isCurrent: false,
      createdAt: Date.UTC(2026, 0, 1),
      lastActivityAt: Date.UTC(2026, 0, 2)
    }
  ])
})

/** Fresh membership-service double per call, so call counts never leak between tests. */
const membershipsDouble = () => ({
  listMine: jest.fn().mockResolvedValue({
    items: [
      {
        workspaceId: 'w1',
        role: 'OWNER',
        status: 'active',
        workspace: { name: 'Acme', status: 'active' }
      },
      {
        workspaceId: 'w2',
        role: 'MEMBER',
        status: 'suspended',
        workspace: { name: 'Gone', status: 'active' }
      },
      {
        workspaceId: 'w3',
        role: 'MEMBER',
        status: 'active',
        workspace: { name: 'Off', status: 'archived' }
      }
    ],
    nextCursor: null
  }),
  listSoleOwnedWorkspaces: jest.fn().mockResolvedValue({
    items: [{ id: 'w1', name: 'Acme', status: 'active' }],
    nextCursor: null
  })
})

/** The action classes as doubles that answer with the fixture row. */
function actionDoubles() {
  return {
    actions: {
      suspend: jest.fn().mockResolvedValue(ROW),
      reactivate: jest.fn().mockResolvedValue(ROW),
      changeRole: jest.fn().mockResolvedValue(ROW)
    },
    sessionActions: {
      unlock: jest.fn().mockResolvedValue(ROW),
      revokeAll: jest.fn().mockResolvedValue(ROW),
      revokeOne: jest.fn().mockResolvedValue(ROW)
    },
    securityActions: {
      resetMfa: jest.fn().mockResolvedValue(ROW),
      requireReverification: jest.fn().mockResolvedValue(ROW),
      resendVerification: jest.fn().mockResolvedValue(ROW)
    },
    deletionActions: { deleteUser: jest.fn().mockResolvedValue(undefined) }
  }
}

function optionsFor(setup: Setup) {
  return {
    roles: { hierarchy: { OWNER: ['MEMBER'], MEMBER: [] } },
    blockedStatuses: setup.blocked ?? ['SUSPENDED'],
    sessions: { enabled: setup.sessionsEnabled ?? true },
    ...(setup.workspaces === false ? {} : { workspaces: {} })
  }
}

function build(setup: Setup = {}) {
  const events: AdminAuditEvent[] = []
  const runner = new AdminAuditRunner(
    setup.hook === false ? {} : { onAdminAction: (e: AdminAuditEvent): void => void events.push(e) }
  )
  const directory =
    setup.directory === null
      ? undefined
      : ({
          list: jest.fn().mockResolvedValue({ items: [ROW], nextCursor: 'next' }),
          count: jest.fn().mockResolvedValue(COUNTS),
          deleteGuarded: jest.fn(),
          ...setup.directory
        } as IUserDirectoryRepository)
  const auth = { getAccountLockoutSeconds: jest.fn().mockResolvedValue(setup.lockout ?? 0) }
  const sessions = sessionsDouble()
  const memberships = membershipsDouble()
  const users = {
    findById: jest.fn().mockResolvedValue(setup.found === undefined ? ROW : setup.found),
    delete: jest.fn()
  }
  const options = optionsFor(setup)
  const doubles = actionDoubles()
  const service = new AuthAccountAdminService(
    runner,
    auth as never,
    sessions as never,
    options as never,
    users as never,
    STATUSES,
    doubles.actions as never,
    doubles.sessionActions as never,
    doubles.securityActions as never,
    doubles.deletionActions as never,
    directory,
    setup.workspaces === false ? undefined : (memberships as never)
  )
  return {
    service,
    ...doubles,
    events,
    directory,
    auth,
    sessions,
    memberships,
    users,
    options
  }
}

async function codeOf(call: Promise<unknown>): Promise<unknown> {
  const error: unknown = await call.catch((e: unknown) => e)
  return error instanceof AuthException
    ? (error.getResponse() as { error: { code: string } }).error.code
    : error
}

describe('AuthAccountAdminService construction and config', () => {
  // Scenario: a suspended status the sign-in gate does not block. Expected: the service refuses to be built.
  it('fails at boot when the suspended status is not blocked', () => {
    expect(() => build({ blocked: ['BANNED'] })).toThrow(/blockedStatuses/)
  })

  // Scenario: a fully wired deployment, and a bare one. Expected: the report names what each can do.
  it.each([
    [
      {},
      {
        isDirectoryConfigured: true,
        isSessionsEnabled: true,
        isWorkspacesEnabled: true,
        isAccountDeletionConfigured: true
      }
    ],
    [
      { directory: null, sessionsEnabled: false, workspaces: false },
      {
        isDirectoryConfigured: false,
        isSessionsEnabled: false,
        isWorkspacesEnabled: false,
        isAccountDeletionConfigured: false
      }
    ]
  ])('describes the deployment %#', (setup, expected) => {
    expect(build(setup).service.describeConfig()).toEqual({
      ...expected,
      maxPageSize: 100,
      defaultPageSize: 25,
      statuses: STATUSES,
      roles: ['OWNER', 'MEMBER']
    })
  })
})

describe('AuthAccountAdminService.listUsers', () => {
  // Scenario: a dashboard admin of the tenant, an account locked out. Expected: the page carries the lockout and no credential.
  it('lists the tenant with each row annotated and nothing replayable', async () => {
    const { service, directory, auth } = build({ lockout: 90 })

    const page = await service.listUsers({ tenantId: 't1', limit: 10 }, DASH)

    expect(directory?.list).toHaveBeenCalledWith({ tenantId: 't1', limit: 10 })
    expect(auth.getAccountLockoutSeconds).toHaveBeenCalledWith('ann@example.com', 't1')
    expect(page.nextCursor).toBe('next')
    expect(page.items[0]).toMatchObject({
      id: 'u1',
      lockout: { isLocked: true, retryAfterSeconds: 90 }
    })
    expect(JSON.stringify(page)).not.toMatch(/hash|secret/)
  })

  // Scenario: the first lockout read stays open. Expected: the other rows' reads have started, so a page does
  // not wait for its rows one after another, and the rows keep the directory's order.
  it('reads the lockouts of a page together and keeps the order', async () => {
    const other = { ...ROW, id: 'u2', email: 'bob@example.com' }
    const { service, auth } = build({
      directory: {
        list: jest
          .fn()
          .mockResolvedValue({ items: [ROW, other, { ...ROW, id: 'u3' }], nextCursor: null })
      }
    })
    let release: () => void = () => undefined
    auth.getAccountLockoutSeconds.mockReset()
    auth.getAccountLockoutSeconds
      .mockImplementationOnce(() => new Promise<number>((resolve) => (release = () => resolve(0))))
      .mockResolvedValue(0)

    const page = service.listUsers({ tenantId: 't1', limit: 10 }, DASH)
    await new Promise((resolve) => setImmediate(resolve))

    expect(auth.getAccountLockoutSeconds).toHaveBeenCalledTimes(3)
    release()
    expect((await page).items.map((item) => item.id)).toEqual(['u1', 'u2', 'u3'])
  })

  // Scenario: two lockout reads of one page fail. Expected: the page fails with the error of the first row in order, and the
  // later failure is held rather than left unhandled.
  it('fails a page with the error of its first failing row', async () => {
    const { service, auth } = build({
      directory: {
        list: jest.fn().mockResolvedValue({
          items: [ROW, { ...ROW, id: 'u2' }, { ...ROW, id: 'u3' }],
          nextCursor: null
        })
      }
    })
    auth.getAccountLockoutSeconds.mockReset()
    auth.getAccountLockoutSeconds
      .mockResolvedValueOnce(0)
      .mockRejectedValueOnce(new Error('first'))
      .mockRejectedValueOnce(new Error('second'))

    await expect(service.listUsers({ tenantId: 't1', limit: 10 }, DASH)).rejects.toThrow('first')
  })

  // Scenario: a platform admin names a tenant. Expected: allowed.
  it('lets a platform admin read any tenant', async () => {
    const { service } = build()
    await expect(service.listUsers({ tenantId: 't1' }, PLATFORM)).resolves.toMatchObject({
      items: [{ id: 'u1' }]
    })
  })

  // Scenario: a dashboard admin of another tenant, a bad actor, a bad parameter. Expected: refused before any port call.
  it.each([
    ['another tenant', { tenantId: 't1' }, { ...DASH, tenantId: 't2' }, AUTH_ERROR_CODES.FORBIDDEN],
    ['no actor', { tenantId: 't1' }, undefined, AUTH_ERROR_CODES.VALIDATION],
    ['no tenant', {}, DASH, AUTH_ERROR_CODES.VALIDATION],
    ['an oversize page', { tenantId: 't1', limit: 101 }, DASH, AUTH_ERROR_CODES.VALIDATION]
  ])('refuses %s without reading the directory', async (_name, params, actor, code) => {
    const { service, directory } = build()

    expect(await codeOf(service.listUsers(params as never, actor as never))).toBe(code)
    expect(directory?.list).not.toHaveBeenCalled()
  })

  // Scenario: no directory repository. Expected: 501.
  it('answers feature_not_configured without a directory', async () => {
    const { service } = build({ directory: null })
    expect(await codeOf(service.listUsers({ tenantId: 't1' }, DASH))).toBe(
      AUTH_ERROR_CODES.FEATURE_NOT_CONFIGURED
    )
  })

  // Scenario: the repository answers with a row of another tenant. Expected: auth.internal, never the row.
  it('refuses a row of another tenant', async () => {
    const { service } = build({
      directory: {
        list: jest.fn().mockResolvedValue({ items: [{ ...ROW, tenantId: 't2' }], nextCursor: null })
      }
    })
    expect(await codeOf(service.listUsers({ tenantId: 't1' }, DASH))).toBe(
      AUTH_ERROR_CODES.INTERNAL
    )
  })
})

describe('AuthAccountAdminService list projection', () => {
  // Scenario: the repository's row carries a credential field and an unknown one. Expected: the page keeps the safe fields only.
  it('returns no field outside the safe projection', async () => {
    const wide = { ...ROW, refreshToken: 'r', extra: { a: 1 } }
    const { service } = build({
      directory: { list: jest.fn().mockResolvedValue({ items: [wide], nextCursor: null }) }
    })

    const page = await service.listUsers({ tenantId: 't1' }, DASH)

    expect(Object.keys(page.items[0] ?? {}).sort()).toEqual(
      [
        'id',
        'tenantId',
        'email',
        'name',
        'role',
        'status',
        'emailVerified',
        'mfaEnabled',
        'oauthProvider',
        'lastLoginAt',
        'createdAt',
        'isBlocked',
        'lockout'
      ].sort()
    )
    expect(JSON.stringify(page)).not.toMatch(/hash|secret|refreshToken|extra/)
  })
})

describe('AuthAccountAdminService.countUsers', () => {
  // Scenario: a scoped count with a filter. Expected: the port gets the tenant and the filter, the counts return.
  it('counts one tenant', async () => {
    const { service, directory } = build()

    await expect(service.countUsers({ tenantId: 't1', query: 'ann' }, DASH)).resolves.toEqual(
      COUNTS
    )
    expect(directory?.count).toHaveBeenCalledWith({ tenantId: 't1', query: 'ann' })
  })

  it.each([['another tenant', { ...DASH, tenantId: 't2' }, AUTH_ERROR_CODES.FORBIDDEN]])(
    'refuses %s',
    async (_name, actor, code) => {
      const { service, directory } = build()
      expect(await codeOf(service.countUsers({ tenantId: 't1' }, actor))).toBe(code)
      expect(directory?.count).not.toHaveBeenCalled()
    }
  )

  it('answers feature_not_configured without a directory', async () => {
    expect(
      await codeOf(build({ directory: null }).service.countUsers({ tenantId: 't1' }, DASH))
    ).toBe(AUTH_ERROR_CODES.FEATURE_NOT_CONFIGURED)
  })
})

describe('AuthAccountAdminService parameters', () => {
  // Scenario: no filter, and a call with no parameters at all. Expected: the port gets only the tenant; no parameters is validation.
  it('counts without a filter and refuses a missing parameter object', async () => {
    const { service, directory } = build()

    await service.countUsers({ tenantId: 't1' }, DASH)

    expect(directory?.count).toHaveBeenCalledWith({ tenantId: 't1' })
    expect(await codeOf(service.countUsers(null as never, DASH))).toBe(AUTH_ERROR_CODES.VALIDATION)
  })
})

describe('AuthAccountAdminService across tenants', () => {
  const across = {
    listAcrossTenants: jest.fn().mockResolvedValue({ items: [ROW], nextCursor: null }),
    countAcrossTenants: jest.fn().mockResolvedValue({ ...COUNTS, tenants: 2 })
  }

  // Scenario: a platform admin. Expected: rows of any tenant, the tenants narrowing passed on.
  it('lists and counts for a platform admin', async () => {
    const { service } = build({ directory: across })

    const page = await service.listUsersAcrossTenants({ tenantIds: ['t1'] }, PLATFORM)
    const counts = await service.countUsersAcrossTenants({}, PLATFORM)

    expect(across.listAcrossTenants).toHaveBeenCalledWith({ tenantIds: ['t1'], limit: 25 })
    expect(page.items).toHaveLength(1)
    expect(counts).toEqual({ ...COUNTS, tenants: 2 })
  })

  // Scenario: a platform count with a text filter, and a platform list with no narrowing. Expected: each reaches the port as written.
  it('passes the filter of a platform count and omits an absent narrowing', async () => {
    const { service } = build({ directory: across })
    across.listAcrossTenants.mockClear()
    across.countAcrossTenants.mockClear()

    await service.countUsersAcrossTenants({ query: 'ann' }, PLATFORM)
    await service.listUsersAcrossTenants({}, PLATFORM)

    expect(across.countAcrossTenants).toHaveBeenCalledWith({ query: 'ann' })
    expect(across.listAcrossTenants).toHaveBeenCalledWith({ limit: 25 })
  })

  // Scenario: a platform list narrowed to t1 whose repository also answers a row of t2. Expected: auth.internal, never the row.
  it('refuses a row outside the tenants a platform list was narrowed to', async () => {
    const { service } = build({
      directory: {
        listAcrossTenants: jest.fn().mockResolvedValue({
          items: [ROW, { ...ROW, id: 'u2', tenantId: 't2' }],
          nextCursor: null
        })
      }
    })
    expect(await codeOf(service.listUsersAcrossTenants({ tenantIds: ['t1'] }, PLATFORM))).toBe(
      AUTH_ERROR_CODES.INTERNAL
    )
  })

  // Scenario: a platform list narrowed to two tenants, rows of both. Expected: both rows are returned.
  it('accepts rows of every tenant a platform list was narrowed to', async () => {
    const { service } = build({
      directory: {
        listAcrossTenants: jest.fn().mockResolvedValue({
          items: [ROW, { ...ROW, id: 'u2', tenantId: 't2' }],
          nextCursor: null
        })
      }
    })
    const page = await service.listUsersAcrossTenants({ tenantIds: ['t1', 't2'] }, PLATFORM)
    expect(page.items.map((item) => item.tenantId)).toEqual(['t1', 't2'])
  })

  // Scenario: a dashboard admin. Expected: forbidden before the port.
  it('refuses a dashboard admin', async () => {
    const { service } = build({ directory: across })
    across.listAcrossTenants.mockClear()

    expect(await codeOf(service.listUsersAcrossTenants({}, DASH))).toBe(AUTH_ERROR_CODES.FORBIDDEN)
    expect(await codeOf(service.countUsersAcrossTenants({}, DASH))).toBe(AUTH_ERROR_CODES.FORBIDDEN)
    expect(across.listAcrossTenants).not.toHaveBeenCalled()
  })

  // Scenario: a directory without the optional methods. Expected: 501.
  it('answers feature_not_configured when the repository has no cross-tenant methods', async () => {
    const { service } = build()
    expect(await codeOf(service.listUsersAcrossTenants({}, PLATFORM))).toBe(
      AUTH_ERROR_CODES.FEATURE_NOT_CONFIGURED
    )
    expect(await codeOf(service.countUsersAcrossTenants({}, PLATFORM))).toBe(
      AUTH_ERROR_CODES.FEATURE_NOT_CONFIGURED
    )
  })

  // Scenario: params that are not an object, an array, null or nothing. Expected: auth.validation, and the
  // directory is never asked (a string would otherwise count every account).
  it.each(['alice', ['alice'], null, undefined])(
    'refuses the params %p of a cross-tenant count',
    async (params) => {
      const countAcrossTenants = jest.fn().mockResolvedValue({ tenants: 0 })
      const { service } = build({ directory: { countAcrossTenants } })
      expect(await codeOf(service.countUsersAcrossTenants(params as never, PLATFORM))).toBe(
        AUTH_ERROR_CODES.VALIDATION
      )
      expect(countAcrossTenants).not.toHaveBeenCalled()
    }
  )

  // Scenario: no directory at all, and a malformed tenant count. Expected: 501 and auth.internal.
  it('refuses no directory and a malformed tenants count', async () => {
    expect(
      await codeOf(build({ directory: null }).service.listUsersAcrossTenants({}, PLATFORM))
    ).toBe(AUTH_ERROR_CODES.FEATURE_NOT_CONFIGURED)
    const bad = { countAcrossTenants: jest.fn().mockResolvedValue({ ...COUNTS, tenants: -1 }) }
    expect(
      await codeOf(build({ directory: bad }).service.countUsersAcrossTenants({}, PLATFORM))
    ).toBe(AUTH_ERROR_CODES.INTERNAL)
  })

  // Scenario: too many tenants named. Expected: validation.
  it('refuses a tenant list over the bound', async () => {
    const { service } = build({ directory: across })
    const tenantIds = Array.from({ length: 51 }, (_, i) => `t${i}`)
    expect(await codeOf(service.listUsersAcrossTenants({ tenantIds }, PLATFORM))).toBe(
      AUTH_ERROR_CODES.VALIDATION
    )
  })
})

describe('AuthAccountAdminService.getUser', () => {
  // Scenario: a dashboard admin reads an account. Expected: the audit pair names the target with no address or IP, and the view has no hash.
  it('returns the account with masked sessions and workspaces, and audits the read', async () => {
    const { service, events, users } = build({ lockout: 0 })

    const detail = await service.getUser({ tenantId: 't1', userId: 'u1' }, DASH)

    expect(users.findById).toHaveBeenCalledWith({ id: 'u1', tenantId: 't1' })
    expect(detail.sessions).toEqual([
      {
        id: 's1',
        device: 'Firefox',
        ipMasked: '203.0.113.x',
        createdAt: '2026-01-01T00:00:00.000Z',
        lastActivityAt: '2026-01-02T00:00:00.000Z'
      }
    ])
    expect(detail.memberships).toEqual([
      { workspaceId: 'w1', workspaceName: 'Acme', role: 'OWNER', status: 'active' }
    ])
    expect(detail.soleOwnedWorkspaces).toEqual([{ id: 'w1', name: 'Acme', status: 'active' }])
    expect(events.map((e) => e.outcome)).toEqual(['requested', 'succeeded'])
    expect(events[0]).toMatchObject({
      action: 'auth.user.viewed',
      target: { type: 'user', id: 'u1', tenantId: 't1' }
    })
    expect(JSON.stringify(events)).not.toMatch(/example\.com|203\.0\.113/)
    expect(JSON.stringify(detail)).not.toMatch(/HASH|hash|secret/)
  })

  // Scenario: sessions and workspaces disabled. Expected: those parts are null and their services untouched.
  it('reports null where a feature is off', async () => {
    const { service, sessions } = build({ sessionsEnabled: false, workspaces: false })

    const detail = await service.getUser({ tenantId: 't1', userId: 'u1' }, DASH)

    expect(detail).toMatchObject({ sessions: null, memberships: null, soleOwnedWorkspaces: null })
    expect(sessions.listSessions).not.toHaveBeenCalled()
  })

  // Scenario: an account that is absent, or whose row names another id or another tenant. Expected: 404
  // auth.user_not_found, never auth.internal, because a host row outside the request is a row that is not there.
  it.each([
    ['absent', null],
    ['a row of another account', { ...ROW, id: 'u9' }],
    ['a row of another tenant', { ...ROW, tenantId: 't2' }]
  ])('answers user_not_found for %s', async (_name, found) => {
    const { service } = build({ found })
    expect(await codeOf(service.getUser({ tenantId: 't1', userId: 'u1' }, DASH))).toBe(
      AUTH_ERROR_CODES.USER_NOT_FOUND
    )
  })

  // Scenario: a caller of another tenant. Expected: forbidden, with no read and no audit.
  it('refuses another tenant before reading or auditing', async () => {
    const { service, users, events } = build()

    expect(
      await codeOf(service.getUser({ tenantId: 't1', userId: 'u1' }, { ...DASH, tenantId: 't2' }))
    ).toBe(AUTH_ERROR_CODES.FORBIDDEN)
    expect(users.findById).not.toHaveBeenCalled()
    expect(events).toEqual([])
  })

  // Scenario: a row whose tenantId getter throws. Expected: auth.internal, never the raw error.
  it('answers auth.internal for a row whose tenant cannot be read', async () => {
    const hostile = Object.defineProperty({ ...ROW }, 'tenantId', {
      get: () => {
        throw new Error('boom')
      }
    })
    const { service } = build({ found: hostile })
    expect(await codeOf(service.getUser({ tenantId: 't1', userId: 'u1' }, DASH))).toBe(
      AUTH_ERROR_CODES.INTERNAL
    )
  })

  // Scenario: no audit hook. Expected: the read fails closed and the account is not read.
  it('fails closed without an audit hook', async () => {
    const { service, users } = build({ hook: false })
    expect(await codeOf(service.getUser({ tenantId: 't1', userId: 'u1' }, DASH))).toBe(
      AUTH_ERROR_CODES.AUDIT_UNAVAILABLE
    )
    expect(users.findById).not.toHaveBeenCalled()
  })

  // Scenario: a malformed user id. Expected: validation.
  it('refuses a malformed user id', async () => {
    const { service } = build()
    expect(await codeOf(service.getUser({ tenantId: 't1', userId: '' }, DASH))).toBe(
      AUTH_ERROR_CODES.VALIDATION
    )
  })
})

/** One membership row of an active workspace, or of an inactive one. */
const member = (id: string, active = true) => ({
  workspaceId: id,
  role: 'MEMBER',
  status: active ? 'active' : 'suspended',
  workspace: { name: id, status: 'active' }
})

describe('AuthAccountAdminService memberships of an account', () => {
  const ref = { tenantId: 't1', userId: 'u1' }

  // Scenario: the first page holds only inactive memberships and names a cursor. Expected: the next page is read with it.
  it('follows the cursor past inactive memberships', async () => {
    const { service, memberships } = build()
    memberships.listMine
      .mockResolvedValueOnce({ items: [member('w1', false)], nextCursor: 'c1' })
      .mockResolvedValueOnce({ items: [member('w2')], nextCursor: null })

    const detail = await service.getUser(ref, DASH)

    expect(detail.memberships?.map((m) => m.workspaceId)).toEqual(['w2'])
    expect(memberships.listMine).toHaveBeenCalledTimes(2)
    expect(memberships.listMine).toHaveBeenNthCalledWith(1, 't1', 'u1', { limit: 100 })
    expect(memberships.listMine).toHaveBeenNthCalledWith(2, 't1', 'u1', {
      limit: 100,
      cursor: 'c1'
    })
    expect(memberships.listSoleOwnedWorkspaces).toHaveBeenCalledWith('t1', 'u1', { limit: 100 })
  })

  // Scenario: every page is inactive and names another. Expected: five pages are read and no more.
  it('stops after five pages', async () => {
    const { service, memberships } = build()
    let pages = 0
    memberships.listMine.mockImplementation(async () => {
      pages += 1
      if (pages > 10) throw new Error('the pages were read without a bound')
      return { items: [member('w1', false)], nextCursor: 'more' }
    })

    const detail = await service.getUser(ref, DASH)

    expect(detail.memberships).toEqual([])
    expect(memberships.listMine).toHaveBeenCalledTimes(5)
  })

  // Scenario: a page with 101 active memberships, and one with exactly 100. Expected: at most 100 come back from one read.
  it.each([[101], [100]])('returns at most 100 of %i active memberships in one read', async (n) => {
    const { service, memberships } = build()
    const items = Array.from({ length: n }, (_, i) => member(`w${i}`))
    memberships.listMine.mockResolvedValue({ items, nextCursor: 'more' })

    const detail = await service.getUser(ref, DASH)

    expect(detail.memberships).toHaveLength(100)
    expect(memberships.listMine).toHaveBeenCalledTimes(1)
  })

  // Scenario: a page with no cursor field at all. Expected: the read ends there.
  it('ends when the page names no cursor', async () => {
    const { service, memberships } = build()
    memberships.listMine.mockResolvedValue({ items: [member('w1')] })

    const detail = await service.getUser(ref, DASH)

    expect(detail.memberships).toHaveLength(1)
    expect(memberships.listMine).toHaveBeenCalledTimes(1)
  })

  // Scenario: workspaces switched off while a membership service exists. Expected: null, and nothing read.
  it('reports null workspaces when the option is off', async () => {
    const { service, memberships, options } = build()
    Reflect.deleteProperty(options, 'workspaces')

    const detail = await service.getUser(ref, DASH)

    expect(detail).toMatchObject({ memberships: null, soleOwnedWorkspaces: null })
    expect(memberships.listMine).not.toHaveBeenCalled()
  })
})

describe('AuthAccountAdminService edge answers', () => {
  // Scenario: a user repository that answers undefined, and a directory without deleteGuarded. Expected: 404, and deletion reported off.
  it('treats an undefined row as absent and reports deletion off without deleteGuarded', async () => {
    const { service, users, directory } = build()
    users.findById.mockResolvedValue(undefined)
    Reflect.deleteProperty(directory as object, 'deleteGuarded')

    expect(await codeOf(service.getUser({ tenantId: 't1', userId: 'u1' }, DASH))).toBe(
      AUTH_ERROR_CODES.USER_NOT_FOUND
    )
    expect(service.describeConfig().isAccountDeletionConfigured).toBe(false)
  })

  // Scenario: an account not locked out, and a count over zero tenants. Expected: unlocked with 0 seconds, and 0 accepted.
  it('reports no lockout at zero seconds and accepts zero tenants', async () => {
    const zero = { countAcrossTenants: jest.fn().mockResolvedValue({ ...COUNTS, tenants: 0 }) }
    const { service } = build({ directory: zero, lockout: 0 })

    const page = await service.listUsers({ tenantId: 't1' }, DASH)

    expect(page.items[0]?.lockout).toEqual({ isLocked: false, retryAfterSeconds: 0 })
    expect(await service.countUsersAcrossTenants({}, PLATFORM)).toMatchObject({ tenants: 0 })
  })

  // Scenario: a parameter that is a number. Expected: validation, for a count and for a read of one account.
  it('refuses a non-object parameter', async () => {
    const { service } = build()

    expect(await codeOf(service.countUsers(5 as never, DASH))).toBe(AUTH_ERROR_CODES.VALIDATION)
    expect(await codeOf(service.getUser(5 as never, DASH))).toBe(AUTH_ERROR_CODES.VALIDATION)
  })

  // Scenario: the three writes called on the service. Expected: each reaches its action with (ref, actor, input) and returns its answer.
  it('hands suspend, reactivate and role change to the actions with the same arguments', async () => {
    const { service, actions } = build()
    const ref = { tenantId: 't1', userId: 'u1' }

    expect(await service.suspendUser(ref, DASH, { reason: 'abuse' })).toBe(ROW)
    expect(await service.reactivateUser(ref, DASH)).toBe(ROW)
    expect(await service.changeUserRole(ref, DASH, { role: 'MEMBER' })).toBe(ROW)

    expect(actions.suspend).toHaveBeenCalledWith(ref, DASH, { reason: 'abuse' })
    expect(actions.reactivate).toHaveBeenCalledWith(ref, DASH)
    expect(actions.changeRole).toHaveBeenCalledWith(ref, DASH, { role: 'MEMBER' })
  })

  // Scenario: the six session and security actions called on the service. Expected: each reaches its action with the same arguments.
  it('hands the session and security actions their arguments unchanged', async () => {
    const { service, sessionActions, securityActions } = build()
    const ref = { tenantId: 't1', userId: 'u1' }
    const input = { sessionHash: 'a'.repeat(64) }

    expect(await service.unlockUser(ref, DASH)).toBe(ROW)
    expect(await service.revokeUserSessions(ref, DASH)).toBe(ROW)
    expect(await service.revokeUserSession(ref, DASH, input)).toBe(ROW)
    expect(await service.resetUserMfa(ref, DASH)).toBe(ROW)
    expect(await service.requireEmailReverification(ref, DASH, { send: true })).toBe(ROW)
    expect(await service.resendVerification(ref, DASH)).toBe(ROW)

    expect(sessionActions.unlock).toHaveBeenCalledWith(ref, DASH)
    expect(sessionActions.revokeAll).toHaveBeenCalledWith(ref, DASH)
    expect(sessionActions.revokeOne).toHaveBeenCalledWith(ref, DASH, input)
    expect(securityActions.resetMfa).toHaveBeenCalledWith(ref, DASH)
    expect(securityActions.requireReverification).toHaveBeenCalledWith(ref, DASH, { send: true })
    expect(securityActions.resendVerification).toHaveBeenCalledWith(ref, DASH)
  })

  // Scenario: deleteUser called on the service. Expected: it reaches the deletion action with the same arguments and answers nothing.
  it('hands deleteUser its arguments unchanged', async () => {
    const { service, deletionActions } = build()
    const ref = { tenantId: 't1', userId: 'u1' }

    expect(await service.deleteUser(ref, DASH)).toBeUndefined()
    expect(deletionActions.deleteUser).toHaveBeenCalledWith(ref, DASH)
  })
})
