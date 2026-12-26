/**
 * @fileoverview `AccountDeletionActions`: the order of the removal, what is refused before anything is
 * written, what a failure at each step leaves behind, and that two concurrent removals of the last two
 * administrators never leave the tenant without one.
 *
 * @layer Test
 */

import { Logger } from '@nestjs/common'
import { AUTH_ERROR_CODES, AuthException, hmacSha256 } from '@bymax-one/nest-auth'
import type { AdminAuditEvent, IUserDirectoryRepository } from '@bymax-one/nest-auth'

import { otpRecordSubject } from '../server/constants/tenant-email-subjects'
import { createInMemoryUserDirectoryStore } from '../testing/in-memory-user-directory-store'
import { AccountDeletionActions } from './account-deletion-actions'
import { AdminAuditRunner } from './admin-audit-runner'

const HIERARCHY = { OWNER: ['ADMIN', 'MEMBER'], ADMIN: ['MEMBER'], MEMBER: [] }
const DASH = { plane: 'dashboard', userId: 'a1', role: 'ADMIN', tenantId: 't1' } as const
const OWNER = { plane: 'dashboard', userId: 'o1', role: 'OWNER', tenantId: 't1' } as const
const PLATFORM = { plane: 'platform', userId: 'p1', role: 'SUPER' } as const
const SYSTEM = { system: true, name: 'cleanup-job' } as const
const REF = { tenantId: 't1', userId: 'u1' }
const HMAC_KEY = 'k'.repeat(32)

function row(over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: 'u1',
    tenantId: 't1',
    email: 'Ann@Example.com',
    name: 'Ann',
    role: 'MEMBER',
    status: 'active',
    emailVerified: true,
    mfaEnabled: false,
    oauthProvider: null,
    lastLoginAt: null,
    createdAt: '2026-01-01T00:00:00.000Z',
    passwordHash: 'hash',
    mfaSecret: 'secret',
    mfaRecoveryCodes: ['code'],
    ...over
  }
}

/** The directory's answer to the holders of the protected role: one other active holder. */
const OTHER_HOLDER = { items: [row({ id: 'o2', role: 'OWNER' })], nextCursor: null }

/** What a step that has nothing to answer resolves to. */
const DONE = Promise.resolve()

interface Setup {
  found?: Record<string, unknown> | null
  /** A method set to `undefined` is one the host's directory does not implement. */
  directory?:
    { [K in keyof IUserDirectoryRepository]?: IUserDirectoryRepository[K] | undefined } | null
  hooks?: Record<string, unknown> | null
  workspaces?: boolean
  mfa?: boolean
}

/** Every effect pushes its name, so a test reads the order the removal ran in. */
function build(setup: Setup = {}) {
  const events: AdminAuditEvent[] = []
  const calls: string[] = []
  const note =
    <T>(name: string, value: T) =>
    (): T => {
      calls.push(name)
      return value
    }
  const runner = new AdminAuditRunner({
    onAdminAction: (e: AdminAuditEvent): void => void events.push(e)
  })
  const directory =
    setup.directory === null
      ? undefined
      : ({
          list: jest.fn().mockResolvedValue(OTHER_HOLDER),
          deleteGuarded: jest.fn().mockImplementation(note('delete', 'ok')),
          ...setup.directory
        } as Partial<IUserDirectoryRepository> as IUserDirectoryRepository)
  const step = (name: string, value: unknown = Promise.resolve()): jest.Mock =>
    jest.fn().mockImplementation(note(name, value))
  const removal = {
    revokeSessions: step('revoke'),
    logDeleted: step('log', undefined),
    withdrawInvitation: step('invitation', Promise.resolve(false))
  }
  const accountStatus = { invalidate: step('status', DONE) }
  const otp = { invalidate: step('otp') }
  const memberships = { removeAllForUser: step('memberships', Promise.resolve([])) }
  const mfa = { discardSetup: step('mfa') }
  const users = {
    findById: jest.fn().mockResolvedValue(setup.found === undefined ? row() : setup.found)
  }
  const actions = new AccountDeletionActions(
    runner,
    removal as never,
    accountStatus as never,
    otp.invalidate as never,
    { roles: { hierarchy: HIERARCHY }, blockedStatuses: ['BANNED'], hmacKey: HMAC_KEY } as never,
    users as never,
    'OWNER',
    { active: 'active', suspended: 'suspended' },
    (setup.hooks ?? {}) as never,
    setup.workspaces === false ? undefined : (memberships as never),
    setup.mfa === false ? undefined : (mfa as never),
    directory
  )
  return { actions, events, calls, removal, accountStatus, otp, memberships, mfa, users, directory }
}

async function code(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise
  } catch (error) {
    return error instanceof AuthException ? codeOf(error.getResponse()) : error
  }
  return undefined
}

