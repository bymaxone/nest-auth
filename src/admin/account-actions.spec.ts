/**
 * @fileoverview `AccountActions`: the order of each write and its follow-up steps, what the actor may
 * do, and that two concurrent demotions never leave the tenant without an administrator.
 *
 * @layer Test
 */

import { AUTH_ERROR_CODES, AuthException, guardUserRepository } from '@bymax-one/nest-auth'
import type {
  AdminAuditEvent,
  IUserDirectoryRepository,
  UpdateUserRoleParams,
  UpdateUserStatusGuardedParams
} from '@bymax-one/nest-auth'
import { createInMemoryUserDirectoryStore } from '@bymax-one/nest-auth/testing'

import { AccountActions } from './account-actions'
import { AdminAuditRunner } from './admin-audit-runner'

const HIERARCHY = { OWNER: ['ADMIN', 'MEMBER'], ADMIN: ['MEMBER'], MEMBER: [] }
const DASH = { plane: 'dashboard', userId: 'a1', role: 'ADMIN', tenantId: 't1' } as const
const OWNER = { plane: 'dashboard', userId: 'o1', role: 'OWNER', tenantId: 't1' } as const
const PLATFORM = { plane: 'platform', userId: 'p1', role: 'SUPER' } as const
const REF = { tenantId: 't1', userId: 'u1' }

function row(over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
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
    ...over
  }
}

interface Setup {
  found?: Record<string, unknown> | null
  /** A method set to `undefined` is one the host's directory does not implement. */
  directory?:
    { [K in keyof IUserDirectoryRepository]?: IUserDirectoryRepository[K] | undefined } | null
  hook?: boolean
}

function build(setup: Setup = {}) {
  const events: AdminAuditEvent[] = []
  const calls: string[] = []
  const runner = new AdminAuditRunner(
    setup.hook === false ? {} : { onAdminAction: (e: AdminAuditEvent): void => void events.push(e) }
  )
  const directory =
    setup.directory === null
      ? undefined
      : ({
          updateRole: jest.fn().mockImplementation(() => (calls.push('write'), 'ok')),
          updateStatusGuarded: jest.fn().mockImplementation(() => (calls.push('write'), 'ok')),
          ...setup.directory
        } as IUserDirectoryRepository)
  const auth = {
    getAccountLockoutSeconds: jest.fn().mockResolvedValue(0),
    revokeAllSessions: jest.fn().mockImplementation(() => (calls.push('revoke'), Promise.resolve()))
  }
  const accountStatus = {
    invalidate: jest.fn().mockImplementation(() => (calls.push('invalidate'), Promise.resolve())),
    invalidateAccessTokens: jest
      .fn()
      .mockImplementation(() => (calls.push('bump'), Promise.resolve()))
  }
  const users = {
    findById: jest.fn().mockResolvedValue(setup.found === undefined ? row() : setup.found)
  }
  const actions = new AccountActions(
    runner,
    auth as never,
    accountStatus as never,
    { roles: { hierarchy: HIERARCHY }, blockedStatuses: ['BANNED'] } as never,
    users as never,
    { active: 'active', suspended: 'suspended' },
    'OWNER',
    directory
  )
  return { actions, events, calls, auth, accountStatus, users, directory }
}

async function code(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise
  } catch (error) {
    return error instanceof AuthException ? error.getResponse() : error
  }
  return undefined
}

function codeOf(response: unknown): unknown {
  return (response as { error?: { code?: string } } | undefined)?.error?.code
}

