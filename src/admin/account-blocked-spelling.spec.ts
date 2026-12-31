/**
 * @fileoverview The administrative writes against a directory that compares statuses exactly: the
 * suspended spelling this module writes counts as blocked, so a tenant keeps its last administrator.
 *
 * @layer Test
 */

import { AuthException } from '@bymax-one/nest-auth'
import type { IUserDirectoryRepository } from '@bymax-one/nest-auth'

import { AccountActions } from './account-actions'
import { AccountDeletionActions } from './account-deletion-actions'
import { AdminAuditRunner } from './admin-audit-runner'

const HIERARCHY = { SUPER: ['OWNER', 'MEMBER'], OWNER: ['MEMBER'], MEMBER: [] }
const PLATFORM = { plane: 'platform', userId: 'p1', role: 'SUPER' } as const
const REF = { tenantId: 't1', userId: 'u1' }
const STATUSES = { active: 'active', suspended: 'suspended' }
const HMAC_KEY = 'k'.repeat(64)

/** The library defaults: the entries differ in case from the status this module writes. */
const DEFAULT_BLOCKED = ['BANNED', 'INACTIVE', 'SUSPENDED']

const row = (over: Record<string, unknown> = {}): Record<string, unknown> => ({
  id: 'u1',
  tenantId: 't1',
  email: 'ann@example.com',
  name: 'Ann',
  role: 'OWNER',
  status: 'active',
  emailVerified: true,
  mfaEnabled: false,
  oauthProvider: null,
  lastLoginAt: null,
  createdAt: '2026-01-01T00:00:00.000Z',
  mfaSecret: null,
  mfaRecoveryCodes: [],
  ...over
})

type Guarded = 'updateStatusGuarded' | 'updateRole' | 'deleteGuarded'

/** The directory with its guarded writes as mocks that keep the port's own signatures. */
type ExactDirectory = IUserDirectoryRepository & {
  [K in Guarded]: jest.MockedFunction<NonNullable<IUserDirectoryRepository[K]>>
}

/** Another holder of the protected role, stored the way this module suspends an account. */
const OTHER = { id: 'o2', role: 'OWNER', status: 'suspended' }

/**
 * A directory whose last-holder rule matches the status by exact case, as a host that ignores the
 * documented rule would. `other` is the only other account of the tenant.
 */
function exactDirectory(): ExactDirectory {
  const otherHolds = (blocked: readonly string[] | undefined): boolean =>
    blocked?.includes(OTHER.status) !== true
  return {
    count: async () => ({ total: 0, byStatus: {}, byRole: {}, emailUnverified: 0, mfaEnabled: 0 }),
    // The service's own pre-check reads this page; it shows another holder not blocked, as a page read just
    // before a concurrent suspension would, so the guarded removal is what decides.
    list: async () => ({
      items: [row({ id: 'o2', status: 'pending' }) as never],
      nextCursor: null
    }),
    updateStatusGuarded: jest.fn(async (p) =>
      p.blockedStatuses?.includes(p.status) === true && !otherHolds(p.blockedStatuses)
        ? 'last_admin'
        : 'ok'
    ),
    updateRole: jest.fn(async (p) => (otherHolds(p.blockedStatuses) ? 'ok' : 'last_admin')),
    deleteGuarded: jest.fn(async (p) => (otherHolds(p.blockedStatuses) ? 'ok' : 'last_admin'))
  }
}

const ENUM_VALUES = ['ACTIVE', 'SUSPENDED', 'BANNED', 'INACTIVE']

/** A directory over an enum column: any status outside the enum is a database error, as `NOT IN` is. */
function enumDirectory(): ExactDirectory {
  const check = (blocked: readonly string[] | undefined): void => {
    for (const value of blocked ?? []) {
      if (!ENUM_VALUES.includes(value)) throw new Error(`invalid input value for enum: ${value}`)
    }
  }
  return {
    ...exactDirectory(),
    updateStatusGuarded: jest.fn(async (p) => (check(p.blockedStatuses), 'ok' as const)),
    updateRole: jest.fn(async (p) => (check(p.blockedStatuses), 'ok' as const)),
    deleteGuarded: jest.fn(async (p) => (check(p.blockedStatuses), 'ok' as const))
  }
}

function actionsOver(
  directory: IUserDirectoryRepository,
  blockedStatuses: string[],
  rowOver: Record<string, unknown> = {}
) {
  const options = { roles: { hierarchy: HIERARCHY }, blockedStatuses, hmacKey: HMAC_KEY } as never
  const users = { findById: jest.fn().mockResolvedValue(row(rowOver)) } as never
  const runner = new AdminAuditRunner({ onAdminAction: () => undefined })
  const settled = { invalidate: jest.fn().mockResolvedValue(undefined) }
  const account = new AccountActions(
    runner,
    {
      getAccountLockoutSeconds: jest.fn().mockResolvedValue(0),
      revokeAllSessions: jest.fn()
    } as never,
    { ...settled, invalidateAccessTokens: jest.fn().mockResolvedValue(undefined) } as never,
    options,
    users,
    STATUSES,
    'OWNER',
    directory
  )
  const deletion = new AccountDeletionActions(
    runner,
    {
      revokeSessions: jest.fn().mockResolvedValue(() => Promise.resolve()),
      logDeleted: jest.fn(),
      withdrawInvitation: jest.fn().mockResolvedValue(undefined)
    } as never,
    settled as never,
    jest.fn().mockResolvedValue(undefined) as never,
    options,
    users,
    'OWNER',
    STATUSES,
    {} as never,
    undefined,
    undefined,
    directory
  )
  return { account, deletion }
}