function codeOf(response: unknown): unknown {
  return (response as { error?: { code?: string } } | undefined)?.error?.code
}

describe('deleteUser order', () => {
  // Scenario: an administrator removes a member of its tenant. Expected: memberships, sessions, library records, the row, then the status cache again.
  it('removes the memberships, ends the sessions, drops the records, then removes the row', async () => {
    const s = build()
    await s.actions.deleteUser(REF, DASH)
    expect(s.calls).toEqual([
      'memberships',
      'revoke',
      'mfa',
      'otp',
      'otp',
      'invitation',
      'status',
      'delete',
      'revoke',
      'status',
      'log'
    ])
    expect(s.directory?.deleteGuarded).toHaveBeenCalledWith({
      tenantId: 't1',
      userId: 'u1',
      expectedRole: 'MEMBER',
      protectedRole: 'OWNER',
      blockedStatuses: ['BANNED', 'suspended']
    })
    expect(s.removal.revokeSessions).toHaveBeenCalledWith({ userId: 'u1', tenantId: 't1' })
  })

  // Scenario: an administrator removes a member. Expected: both sweeps, before and after the row, name the removed account and its tenant.
  it('ends the sessions of the removed account and tenant before and after the row goes', async () => {
    const s = build()
    await s.actions.deleteUser(REF, DASH)
    expect(s.removal.revokeSessions).toHaveBeenCalledTimes(2)
    expect(s.removal.revokeSessions).toHaveBeenNthCalledWith(1, { userId: 'u1', tenantId: 't1' })
    expect(s.removal.revokeSessions).toHaveBeenNthCalledWith(2, { userId: 'u1', tenantId: 't1' })
  })

  // Scenario: a removal. Expected: `requested` then `succeeded` for `auth.user.deleted` naming the tenant and the account.
  it('audits the removal as auth.user.deleted', async () => {
    const s = build()
    await s.actions.deleteUser(REF, DASH)
    expect(s.events.map((e) => [e.action, e.outcome])).toEqual([
      ['auth.user.deleted', 'requested'],
      ['auth.user.deleted', 'succeeded']
    ])
    expect(s.events[0]?.target).toEqual({ type: 'user', id: 'u1', tenantId: 't1' })
    expect(s.events[0]?.actor).toEqual({ id: 'a1', plane: 'dashboard', tenantId: 't1' })
  })

  // Scenario: the two one-time code purposes. Expected: both are keyed by the HMAC of the tenant-scoped, normalized address.
  it('invalidates the one-time codes under the subject the library derives', async () => {
    const s = build()
    await s.actions.deleteUser(REF, DASH)
    const address = hmacSha256(otpRecordSubject('t1', 'ann@example.com'), HMAC_KEY)
    expect(s.otp.invalidate.mock.calls).toEqual([
      ['email_verification', address],
      ['password_reset', address]
    ])
  })

  // Scenario: the stored address carries surrounding spaces. Expected: the codes are dropped under the trimmed, lower-cased address.
  it('trims the stored address before it derives the subject', async () => {
    const s = build({ found: row({ email: '  Ann@Example.com ' }) })
    await s.actions.deleteUser(REF, DASH)
    const address = hmacSha256(otpRecordSubject('t1', 'ann@example.com'), HMAC_KEY)
    expect(s.otp.invalidate.mock.calls[0]).toEqual(['email_verification', address])
  })

  // Scenario: no workspaces and no MFA configured. Expected: those steps are skipped and the rest runs.
  it('skips the memberships and the MFA enrolment when neither is configured', async () => {
    const s = build({ workspaces: false, mfa: false })
    await s.actions.deleteUser(REF, DASH)
    expect(s.calls).toEqual([
      'revoke',
      'otp',
      'otp',
      'invitation',
      'status',
      'delete',
      'revoke',
      'status',
      'log'
    ])
  })

  // Scenario: a dashboard and a platform caller. Expected: the memberships are removed on behalf of the acting account.
  it.each([
    [DASH, 'a1'],
    [PLATFORM, 'p1']
  ] as const)('names %j as the authorizer of the memberships', async (actor, expected) => {
    const s = build()
    await s.actions.deleteUser(REF, actor)
    expect(s.memberships.removeAllForUser).toHaveBeenCalledWith(
      't1',
      'u1',
      expected,
      expect.objectContaining({
        userId: 'u1',
        tenantId: 't1',
        plane: 'dashboard',
        actor: expect.objectContaining({ id: expected })
      })
    )
  })
})