describe('suspend', () => {
  it('writes the status, then drops the cached status, then ends the sessions', async () => {
    const s = build()
    await s.actions.suspend(REF, DASH, { reason: 'abuse' })
    expect(s.calls).toEqual(['write', 'invalidate', 'revoke'])
    expect(s.auth.revokeAllSessions).toHaveBeenCalledWith({ userId: 'u1', tenantId: 't1' })
    expect(s.directory?.updateStatusGuarded).toHaveBeenCalledWith({
      tenantId: 't1',
      userId: 'u1',
      expectedStatus: 'active',
      expectedRole: 'MEMBER',
      status: 'suspended',
      protectedRole: 'OWNER',
      blockedStatuses: ['BANNED', 'suspended']
    })
  })

  it('audits requested and succeeded with the reason', async () => {
    const s = build()
    await s.actions.suspend(REF, DASH, { reason: 'abuse' })
    expect(s.events.map((e) => [e.action, e.outcome])).toEqual([
      ['auth.user.suspended', 'requested'],
      ['auth.user.suspended', 'succeeded']
    ])
    expect(s.events[0]?.details).toEqual({ reason: 'abuse' })
  })

  it('reports a failure after the write and leaves the write standing', async () => {
    const s = build()
    s.auth.revokeAllSessions.mockRejectedValue(new Error('redis down'))
    await expect(s.actions.suspend(REF, DASH)).rejects.toThrow('redis down')
    expect(s.directory?.updateStatusGuarded).toHaveBeenCalledTimes(1)
    expect(s.events.at(-1)?.outcome).toBe('failed')
  })

  it('refuses a dashboard actor that names itself before any port call', async () => {
    const s = build()
    const answer = await code(s.actions.suspend({ tenantId: 't1', userId: 'a1' }, DASH))
    expect(codeOf(answer)).toBe(AUTH_ERROR_CODES.FORBIDDEN)
    expect(s.users.findById).not.toHaveBeenCalled()
  })

  it('refuses a target whose role outranks the actor', async () => {
    const s = build({ found: row({ role: 'OWNER' }) })
    const answer = await code(s.actions.suspend(REF, DASH))
    expect(codeOf(answer)).toBe(AUTH_ERROR_CODES.INSUFFICIENT_ROLE)
    expect(s.directory?.updateStatusGuarded).not.toHaveBeenCalled()
  })

  it('does not apply the dashboard hierarchy to a platform actor', async () => {
    const s = build({ found: row({ role: 'OWNER' }) })
    await expect(s.actions.suspend(REF, PLATFORM)).resolves.toBeDefined()
  })

  it('answers auth.last_admin when the port refuses the last holder', async () => {
    const s = build({
      directory: { updateStatusGuarded: jest.fn().mockResolvedValue('last_admin') }
    })
    const answer = await code(s.actions.suspend(REF, PLATFORM))
    expect(codeOf(answer)).toBe(AUTH_ERROR_CODES.LAST_ADMIN)
    expect(s.accountStatus.invalidate).not.toHaveBeenCalled()
  })

  it('answers auth.user_not_found for an unknown id and for another tenant row', async () => {
    expect(codeOf(await code(build({ found: null }).actions.suspend(REF, DASH)))).toBe(
      AUTH_ERROR_CODES.USER_NOT_FOUND
    )
    const foreign = build({ found: row({ tenantId: 't2' }) })
    expect(codeOf(await code(foreign.actions.suspend(REF, DASH)))).toBe(AUTH_ERROR_CODES.INTERNAL)
  })

  it('answers auth.feature_not_configured with no directory, before the audit', async () => {
    const s = build({ directory: null })
    expect(codeOf(await code(s.actions.suspend(REF, DASH)))).toBe(
      AUTH_ERROR_CODES.FEATURE_NOT_CONFIGURED
    )
    expect(s.events).toEqual([])
  })

  it('re-reads and retries when another write changed the status first', async () => {
    const updateStatusGuarded = jest
      .fn()
      .mockResolvedValueOnce('status_changed')
      .mockResolvedValueOnce('ok')
    const s = build({ directory: { updateStatusGuarded } })
    await s.actions.suspend(REF, DASH)
    expect(updateStatusGuarded).toHaveBeenCalledTimes(2)
  })

  // Scenario: another administrator promotes the target above the actor between the read and the write.
  // Expected: the retry refuses with auth.insufficient_role and writes nothing more.
  it('refuses a suspend retry once the account holds a role the actor does not outrank', async () => {
    const updateStatusGuarded = jest.fn().mockResolvedValue('status_changed')
    const s = build({ directory: { updateStatusGuarded } })
    s.users.findById.mockResolvedValueOnce(row()).mockResolvedValueOnce(row({ role: 'OWNER' }))
    expect(codeOf(await code(s.actions.suspend(REF, DASH)))).toBe(
      AUTH_ERROR_CODES.INSUFFICIENT_ROLE
    )
    expect(updateStatusGuarded).toHaveBeenCalledTimes(1)
  })

  it('refuses a role-change retry once the account holds a role the actor does not outrank', async () => {
    const updateRole = jest.fn().mockResolvedValue('role_changed')
    const s = build({ directory: { updateRole } })
    s.users.findById.mockResolvedValueOnce(row()).mockResolvedValueOnce(row({ role: 'OWNER' }))
    expect(codeOf(await code(s.actions.changeRole(REF, DASH, { role: 'MEMBER' })))).toBe(
      AUTH_ERROR_CODES.INSUFFICIENT_ROLE
    )
    expect(updateRole).toHaveBeenCalledTimes(1)
    expect(s.accountStatus.invalidateAccessTokens).not.toHaveBeenCalled()
  })

  // Scenario: the account is re-read after a lost race and the second write still carries the protected role.
  // Expected: the port's last_admin answer on the retry surfaces as auth.last_admin.
  it('keeps the last-admin guard on a retry', async () => {
    const updateStatusGuarded = jest
      .fn()
      .mockResolvedValueOnce('status_changed')
      .mockResolvedValueOnce('last_admin')
    const s = build({ directory: { updateStatusGuarded } })
    expect(codeOf(await code(s.actions.suspend(REF, DASH)))).toBe(AUTH_ERROR_CODES.LAST_ADMIN)
    expect(updateStatusGuarded.mock.calls[1]?.[0]).toMatchObject({ protectedRole: 'OWNER' })
  })

  // Scenario: the re-read after a lost race returns a row of another tenant. Expected: refused, no second write.
  it('refuses a retry whose re-read row belongs to another tenant', async () => {
    const updateRole = jest.fn().mockResolvedValue('role_changed')
    const s = build({ directory: { updateRole } })
    s.users.findById.mockResolvedValueOnce(row()).mockResolvedValueOnce(row({ tenantId: 't2' }))
    expect(codeOf(await code(s.actions.changeRole(REF, OWNER, { role: 'MEMBER' })))).toBe(
      AUTH_ERROR_CODES.INTERNAL
    )
    expect(updateRole).toHaveBeenCalledTimes(1)
  })

  it('gives up after three lost races', async () => {
    const updateStatusGuarded = lostRaces('status_changed')
    const s = build({ directory: { updateStatusGuarded } })
    expect(codeOf(await code(s.actions.suspend(REF, DASH)))).toBe(
      AUTH_ERROR_CODES.ACCOUNT_STATE_CONFLICT
    )
    expect(updateStatusGuarded).toHaveBeenCalledTimes(3)
  })

  it('rejects a reason that is not a string or is over 500 characters', async () => {
    const s = build()
    expect(codeOf(await code(s.actions.suspend(REF, DASH, { reason: 7 })))).toBe(
      AUTH_ERROR_CODES.VALIDATION
    )
    expect(codeOf(await code(s.actions.suspend(REF, DASH, { reason: 'x'.repeat(501) })))).toBe(
      AUTH_ERROR_CODES.VALIDATION
    )
  })
})