async function codeOf(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise
  } catch (error) {
    const response = error instanceof AuthException ? error.getResponse() : undefined
    return (response as { error?: { code?: string } } | undefined)?.error?.code
  }
  return undefined
}

describe('administrative writes over a directory that compares statuses exactly', () => {
  // Scenario: the other holder is stored `'suspended'`, the list has `'SUSPENDED'` (the defaults).
  // Expected: the only active holder is refused for a suspension, a role change and a removal.
  it.each([
    ['suspension', (a: ReturnType<typeof actionsOver>) => a.account.suspend(REF, PLATFORM, {})],
    [
      'role change',
      (a: ReturnType<typeof actionsOver>) => a.account.changeRole(REF, PLATFORM, { role: 'MEMBER' })
    ],
    ['removal', (a: ReturnType<typeof actionsOver>) => a.deletion.deleteUser(REF, PLATFORM)]
  ])('refuses the %s of the only active holder of the protected role', async (_name, run) => {
    const actions = actionsOver(exactDirectory(), DEFAULT_BLOCKED)

    expect(await codeOf(run(actions))).toBe('auth.last_admin')
  })

  // Scenario: the list already holds the spelling this module writes. Expected: it is passed unchanged.
  it('passes the list unchanged when it already holds the suspended spelling', async () => {
    const directory = exactDirectory()
    await actionsOver(directory, ['suspended'])
      .account.suspend(REF, PLATFORM, {})
      .catch(() => undefined)

    expect(directory.updateStatusGuarded).toHaveBeenCalledWith(
      expect.objectContaining({ blockedStatuses: ['suspended'] })
    )
  })

  // Scenario: the list lacks the spelling. Expected: the directory receives it after the configured entries,
  // for each of the three guarded writes.
  it('adds the suspended spelling after the configured entries on each guarded write', async () => {
    const directory = exactDirectory()
    const actions = actionsOver(directory, DEFAULT_BLOCKED)
    await actions.account.suspend(REF, PLATFORM, {}).catch(() => undefined)
    await actions.account.changeRole(REF, PLATFORM, { role: 'MEMBER' }).catch(() => undefined)
    await actions.deletion.deleteUser(REF, PLATFORM).catch(() => undefined)
    const wanted = [...DEFAULT_BLOCKED, 'suspended']

    expect(directory.updateStatusGuarded).toHaveBeenCalledWith(
      expect.objectContaining({ blockedStatuses: wanted })
    )
    expect(directory.updateRole).toHaveBeenCalledWith(
      expect.objectContaining({ blockedStatuses: wanted })
    )
    expect(directory.deleteGuarded).toHaveBeenCalledWith(
      expect.objectContaining({ blockedStatuses: wanted })
    )
  })

  // Scenario: an upper-case enum column, the default options, a row stored 'ACTIVE'. Expected: the list the
  // directory receives is the configured one, so the enum accepts it and the write completes.
  it.each([
    [
      'role change',
      (a: ReturnType<typeof actionsOver>) => a.account.changeRole(REF, PLATFORM, { role: 'MEMBER' })
    ],
    ['removal', (a: ReturnType<typeof actionsOver>) => a.deletion.deleteUser(REF, PLATFORM)]
  ])('completes the %s over an enum column holding the row as ACTIVE', async (_name, run) => {
    const directory = enumDirectory()
    const actions = actionsOver(directory, DEFAULT_BLOCKED, { status: 'ACTIVE' })

    await expect(run(actions).then(() => 'completed')).resolves.toBe('completed')
  })

  // Scenario: a row in a status that is neither of this module's spellings. Expected: the list passes unchanged.
  it('passes the configured list unchanged for a row in a third status', async () => {
    const directory = exactDirectory()
    await actionsOver(directory, DEFAULT_BLOCKED, { status: 'pending' })
      .account.changeRole(REF, PLATFORM, { role: 'MEMBER' })
      .catch(() => undefined)

    expect(directory.updateRole).toHaveBeenCalledWith(
      expect.objectContaining({ blockedStatuses: DEFAULT_BLOCKED })
    )
  })

  // Scenario: the row holds exactly the suspended spelling this module writes. Expected: the directory
  // receives the configured list plus that spelling, for the role change and for the removal.
  it('appends the suspended spelling for a row holding exactly that spelling', async () => {
    const directory = exactDirectory()
    const actions = actionsOver(directory, DEFAULT_BLOCKED, { status: 'suspended' })
    await actions.account.changeRole(REF, PLATFORM, { role: 'MEMBER' }).catch(() => undefined)
    await actions.deletion.deleteUser(REF, PLATFORM).catch(() => undefined)
    const wanted = [...DEFAULT_BLOCKED, 'suspended']

    expect(directory.updateRole).toHaveBeenCalledWith(
      expect.objectContaining({ blockedStatuses: wanted })
    )
    expect(directory.deleteGuarded).toHaveBeenCalledWith(
      expect.objectContaining({ blockedStatuses: wanted })
    )
  })
})