describe('deleteUser refusals before any write', () => {
  const NOTHING_WRITTEN = ['memberships', 'revoke', 'mfa', 'otp', 'status', 'delete']

  function untouched(s: ReturnType<typeof build>): void {
    expect(s.calls.filter((c) => NOTHING_WRITTEN.includes(c))).toEqual([])
  }

  // Scenario: a dashboard actor of another tenant, one naming itself, the system caller, and an unconfigured directory. Expected: refused with no read and no audit.
  it.each([
    ['a foreign tenant', { ...DASH, tenantId: 't2' }, {}, AUTH_ERROR_CODES.FORBIDDEN],
    ['itself', { ...DASH, userId: 'u1' }, {}, AUTH_ERROR_CODES.FORBIDDEN],
    ['the system caller', SYSTEM, {}, AUTH_ERROR_CODES.FORBIDDEN],
    ['no directory', DASH, { directory: null }, AUTH_ERROR_CODES.FEATURE_NOT_CONFIGURED],
    [
      'no deleteGuarded',
      DASH,
      { directory: { deleteGuarded: undefined } },
      AUTH_ERROR_CODES.FEATURE_NOT_CONFIGURED
    ]
  ] as const)('refuses %s before reading or auditing', async (_n, actor, setup, expected) => {
    const s = build(setup)
    expect(await code(s.actions.deleteUser(REF, actor))).toBe(expected)
    expect(s.users.findById).not.toHaveBeenCalled()
    expect(s.events).toEqual([])
    untouched(s)
  })

  // Scenario: an unknown account, a row answered under another id, and a row of another tenant. Expected: refused as not found or as a repository fault, nothing removed.
  it.each([
    ['null', null, AUTH_ERROR_CODES.USER_NOT_FOUND],
    ['another id', row({ id: 'u2' }), AUTH_ERROR_CODES.USER_NOT_FOUND],
    ['another tenant', row({ tenantId: 't2' }), AUTH_ERROR_CODES.INTERNAL]
  ] as const)('refuses an account read as %s', async (_n, found, expected) => {
    const s = build({ found })
    expect(await code(s.actions.deleteUser(REF, DASH))).toBe(expected)
    untouched(s)
    expect(s.events.map((e) => e.outcome)).toEqual(['requested', 'failed'])
  })

  // Scenario: an administrator removes an account holding a role that includes its own. Expected: refused as insufficient role, nothing removed.
  it('refuses an account whose role outranks the actor', async () => {
    const s = build({ found: row({ role: 'OWNER' }) })
    expect(await code(s.actions.deleteUser(REF, DASH))).toBe(AUTH_ERROR_CODES.INSUFFICIENT_ROLE)
    untouched(s)
  })

  // Scenario: the host's hook refuses, with and without a reason, and one throws. Expected: nothing is removed and the refusal is forbidden.
  it.each([
    [{ beforeAccountDeletion: () => ({ allowed: false, reason: 'legal hold' }) }, 'legal hold'],
    [{ beforeAccountDeletion: () => ({ allowed: false }) }, 'Account deletion was refused']
  ])('stops when beforeAccountDeletion refuses', async (hooks, message) => {
    const s = build({ hooks })
    const error = await s.actions.deleteUser(REF, DASH).catch((e: unknown) => e)
    expect(codeOf((error as AuthException).getResponse())).toBe(AUTH_ERROR_CODES.FORBIDDEN)
    expect(JSON.stringify((error as AuthException).getResponse())).toContain(message)
    expect(JSON.stringify((error as AuthException).getResponse())).toContain('"field":"account"')
    untouched(s)
  })

  // Scenario: an administrator names an account whose role outranks it, and the host has a hook. Expected: refused before the hook is asked.
  it('does not ask beforeAccountDeletion about an account the actor does not outrank', async () => {
    const before = jest.fn().mockReturnValue({ allowed: true })
    const s = build({ found: row({ role: 'OWNER' }), hooks: { beforeAccountDeletion: before } })
    expect(await code(s.actions.deleteUser(REF, DASH))).toBe(AUTH_ERROR_CODES.INSUFFICIENT_ROLE)
    expect(before).not.toHaveBeenCalled()
  })

  // Scenario: the directory answers with nothing at all. Expected: the account is not found and nothing is written.
  it('refuses a lookup that answers undefined', async () => {
    const s = build()
    s.users.findById.mockResolvedValue(undefined)
    expect(await code(s.actions.deleteUser(REF, DASH))).toBe(AUTH_ERROR_CODES.USER_NOT_FOUND)
    untouched(s)
  })

  // Scenario: the hook is asked about the account. Expected: it receives the account without credentials and a dashboard-plane context.
  it('hands beforeAccountDeletion the account without credentials', async () => {
    const before = jest.fn().mockReturnValue({ allowed: true })
    await build({ hooks: { beforeAccountDeletion: before } }).actions.deleteUser(REF, DASH)
    const [user, context] = before.mock.calls[0] as [
      Record<string, unknown>,
      Record<string, unknown>
    ]
    expect(user).toMatchObject({ id: 'u1', email: 'Ann@Example.com' })
    expect(Object.keys(user)).not.toEqual(
      expect.arrayContaining(['passwordHash', 'mfaSecret', 'mfaRecoveryCodes'])
    )
    expect(context).toEqual({
      userId: 'u1',
      email: 'Ann@Example.com',
      tenantId: 't1',
      plane: 'dashboard',
      ip: '',
      userAgent: '',
      sanitizedHeaders: {},
      actor: { id: 'a1', plane: 'dashboard', tenantId: 't1' }
    })
  })

  // Scenario: a platform caller removes an account. Expected: both hooks receive that caller as the actor, with no tenant.
  it('names a platform caller as the actor of both hooks', async () => {
    const before = jest.fn().mockReturnValue({ allowed: true })
    const after = jest.fn()
    const s = build({ hooks: { beforeAccountDeletion: before, afterAccountDeletion: after } })
    await s.actions.deleteUser(REF, PLATFORM)
    await Promise.resolve()
    const asked = before.mock.calls[0]?.[1] as { actor?: unknown }
    const told = after.mock.calls[0]?.[1] as { actor?: unknown }
    expect(asked.actor).toEqual({ id: 'p1', plane: 'platform' })
    expect(told.actor).toEqual({ id: 'p1', plane: 'platform' })
  })
})