/** A port write that loses every race, and fails the test after ten calls instead of retrying for ever. */
function lostRaces(answer: string): jest.Mock {
  let calls = 0
  return jest.fn().mockImplementation(async () => {
    calls += 1
    if (calls > 10) throw new Error('the write was retried without a bound')
    return answer
  })
}

describe('reactivate', () => {
  it('ends the sessions of a suspended account, then writes active and drops the cached status', async () => {
    const s = build({ found: row({ status: 'suspended' }) })
    await s.actions.reactivate(REF, DASH)
    expect(s.calls).toEqual(['revoke', 'write', 'invalidate'])
    expect(s.auth.revokeAllSessions).toHaveBeenCalledWith({ userId: 'u1', tenantId: 't1' })
    expect(s.events.at(-1)?.action).toBe('auth.user.reactivated')
  })

  /** A suspend whose revocation failed left the sessions alive; reactivating must not restore them. */
  it('ends the sessions of a suspended account before writing active, and stays suspended when that fails', async () => {
    const s = build({ found: row({ status: 'suspended' }) })
    s.auth.revokeAllSessions.mockRejectedValue(new Error('redis down'))
    await expect(s.actions.reactivate(REF, DASH)).rejects.toThrow('redis down')
    expect(s.directory?.updateStatusGuarded).not.toHaveBeenCalled()
    expect(s.events.at(-1)?.outcome).toBe('failed')
  })

  // Scenario: the sweep ended the sessions and the store refused its sessions_revoked row (503). Expected: the status is not written and the call raises that refusal, and a repeat writes it.
  it('stays suspended on a refused sweep row and a repeat completes the reactivation', async () => {
    const refusal = new AuthException(AUTH_ERROR_CODES.SERVICE_UNAVAILABLE)
    const s = build({ found: row({ status: 'suspended' }) })
    s.auth.revokeAllSessions.mockRejectedValueOnce(refusal)
    await expect(s.actions.reactivate(REF, DASH)).rejects.toBe(refusal)
    expect(s.directory?.updateStatusGuarded).not.toHaveBeenCalled()
    expect(s.events.at(-1)?.outcome).toBe('failed')
    await s.actions.reactivate(REF, DASH)
    expect(s.directory?.updateStatusGuarded).toHaveBeenCalledTimes(1)
    expect(s.events.at(-1)?.outcome).toBe('succeeded')
  })

  // Scenario: another write wins the race and the re-read row is still suspended. Expected: it sweeps again.
  it('sweeps again when a lost race re-reads a row that is still suspended', async () => {
    const updateStatusGuarded = jest
      .fn()
      .mockResolvedValueOnce('status_changed')
      .mockResolvedValueOnce('ok')
    const s = build({ found: row({ status: 'suspended' }), directory: { updateStatusGuarded } })
    await s.actions.reactivate(REF, DASH)
    expect(s.auth.revokeAllSessions).toHaveBeenCalledTimes(2)
    expect(updateStatusGuarded).toHaveBeenCalledTimes(2)
  })

  // Scenario: the lost race left the account active. Expected: the first sweep stands and no second one runs.
  it('sweeps nothing more when the re-read row is already active', async () => {
    const updateStatusGuarded = jest
      .fn()
      .mockResolvedValueOnce('status_changed')
      .mockResolvedValueOnce('ok')
    const s = build({ directory: { updateStatusGuarded } })
    s.users.findById
      .mockResolvedValueOnce(row({ status: 'suspended' }))
      .mockResolvedValueOnce(row({ status: 'active' }))
    await s.actions.reactivate(REF, DASH)
    expect(s.auth.revokeAllSessions).toHaveBeenCalledTimes(1)
  })

  // Scenario: the re-read row now holds a role the actor does not outrank. Expected: refused, no second sweep.
  it('refuses a re-read row the actor no longer outranks, with no second sweep', async () => {
    const updateStatusGuarded = jest.fn().mockResolvedValue('status_changed')
    const s = build({ directory: { updateStatusGuarded } })
    s.users.findById
      .mockResolvedValueOnce(row({ status: 'suspended' }))
      .mockResolvedValueOnce(row({ status: 'suspended', role: 'OWNER' }))
    expect(codeOf(await code(s.actions.reactivate(REF, DASH)))).toBe(
      AUTH_ERROR_CODES.INSUFFICIENT_ROLE
    )
    expect(s.auth.revokeAllSessions).toHaveBeenCalledTimes(1)
    expect(updateStatusGuarded).toHaveBeenCalledTimes(1)
  })

  // Scenario: the account holds a status the host set, such as a ban. Expected: refused before any sweep.
  it('refuses a banned account before any sweep', async () => {
    const s = build({ found: row({ status: 'BANNED' }) })
    expect(codeOf(await code(s.actions.reactivate(REF, DASH)))).toBe(
      AUTH_ERROR_CODES.ACCOUNT_STATE_CONFLICT
    )
    expect(s.auth.revokeAllSessions).not.toHaveBeenCalled()
    expect(s.directory?.updateStatusGuarded).not.toHaveBeenCalled()
  })

  it('revokes nothing for an account that is already active', async () => {
    const s = build({ found: row({ status: 'active' }) })
    await s.actions.reactivate(REF, DASH)
    expect(s.auth.revokeAllSessions).not.toHaveBeenCalled()
  })
})