describe('deleteUser last holder of the protected role', () => {
  const page = (items: Record<string, unknown>[], nextCursor: string | null = null) =>
    jest.fn().mockResolvedValue({ items, nextCursor })
  const OTHER = row({ id: 'o2', role: 'OWNER' })

  // Scenario: the tenant lists only the target as an OWNER. Expected: refused before any write, and the directory is asked for the holders of the protected role only.
  it('refuses the only holder before removing anything', async () => {
    const list = page([row({ role: 'OWNER' })])
    const s = build({ found: row({ role: 'OWNER' }), directory: { list } })
    expect(await code(s.actions.deleteUser(REF, PLATFORM))).toBe(AUTH_ERROR_CODES.LAST_ADMIN)
    expect(s.calls).toEqual([])
    expect(list).toHaveBeenCalledWith({ tenantId: 't1', roles: ['OWNER'], limit: 100 })
  })

  // Scenario: the other OWNER is in a blocked status, in any letter case. Expected: it does not count as a holder, so the target is refused with nothing removed.
  it.each(['BANNED', 'banned'])('does not count a holder with status %s', async (status) => {
    const list = page([row({ role: 'OWNER' }), row({ id: 'o2', role: 'OWNER', status })])
    const s = build({ found: row({ role: 'OWNER' }), directory: { list } })
    expect(await code(s.actions.deleteUser(REF, PLATFORM))).toBe(AUTH_ERROR_CODES.LAST_ADMIN)
    expect(s.calls).toEqual([])
  })

  // Scenario: the listing is empty. Expected: no other holder is read, so the target is refused.
  it('reads an empty listing as the only holder', async () => {
    const s = build({ found: row({ role: 'OWNER' }), directory: { list: page([]) } })
    expect(await code(s.actions.deleteUser(REF, PLATFORM))).toBe(AUTH_ERROR_CODES.LAST_ADMIN)
  })

  // Scenario: a full page of blocked holders with a next page. Expected: the directory decides, so the removal goes on to deleteGuarded.
  it('leaves a first page of blocked holders with a next page to the directory', async () => {
    const blocked = Array.from({ length: 100 }, (_v, i) =>
      row({ id: `b${i}`, role: 'OWNER', status: 'BANNED' })
    )
    const s = build({
      found: row({ role: 'OWNER' }),
      directory: { list: page(blocked, 'next') }
    })
    await s.actions.deleteUser(REF, PLATFORM)
    expect(s.calls).toContain('delete')
  })

  // Scenario: a page longer than the limit asked for. Expected: a fault of the directory, nothing removed.
  it('refuses a page longer than the limit as a repository fault', async () => {
    const long = Array.from({ length: 101 }, (_v, i) => row({ id: `b${i}`, role: 'OWNER' }))
    const s = build({ found: row({ role: 'OWNER' }), directory: { list: page(long) } })
    expect(await code(s.actions.deleteUser(REF, PLATFORM))).toBe(AUTH_ERROR_CODES.INTERNAL)
    expect(s.calls).toEqual([])
  })

  // Scenario: another active OWNER, a blocked OWNER target, and a non-OWNER target. Expected: the first lists the holders before the hook and again after it and proceeds, the second and third never list.
  it.each([
    ['another active holder', row({ role: 'OWNER' }), 2],
    ['a blocked holder', row({ role: 'OWNER', status: 'BANNED' }), 0],
    ['another role', row(), 0]
  ] as const)('does not refuse %s early', async (_n, found, listed) => {
    const s = build({ found, directory: { list: page([row({ role: 'OWNER' }), OTHER]) } })
    await s.actions.deleteUser(REF, PLATFORM)
    expect(s.directory?.list).toHaveBeenCalledTimes(listed)
    expect(s.calls).toContain('delete')
  })

  // Scenario: the account becomes the only holder of the protected role while beforeAccountDeletion runs. Expected: refused as the last admin with no membership, session, record or row touched.
  it('checks the last holder again on the account read after the hook', async () => {
    const list = page([row({ role: 'OWNER' }), OTHER])
    const hooks = {
      beforeAccountDeletion: () => {
        list.mockResolvedValue({ items: [row({ role: 'OWNER' })], nextCursor: null })
        return { allowed: true }
      }
    }
    const s = build({ found: row({ role: 'OWNER' }), directory: { list }, hooks })
    expect(await code(s.actions.deleteUser(REF, PLATFORM))).toBe(AUTH_ERROR_CODES.LAST_ADMIN)
    expect(s.calls).toEqual([])
  })

  // Scenario: the directory answers last_admin, not_found and an unknown word at the removal. Expected: the matching refusal, with no cache drop and no hook after it.
  it.each([
    ['last_admin', AUTH_ERROR_CODES.LAST_ADMIN],
    ['not_found', AUTH_ERROR_CODES.USER_NOT_FOUND],
    ['surprise', AUTH_ERROR_CODES.INTERNAL]
  ] as const)('maps the directory answer %s', async (answer, expected) => {
    const after = jest.fn()
    const deleteGuarded = jest.fn().mockResolvedValue(answer)
    const s = build({ directory: { deleteGuarded }, hooks: { afterAccountDeletion: after } })
    expect(await code(s.actions.deleteUser(REF, DASH))).toBe(expected)
    expect(s.calls.at(-1)).toBe('status')
    expect(s.calls.filter((c) => c === 'status')).toHaveLength(1)
    await Promise.resolve()
    expect(after).not.toHaveBeenCalled()
  })
})

describe('deleteUser after a failure', () => {
  const failures: Array<[string, (s: ReturnType<typeof build>) => void, string[]]> = [
    [
      'the memberships',
      (s) => s.memberships.removeAllForUser.mockRejectedValueOnce(new Error('x')),
      []
    ],
    [
      'the sessions',
      (s) => s.removal.revokeSessions.mockRejectedValueOnce(new Error('x')),
      ['memberships']
    ],
    [
      'the MFA record',
      (s) => s.mfa.discardSetup.mockRejectedValueOnce(new Error('x')),
      ['memberships', 'revoke']
    ],
    [
      'the one-time codes',
      (s) => s.otp.invalidate.mockRejectedValueOnce(new Error('x')),
      ['memberships', 'revoke', 'mfa']
    ],
    [
      'the invitation',
      (s) => s.removal.withdrawInvitation.mockRejectedValueOnce(new Error('x')),
      ['memberships', 'revoke', 'mfa', 'otp', 'otp']
    ],
    [
      'the row',
      (s) => (s.directory?.deleteGuarded as jest.Mock).mockRejectedValueOnce(new Error('x')),
      ['memberships', 'revoke', 'mfa', 'otp', 'otp', 'invitation', 'status']
    ]
  ]

  // Scenario: one step fails, then the call is repeated. Expected: the first call reports the failure without removing the row early, and the repeat completes.
  it.each(failures)('completes on a repeat after %s failed', async (_n, fail, before) => {
    const s = build()
    fail(s)
    await expect(s.actions.deleteUser(REF, DASH)).rejects.toThrow()
    expect(s.calls).toEqual(before)
    s.calls.length = 0
    await s.actions.deleteUser(REF, DASH)
    expect(s.calls.filter((c) => c === 'delete')).toEqual(['delete'])
    expect(s.events.map((e) => e.outcome)).toEqual([
      'requested',
      'failed',
      'requested',
      'succeeded'
    ])
  })

  // Scenario: a workspace's only owner. Expected: auth.last_owner with its workspaces reaches the caller and nothing after the memberships runs.
  it('passes auth.last_owner with its workspaces through and stops', async () => {
    const s = build()
    const blocked = new AuthException(AUTH_ERROR_CODES.LAST_OWNER, { workspaces: [{ id: 'w1' }] })
    s.memberships.removeAllForUser.mockRejectedValueOnce(blocked)
    const error = (await s.actions.deleteUser(REF, DASH).catch((e: unknown) => e)) as AuthException
    expect(codeOf(error.getResponse())).toBe(AUTH_ERROR_CODES.LAST_OWNER)
    expect(JSON.stringify(error.getResponse())).toContain('w1')
    expect(s.calls).toEqual([])
  })

  // Scenario: the cache drop after the removal fails. Expected: the removal still succeeds and the hook is told.
  it('succeeds when the final cache drop fails', async () => {
    const after = jest.fn()
    const s = build({ hooks: { afterAccountDeletion: after } })
    s.accountStatus.invalidate
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new Error('x'))
    await expect(s.actions.deleteUser(REF, DASH)).resolves.toBeUndefined()
    await Promise.resolve()
    await Promise.resolve()
    expect(after).toHaveBeenCalledTimes(1)
  })
})