describe('changeRole', () => {
  it('writes the role, then advances the token epoch, and keeps the sessions', async () => {
    const s = build()
    await s.actions.changeRole(REF, OWNER, { role: 'ADMIN' })
    expect(s.calls).toEqual(['write', 'bump'])
    expect(s.accountStatus.invalidateAccessTokens).toHaveBeenCalledWith({
      userId: 'u1',
      tenantId: 't1'
    })
    expect(s.auth.revokeAllSessions).not.toHaveBeenCalled()
    expect(s.events[0]?.details).toEqual({ to: 'ADMIN' })
  })

  it('has stored the new role when the epoch advances, so a refresh in between reads it', async () => {
    let stored = 'MEMBER'
    const updateRole = jest.fn().mockImplementation(async (p: { role: string }) => {
      stored = p.role
      return 'ok'
    })
    const s = build({ directory: { updateRole } })
    const seenAtBump: string[] = []
    s.accountStatus.invalidateAccessTokens.mockImplementation(async () => {
      seenAtBump.push(stored)
    })
    await s.actions.changeRole(REF, OWNER, { role: 'ADMIN' })
    expect(seenAtBump).toEqual(['ADMIN'])
  })

  it('surfaces a failed bump, leaves the write standing and audits the failure', async () => {
    const s = build()
    s.accountStatus.invalidateAccessTokens.mockRejectedValue(new Error('redis down'))
    await expect(s.actions.changeRole(REF, OWNER, { role: 'ADMIN' })).rejects.toThrow('redis down')
    expect(s.directory?.updateRole).toHaveBeenCalledTimes(1)
    expect(s.events.map((e) => e.outcome)).toEqual(['requested', 'failed'])
  })

  it('does not bump when the write is refused', async () => {
    const s = build({ directory: { updateRole: jest.fn().mockResolvedValue('last_admin') } })
    const answer = await code(s.actions.changeRole(REF, OWNER, { role: 'MEMBER' }))
    expect(codeOf(answer)).toBe(AUTH_ERROR_CODES.LAST_ADMIN)
    expect(s.accountStatus.invalidateAccessTokens).not.toHaveBeenCalled()
  })

  it('refuses a role the actor does not include, and a role outside the hierarchy', async () => {
    const s = build()
    expect(codeOf(await code(s.actions.changeRole(REF, DASH, { role: 'OWNER' })))).toBe(
      AUTH_ERROR_CODES.INSUFFICIENT_ROLE
    )
    expect(codeOf(await code(s.actions.changeRole(REF, OWNER, { role: 'ROOT' })))).toBe(
      AUTH_ERROR_CODES.VALIDATION
    )
    expect(codeOf(await code(s.actions.changeRole(REF, OWNER, { role: 'toString' })))).toBe(
      AUTH_ERROR_CODES.VALIDATION
    )
    expect(s.users.findById).not.toHaveBeenCalled()
  })

  it('refuses a dashboard actor that targets itself', async () => {
    const s = build()
    const answer = await code(
      s.actions.changeRole({ tenantId: 't1', userId: 'o1' }, OWNER, { role: 'ADMIN' })
    )
    expect(codeOf(answer)).toBe(AUTH_ERROR_CODES.FORBIDDEN)
  })

  it('gives up after three lost role races', async () => {
    const updateRole = lostRaces('role_changed')
    const s = build({ directory: { updateRole } })
    expect(codeOf(await code(s.actions.changeRole(REF, OWNER, { role: 'MEMBER' })))).toBe(
      AUTH_ERROR_CODES.ACCOUNT_STATE_CONFLICT
    )
    expect(updateRole).toHaveBeenCalledTimes(3)
  })

  it.each([
    ['not_found', AUTH_ERROR_CODES.USER_NOT_FOUND],
    ['last_admin', AUTH_ERROR_CODES.LAST_ADMIN]
  ])('maps the port answer %s to its code on a role change', async (answer, expected) => {
    const s = build({ directory: { updateRole: jest.fn().mockResolvedValue(answer) } })
    expect(codeOf(await code(s.actions.changeRole(REF, OWNER, { role: 'MEMBER' })))).toBe(expected)
    expect(s.accountStatus.invalidateAccessTokens).not.toHaveBeenCalled()
  })

  it('answers user_not_found when the stored row names another account', async () => {
    const s = build({ found: row({ id: 'u2' }) })
    expect(codeOf(await code(s.actions.changeRole(REF, OWNER, { role: 'MEMBER' })))).toBe(
      AUTH_ERROR_CODES.USER_NOT_FOUND
    )
  })

  it('answers auth.internal to an answer the port never defined', async () => {
    const updateRole = jest.fn().mockResolvedValue('surprise')
    const s = build({ directory: { updateRole } })
    expect(codeOf(await code(s.actions.changeRole(REF, OWNER, { role: 'MEMBER' })))).toBe(
      AUTH_ERROR_CODES.INTERNAL
    )
    expect(s.accountStatus.invalidateAccessTokens).not.toHaveBeenCalled()
  })

  it('retries with the role the other write left', async () => {
    const updateRole = jest.fn().mockResolvedValueOnce('role_changed').mockResolvedValueOnce('ok')
    const s = build({ directory: { updateRole } })
    s.users.findById.mockResolvedValueOnce(row()).mockResolvedValueOnce(row({ role: 'ADMIN' }))
    await s.actions.changeRole(REF, OWNER, { role: 'MEMBER' })
    expect(updateRole.mock.calls[1]?.[0]).toMatchObject({ expectedRole: 'ADMIN' })
  })

  // Scenario: the host's row has a getter that throws, read through the guarded port. Expected: auth.internal, no write, no bump.
  it('answers auth.internal when the stored row has a throwing getter', async () => {
    const { actions, accountStatus, directory } = build()
    const hostile = row()
    Object.defineProperty(hostile, 'email', {
      get(): never {
        throw new Error('boom')
      },
      enumerable: true
    })
    const guarded = guardUserRepository({ findById: jest.fn().mockResolvedValue(hostile) } as never)
    Reflect.set(actions, 'users', guarded)

    expect(codeOf(await code(actions.changeRole(REF, OWNER, { role: 'ADMIN' })))).toBe(
      AUTH_ERROR_CODES.INTERNAL
    )
    expect(directory?.updateRole).not.toHaveBeenCalled()
    expect(accountStatus.invalidateAccessTokens).not.toHaveBeenCalled()
  })
})

describe('tenant scope', () => {
  const other = { plane: 'dashboard', userId: 'x1', role: 'OWNER', tenantId: 't2' } as const

  it.each([
    ['suspend', (a: AccountActions) => a.suspend(REF, other)],
    ['reactivate', (a: AccountActions) => a.reactivate(REF, other)],
    ['changeRole', (a: AccountActions) => a.changeRole(REF, other, { role: 'ADMIN' })]
  ])('%s refuses a dashboard actor of another tenant before any port call', async (_n, call) => {
    const s = build()
    expect(codeOf(await code(call(s.actions)))).toBe(AUTH_ERROR_CODES.FORBIDDEN)
    expect(s.users.findById).not.toHaveBeenCalled()
    expect(s.directory?.updateRole).not.toHaveBeenCalled()
    expect(s.directory?.updateStatusGuarded).not.toHaveBeenCalled()
  })
})

describe('concurrent demotions', () => {
  // Scenario: two holders of the protected role demote each other at once against the exported in-memory
  // directory. Expected: one demotion lands, the other is refused, and one holder remains.
  it('never leave the tenant with no administrator when two demotions interleave', async () => {
    const store = createInMemoryUserDirectoryStore()
    const seeded = await Promise.all(
      ['o1@example.com', 'o2@example.com'].map((email) =>
        store.seed({
          tenantId: 't1',
          email,
          name: email,
          role: 'OWNER',
          status: 'active',
          emailVerified: true,
          mfaEnabled: false,
          createdAt: new Date('2026-12-01T00:00:00.000Z')
        })
      )
    )
    const s = build({ directory: store.directory })
    s.users.findById.mockImplementation(({ id }: { id: string }) =>
      Promise.resolve(row({ id, role: 'OWNER' }))
    )

    const done = await Promise.allSettled(
      seeded.map((user) =>
        s.actions.changeRole({ tenantId: 't1', userId: user.id }, PLATFORM, { role: 'MEMBER' })
      )
    )
    const counts = await store.directory.count({ tenantId: 't1' })

    expect(done.filter((d) => d.status === 'rejected')).toHaveLength(1)
    expect(counts.byRole).toEqual({ OWNER: 1, MEMBER: 1 })
  })
})