describe('deleteUser warnings', () => {
  afterEach(() => jest.restoreAllMocks())

  // Scenario: the final cache drop fails. Expected: one warning names the store failure and carries no error detail.
  it('warns once when the final cache drop fails', async () => {
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined)
    const s = build()
    s.accountStatus.invalidate
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new Error('secret detail'))
    await s.actions.deleteUser(REF, DASH)
    expect(warn.mock.calls).toEqual([['AUTH_STORE_FAILED cache_invalidation']])
  })

  // Scenario: the revocation after the row's removal fails. Expected: the removal still completes and one warning names the store failure without detail.
  it('warns once when the revocation after the removal fails', async () => {
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined)
    const s = build()
    s.removal.revokeSessions
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new Error('secret detail'))
    await s.actions.deleteUser(REF, DASH)
    expect(warn.mock.calls).toEqual([['AUTH_STORE_FAILED session_revocation']])
    expect(s.removal.logDeleted).toHaveBeenCalledTimes(1)
  })

  // Scenario: afterAccountDeletion throws. Expected: one warning names the hook and carries no error detail.
  it('warns once when afterAccountDeletion fails', async () => {
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined)
    const s = build({ hooks: { afterAccountDeletion: () => Promise.reject(new Error('secret')) } })
    await s.actions.deleteUser(REF, DASH)
    await new Promise((r) => setTimeout(r, 5))
    expect(warn.mock.calls).toEqual([['AUTH_HOOK_FAILED afterAccountDeletion']])
  })
})

describe('deleteUser afterAccountDeletion', () => {
  // Scenario: the host listens. Expected: it is told the id, tenant and address as stored, and the removal does not wait for it.
  it('tells the host without waiting for it', async () => {
    let finished = false
    const after = jest.fn().mockImplementation(async () => {
      await new Promise((r) => setTimeout(r, 20))
      finished = true
    })
    const s = build({ hooks: { afterAccountDeletion: after } })
    await s.actions.deleteUser(REF, DASH)
    await Promise.resolve()
    expect(after).toHaveBeenCalledWith(
      { id: 'u1', tenantId: 't1', email: 'Ann@Example.com' },
      expect.objectContaining({ tenantId: 't1' })
    )
    expect(finished).toBe(false)
    await new Promise((r) => setTimeout(r, 40))
  })

  // Scenario: the hook throws, and the hook rejects. Expected: the removal still succeeds.
  it.each([
    [
      (): never => {
        throw new Error('sync')
      }
    ],
    [(): Promise<never> => Promise.reject(new Error('async'))]
  ])('does not fail the removal when the hook fails %#', async (after) => {
    const s = build({ hooks: { afterAccountDeletion: after } })
    await expect(s.actions.deleteUser(REF, DASH)).resolves.toBeUndefined()
    await new Promise((r) => setTimeout(r, 5))
  })
})

describe('deleteUser against a role that changes', () => {
  const NOTHING = ['memberships', 'revoke', 'mfa', 'otp', 'status', 'delete']

  // Scenario: the account is promoted past the actor while beforeAccountDeletion runs. Expected: refused as insufficient role with no membership, session, record or row touched.
  it('refuses a promotion made while beforeAccountDeletion runs, before anything is removed', async () => {
    const promote: { run: () => void } = { run: () => undefined }
    const s = build({
      hooks: {
        beforeAccountDeletion: () => {
          promote.run()
          return { allowed: true }
        }
      }
    })
    promote.run = () => s.users.findById.mockResolvedValue(row({ role: 'OWNER' }))
    expect(await code(s.actions.deleteUser(REF, DASH))).toBe(AUTH_ERROR_CODES.INSUFFICIENT_ROLE)
    expect(s.calls.filter((c) => NOTHING.includes(c))).toEqual([])
  })

  // Scenario: the account is promoted past the actor after the teardown, so the directory answers role_changed. Expected: refused as insufficient role after one attempt, with no second removal and no cache drop after it.
  it('refuses a promotion the directory reports at the removal', async () => {
    const deleteGuarded = jest.fn().mockResolvedValue('role_changed')
    const s = build({ directory: { deleteGuarded } })
    deleteGuarded.mockImplementation(() => {
      s.users.findById.mockResolvedValue(row({ role: 'OWNER' }))
      return Promise.resolve('role_changed')
    })
    expect(await code(s.actions.deleteUser(REF, DASH))).toBe(AUTH_ERROR_CODES.INSUFFICIENT_ROLE)
    expect(deleteGuarded).toHaveBeenCalledTimes(1)
    expect(s.calls.filter((c) => c === 'status')).toHaveLength(1)
  })

  // Scenario: the role changes to one the actor still outranks, at the hook and again at the removal. Expected: each removal is made over the role read last, and the call succeeds.
  it('removes over the role read last when the actor still outranks it', async () => {
    const deleteGuarded = jest.fn().mockResolvedValueOnce('role_changed').mockResolvedValue('ok')
    const hooks = { beforeAccountDeletion: () => ({ allowed: true }) }
    const s = build({ found: row({ role: 'ADMIN' }), directory: { deleteGuarded }, hooks })
    s.users.findById
      .mockResolvedValueOnce(row({ role: 'ADMIN' }))
      .mockResolvedValueOnce(row({ role: 'MEMBER' }))
      .mockResolvedValueOnce(row({ role: 'MEMBER' }))
    await expect(s.actions.deleteUser(REF, OWNER)).resolves.toBeUndefined()
    expect(
      deleteGuarded.mock.calls.map(([p]) => (p as { expectedRole: string }).expectedRole)
    ).toEqual(['MEMBER', 'MEMBER'])
    expect(s.users.findById).toHaveBeenCalledTimes(3)
  })

  // Scenario: the directory keeps answering role_changed. Expected: three attempts, then a state conflict, and the status cache is not dropped again.
  it('gives up with a state conflict after three attempts', async () => {
    const deleteGuarded = jest.fn().mockResolvedValue('role_changed')
    const s = build({ directory: { deleteGuarded } })
    expect(await code(s.actions.deleteUser(REF, DASH))).toBe(
      AUTH_ERROR_CODES.ACCOUNT_STATE_CONFLICT
    )
    expect(deleteGuarded).toHaveBeenCalledTimes(3)
    expect(s.users.findById).toHaveBeenCalledTimes(5)
  })
})