/** A directory that keeps one account and compares the pair of fields a write names, as a database does. */
function pairStore(initial: { role: string; status: string }) {
  const state = { ...initial }
  const writes: Array<Record<string, unknown>> = []
  const lost = (p: { expectedRole?: string; expectedStatus?: string }): boolean =>
    (p.expectedRole !== undefined && p.expectedRole !== state.role) ||
    (p.expectedStatus !== undefined && p.expectedStatus !== state.status)
  const directory = {
    updateStatusGuarded: jest.fn((p: UpdateUserStatusGuardedParams) => {
      writes.push({ ...p })
      if (lost(p)) return Promise.resolve('status_changed' as const)
      state.status = p.status
      return Promise.resolve('ok' as const)
    }),
    updateRole: jest.fn((p: UpdateUserRoleParams) => {
      writes.push({ ...p })
      if (lost(p)) return Promise.resolve('role_changed' as const)
      state.role = p.role
      return Promise.resolve('ok' as const)
    })
  }
  return { state, writes, directory }
}

describe('a write that names the role and the status it read', () => {
  it('refuses a suspend when the account was promoted above the actor after the read', async () => {
    const store = pairStore({ role: 'MEMBER', status: 'active' })
    const s = build({ directory: store.directory })
    s.users.findById.mockImplementation(() => {
      const read = row({ role: store.state.role, status: store.state.status })
      store.state.role = 'OWNER'
      return Promise.resolve(read)
    })
    expect(codeOf(await code(s.actions.suspend(REF, DASH)))).toBe(
      AUTH_ERROR_CODES.INSUFFICIENT_ROLE
    )
    expect(store.state.status).toBe('active')
    expect(store.writes).toHaveLength(1)
    expect(store.writes[0]).toMatchObject({ expectedStatus: 'active', expectedRole: 'MEMBER' })
  })

  it('refuses a reactivation when the account was promoted above the actor after the read', async () => {
    const store = pairStore({ role: 'MEMBER', status: 'suspended' })
    const s = build({ directory: store.directory })
    s.users.findById.mockImplementation(() => {
      const read = row({ role: store.state.role, status: store.state.status })
      store.state.role = 'OWNER'
      return Promise.resolve(read)
    })
    expect(codeOf(await code(s.actions.reactivate(REF, DASH)))).toBe(
      AUTH_ERROR_CODES.INSUFFICIENT_ROLE
    )
    expect(store.state.status).toBe('suspended')
  })

  it('retries a suspend with the role the other write left when the actor still outranks it', async () => {
    const store = pairStore({ role: 'MEMBER', status: 'active' })
    const s = build({ directory: store.directory })
    let reads = 0
    s.users.findById.mockImplementation(() => {
      const read = row({ role: store.state.role, status: store.state.status })
      reads += 1
      if (reads === 1) store.state.role = 'ADMIN'
      return Promise.resolve(read)
    })
    await s.actions.suspend(REF, OWNER)
    expect(store.state.status).toBe('suspended')
    expect(store.writes.map((w) => w.expectedRole)).toEqual(['MEMBER', 'ADMIN'])
  })

  it('retries a role change with the status the other write left', async () => {
    const store = pairStore({ role: 'MEMBER', status: 'active' })
    const s = build({ directory: store.directory })
    let reads = 0
    s.users.findById.mockImplementation(() => {
      const read = row({ role: store.state.role, status: store.state.status })
      reads += 1
      if (reads === 1) store.state.status = 'suspended'
      return Promise.resolve(read)
    })
    await s.actions.changeRole(REF, OWNER, { role: 'ADMIN' })
    expect(store.state.role).toBe('ADMIN')
    expect(store.writes.map((w) => w.expectedStatus)).toEqual(['active', 'suspended'])
  })

  it('refuses a role change when the account was promoted above the actor after the read', async () => {
    const store = pairStore({ role: 'MEMBER', status: 'active' })
    const s = build({ directory: store.directory })
    s.users.findById.mockImplementation(() => {
      const read = row({ role: store.state.role, status: store.state.status })
      store.state.role = 'OWNER'
      return Promise.resolve(read)
    })
    expect(codeOf(await code(s.actions.changeRole(REF, DASH, { role: 'MEMBER' })))).toBe(
      AUTH_ERROR_CODES.INSUFFICIENT_ROLE
    )
    expect(store.state.role).toBe('OWNER')
  })
})