describe('concurrent removals', () => {
  // Scenario: the last two OWNERs of a tenant are removed together, both past the early count. Expected: exactly one succeeds, the other is refused as the last admin, and one OWNER remains.
  it('refuses one of two removals of the last two administrators', async () => {
    const store = createInMemoryUserDirectoryStore()
    const seed = (n: string) =>
      store.seed({
        tenantId: 't1',
        email: `${n}@example.com`,
        name: n,
        role: 'OWNER',
        status: 'active',
        emailVerified: true,
        mfaEnabled: false,
        createdAt: new Date(0)
      })
    const [first, second] = [await seed('a'), await seed('b')]
    let arrived = 0
    let release: () => void = () => undefined
    const gate = new Promise<void>((resolve) => (release = resolve))
    const s = build({ directory: store.directory as never })
    s.users.findById.mockImplementation(({ id }: { id: string }) =>
      Promise.resolve(row({ id, role: 'OWNER', email: `${id}@example.com` }))
    )
    s.removal.revokeSessions.mockImplementation(async () => {
      arrived += 1
      if (arrived === 2) release()
      await gate
    })
    const done = await Promise.allSettled([
      s.actions.deleteUser({ tenantId: 't1', userId: first.id }, PLATFORM),
      s.actions.deleteUser({ tenantId: 't1', userId: second.id }, PLATFORM)
    ])
    const refused = done.filter((d) => d.status === 'rejected')
    expect(done.filter((d) => d.status === 'fulfilled')).toHaveLength(1)
    expect(refused).toHaveLength(1)
    expect(
      codeOf(((refused[0] as PromiseRejectedResult).reason as AuthException).getResponse())
    ).toBe(AUTH_ERROR_CODES.LAST_ADMIN)
    expect((await store.directory.count({ tenantId: 't1' })).byRole).toEqual({ OWNER: 1 })
  })
})