describe('a status the host set', () => {
  it.each([['BANNED'], ['pending']])(
    'is not overwritten by a suspension of a %s account',
    async (status) => {
      const s = build({ found: row({ status }) })
      expect(codeOf(await code(s.actions.suspend(REF, DASH)))).toBe(
        AUTH_ERROR_CODES.ACCOUNT_STATE_CONFLICT
      )
      expect(s.directory?.updateStatusGuarded).not.toHaveBeenCalled()
      expect(s.calls).toEqual([])
    }
  )

  it.each([['BANNED'], ['pending']])(
    'is not overwritten by a reactivation of a %s account',
    async (status) => {
      const s = build({ found: row({ status }) })
      expect(codeOf(await code(s.actions.reactivate(REF, DASH)))).toBe(
        AUTH_ERROR_CODES.ACCOUNT_STATE_CONFLICT
      )
      expect(s.directory?.updateStatusGuarded).not.toHaveBeenCalled()
      expect(s.calls).toEqual([])
    }
  )

  it('lets a reactivation repeat on an account that is already active', async () => {
    const s = build()
    await expect(s.actions.reactivate(REF, DASH)).resolves.toBeDefined()
    expect(s.calls).toEqual(['write', 'invalidate'])
  })

  it('lets a suspension repeat on an account that is already suspended', async () => {
    const s = build({ found: row({ status: 'suspended' }) })
    await expect(s.actions.suspend(REF, DASH)).resolves.toBeDefined()
    expect(s.calls).toEqual(['write', 'invalidate', 'revoke'])
  })

  it('refuses a suspension on the retry when a ban landed between the read and the write', async () => {
    const store = pairStore({ role: 'MEMBER', status: 'active' })
    const s = build({ directory: store.directory })
    let reads = 0
    s.users.findById.mockImplementation(() => {
      reads += 1
      const read = row({ status: store.state.status })
      if (reads === 1) store.state.status = 'BANNED'
      return Promise.resolve(read)
    })
    expect(codeOf(await code(s.actions.suspend(REF, DASH)))).toBe(
      AUTH_ERROR_CODES.ACCOUNT_STATE_CONFLICT
    )
    expect(store.state.status).toBe('BANNED')
    expect(store.writes).toHaveLength(1)
  })

  it('refuses a reactivation on the retry when a ban landed between the read and the write', async () => {
    const store = pairStore({ role: 'MEMBER', status: 'suspended' })
    const s = build({ directory: store.directory })
    let reads = 0
    s.users.findById.mockImplementation(() => {
      reads += 1
      const read = row({ status: store.state.status })
      if (reads === 1) store.state.status = 'BANNED'
      return Promise.resolve(read)
    })
    expect(codeOf(await code(s.actions.reactivate(REF, DASH)))).toBe(
      AUTH_ERROR_CODES.ACCOUNT_STATE_CONFLICT
    )
    expect(store.state.status).toBe('BANNED')
    expect(store.writes).toHaveLength(1)
  })
})

describe('what each action checks before it writes', () => {
  it.each([
    ['reactivate', (a: AccountActions) => a.reactivate(REF, DASH)],
    ['changeRole', (a: AccountActions) => a.changeRole(REF, OWNER, { role: 'ADMIN' })]
  ])('%s answers auth.feature_not_configured before it reads or audits', async (_name, run) => {
    const s = build({ directory: null })
    expect(codeOf(await code(run(s.actions)))).toBe(AUTH_ERROR_CODES.FEATURE_NOT_CONFIGURED)
    expect(s.users.findById).not.toHaveBeenCalled()
    expect(s.events).toEqual([])
  })

  it.each([
    ['updateRole', { updateRole: undefined }],
    ['updateStatusGuarded', { updateStatusGuarded: undefined }]
  ])('answers auth.feature_not_configured when the directory has no %s', async (_name, partial) => {
    const s = build({ directory: partial })
    expect(codeOf(await code(s.actions.suspend(REF, DASH)))).toBe(
      AUTH_ERROR_CODES.FEATURE_NOT_CONFIGURED
    )
    expect(codeOf(await code(s.actions.changeRole(REF, OWNER, { role: 'ADMIN' })))).toBe(
      AUTH_ERROR_CODES.FEATURE_NOT_CONFIGURED
    )
  })

  it('refuses to reactivate an account whose role outranks the actor', async () => {
    const s = build({ found: row({ role: 'OWNER', status: 'suspended' }) })
    expect(codeOf(await code(s.actions.reactivate(REF, DASH)))).toBe(
      AUTH_ERROR_CODES.INSUFFICIENT_ROLE
    )
    expect(s.directory?.updateStatusGuarded).not.toHaveBeenCalled()
  })

  it('refuses to change the role of an account that outranks the actor', async () => {
    const s = build({ found: row({ role: 'OWNER' }) })
    expect(codeOf(await code(s.actions.changeRole(REF, DASH, { role: 'MEMBER' })))).toBe(
      AUTH_ERROR_CODES.INSUFFICIENT_ROLE
    )
    expect(s.directory?.updateRole).not.toHaveBeenCalled()
  })

  it('lets an actor act on an account that holds the same role', async () => {
    const s = build({ found: row({ role: 'ADMIN' }) })
    await expect(s.actions.suspend(REF, DASH)).resolves.toBeDefined()
  })

  it('answers auth.user_not_found when the read answers undefined', async () => {
    const s = build()
    s.users.findById.mockResolvedValue(undefined)
    expect(codeOf(await code(s.actions.suspend(REF, DASH)))).toBe(AUTH_ERROR_CODES.USER_NOT_FOUND)
  })
})

describe('the audit event of an action', () => {
  it('names the action, the user target and its tenant, with no details when none were given', async () => {
    const s = build({ found: row({ status: 'suspended' }) })
    await s.actions.reactivate(REF, DASH)
    const first = s.events[0] as AdminAuditEvent
    expect(first.action).toBe('auth.user.reactivated')
    expect(first.target).toEqual({ type: 'user', id: 'u1', tenantId: 't1' })
    expect(Object.hasOwn(first, 'details')).toBe(false)
  })

  it('names the role-changed action and carries the new role', async () => {
    const s = build()
    await s.actions.changeRole(REF, OWNER, { role: 'ADMIN' })
    expect(s.events.map((e) => [e.action, e.outcome])).toEqual([
      ['auth.user.role_changed', 'requested'],
      ['auth.user.role_changed', 'succeeded']
    ])
    expect(s.events[0]?.details).toEqual({ to: 'ADMIN' })
  })
})

describe('the lockout of the returned summary', () => {
  it.each([
    [30, { isLocked: true, retryAfterSeconds: 30 }],
    [0, { isLocked: false, retryAfterSeconds: 0 }],
    [-5, { isLocked: false, retryAfterSeconds: 0 }]
  ])('reports %i seconds as %j', async (seconds, expected) => {
    const s = build()
    s.auth.getAccountLockoutSeconds.mockResolvedValue(seconds)
    expect((await s.actions.suspend(REF, DASH)).lockout).toEqual(expected)
  })

  it('accepts a reason of exactly 500 characters', async () => {
    const s = build()
    await expect(s.actions.suspend(REF, DASH, { reason: 'x'.repeat(500) })).resolves.toBeDefined()
  })
})