describe('deleteUser event of the removal', () => {
  // Scenario: the host has no afterAccountDeletion. Expected: the removal is still logged once, naming the account, after the cache drop.
  it('logs the removal when the host has no afterAccountDeletion', async () => {
    const s = build({ hooks: null })
    await s.actions.deleteUser(REF, DASH)
    expect(s.removal.logDeleted).toHaveBeenCalledTimes(1)
    expect(s.removal.logDeleted).toHaveBeenCalledWith({ userId: 'u1', tenantId: 't1' })
    expect(s.calls.slice(-2)).toEqual(['status', 'log'])
  })

  // Scenario: the event store refuses after the row is gone, as it does in required mode. Expected: the host's hook was told, the audit closes succeeded because the row is gone, and the refusal reaches the caller.
  it('tells afterAccountDeletion before a refused append raises', async () => {
    const after = jest.fn().mockResolvedValue(undefined)
    const refusal = new Error('event store down')
    const s = build({ hooks: { afterAccountDeletion: after } })
    s.removal.logDeleted.mockRejectedValue(refusal)
    await expect(s.actions.deleteUser(REF, DASH)).rejects.toBe(refusal)
    expect(after).toHaveBeenCalledTimes(1)
    expect(s.calls).toContain('delete')
    expect(s.events.map((e) => e.outcome)).toEqual(['requested', 'succeeded'])
  })

  // Scenario: the directory refuses, the host's hook refuses, and the directory throws while the account is still stored. Expected: nothing is logged.
  it('logs nothing when the removal does not happen', async () => {
    const refusals = [
      build({ directory: { deleteGuarded: jest.fn().mockResolvedValue('last_admin') } }),
      build({ hooks: { beforeAccountDeletion: () => ({ allowed: false }) } }),
      build({ directory: { deleteGuarded: jest.fn().mockRejectedValue(new Error('x')) } })
    ]
    for (const s of refusals) await expect(s.actions.deleteUser(REF, DASH)).rejects.toThrow()
    expect(refusals.map((s) => s.removal.logDeleted.mock.calls.length)).toEqual([0, 0, 0])
  })

  // Scenario: a blank tenant. Expected: refused as invalid before the sessions are touched.
  it('refuses a blank tenant before ending any session', async () => {
    const s = build()
    const blank = { tenantId: '', userId: 'u1' }
    expect(await code(s.actions.deleteUser(blank, PLATFORM))).toBe(AUTH_ERROR_CODES.VALIDATION)
    expect(s.removal.revokeSessions).not.toHaveBeenCalled()
  })
})

describe('deleteUser when the directory throws', () => {
  const FAILURE = new Error('connection lost')

  /** A directory that throws after `reread` is what the store answers about the account. */
  function lost(reread: () => Promise<unknown>, after = jest.fn()) {
    const deleteGuarded = jest.fn().mockImplementation(() => {
      s.users.findById.mockImplementation(reread)
      return Promise.reject(FAILURE)
    })
    const s = build({ directory: { deleteGuarded }, hooks: { afterAccountDeletion: after } })
    return { s, after, deleteGuarded }
  }

  // Scenario: the row is gone when the directory has thrown, as null and as undefined. Expected: the removal counts as done: audited as succeeded, logged, announced.
  it.each([[null], [undefined]])(
    'treats an account the store answers %s as removed',
    async (gone) => {
      const { s, after } = lost(() => Promise.resolve(gone))
      await expect(s.actions.deleteUser(REF, DASH)).resolves.toBeUndefined()
      expect(s.events.map((e) => e.outcome)).toEqual(['requested', 'succeeded'])
      expect(s.calls.slice(-2)).toEqual(['status', 'log'])
      await Promise.resolve()
      expect(after).toHaveBeenCalledTimes(1)
    }
  )

  // Scenario: the row is still there, a different row answers, the read throws, and a replica that lags (which answers as the first row, the account still stored). Expected: the directory's own error reaches the caller and nothing is logged or announced.
  it.each([
    ['the account is still stored', () => Promise.resolve(row())],
    ['another account answers', () => Promise.resolve(row({ id: 'u2' }))],
    ['the read throws', () => Promise.reject(new Error('read failed'))]
  ])('rethrows the directory error when %s', async (_name, reread) => {
    const { s, after } = lost(reread)
    await expect(s.actions.deleteUser(REF, DASH)).rejects.toBe(FAILURE)
    expect(s.events.map((e) => e.outcome)).toEqual(['requested', 'failed'])
    expect(s.removal.logDeleted).not.toHaveBeenCalled()
    await Promise.resolve()
    expect(after).not.toHaveBeenCalled()
  })

  // Scenario: the first attempt answers role_changed and the second throws after committing. Expected: the same rule applies on the later attempt.
  it('applies the same rule on an attempt after role_changed', async () => {
    const deleteGuarded = jest.fn().mockResolvedValueOnce('role_changed')
    const s = build({ directory: { deleteGuarded } })
    deleteGuarded.mockImplementationOnce(() => {
      s.users.findById.mockResolvedValue(null)
      return Promise.reject(FAILURE)
    })
    await expect(s.actions.deleteUser(REF, DASH)).resolves.toBeUndefined()
    expect(deleteGuarded).toHaveBeenCalledTimes(2)
    expect(s.removal.logDeleted).toHaveBeenCalledTimes(1)
  })

  // Scenario: the first attempt answers role_changed and the second throws with the account still stored. Expected: the directory's error reaches the caller and nothing is logged.
  it('rethrows the directory error on an attempt after role_changed while the account is stored', async () => {
    const deleteGuarded = jest.fn().mockResolvedValueOnce('role_changed').mockRejectedValue(FAILURE)
    const s = build({ directory: { deleteGuarded } })
    await expect(s.actions.deleteUser(REF, DASH)).rejects.toBe(FAILURE)
    expect(deleteGuarded).toHaveBeenCalledTimes(2)
    expect(s.events.map((e) => e.outcome)).toEqual(['requested', 'failed'])
    expect(s.removal.logDeleted).not.toHaveBeenCalled()
  })
})
