/**
 * @fileoverview `PlatformAdminActions`: who may write to which administrator, what each write does to the
 * row, the sessions and the audit trail, and what it answers when the deployment cannot do it.
 *
 * Every write runs against the in-memory platform store, so the compare-and-set and the last-holder rule are
 * the port's own and not a mock's.
 *
 * @layer Test
 */

import { AUTH_ERROR_CODES, AuthException } from '@bymax-one/nest-auth'
import type { AdminAuditEvent, IPlatformUserRepository } from '@bymax-one/nest-auth'

import { createInMemoryPlatformUserStore } from '../testing/in-memory-platform-user-store'
import type { InMemoryPlatformUserStore } from '../testing/in-memory-platform-user-store'
import { lostRaces } from '../__tests__/lost-races'
import { AdminAuditRunner } from './admin-audit-runner'
import { PlatformAdminActions } from './platform-admin-actions'
import type { PlatformAction } from './platform-admin-actions'

const HIERARCHY = { SUPER: ['SUPPORT'], SUPPORT: [] as string[], AUDITOR: [] as string[] }
const STATUSES = { active: 'active', suspended: 'suspended' }
const SUPER = { plane: 'platform', userId: 'caller', role: 'SUPER' } as const
const SUPPORT = { plane: 'platform', userId: 'support', role: 'SUPPORT' } as const
const SYSTEM = { system: true, name: 'bootstrap' } as const

interface Setup {
  hook?: boolean
  platformAuth?: boolean
  enabled?: boolean
  /** The plane is off but the hierarchy and the protected role are still given. */
  planeOff?: boolean
  /** The plane is on and no protected role is given. */
  noRole?: boolean
  /** The plane is on and the host configures no platform hierarchy. */
  noHierarchy?: boolean
  repo?: { [K in keyof IPlatformUserRepository]?: IPlatformUserRepository[K] | undefined } | null
}

async function failure(run: () => Promise<unknown>): Promise<AuthException> {
  try {
    await run()
  } catch (error) {
    return error as AuthException
  }
  throw new Error('expected a refusal')
}

const code = (error: AuthException): unknown =>
  (error.getResponse() as { error: { code: string } }).error.code

function build(setup: Setup = {}) {
  const events: AdminAuditEvent[] = []
  const runner = new AdminAuditRunner(
    setup.hook === false ? {} : { onAdminAction: (e: AdminAuditEvent): void => void events.push(e) }
  )
  const store: InMemoryPlatformUserStore = createInMemoryPlatformUserStore({
    emailTaken: () => new Error('taken')
  })
  const repo = (
    setup.repo === null ? undefined : { ...store, ...setup.repo }
  ) as IPlatformUserRepository
  const auth = {
    revokeAllPlatformSessions: jest.fn().mockResolvedValue(undefined),
    invalidatePlatformAccessTokens: jest.fn().mockResolvedValue(undefined)
  }
  const options = {
    roles:
      setup.enabled === false || setup.noHierarchy === true
        ? { hierarchy: {} }
        : { hierarchy: {}, platformHierarchy: HIERARCHY },
    platform: {
      enabled: setup.planeOff === true ? false : (setup.enabled ?? true),
      mfa: 'optional',
      checkStatus: true
    },
    blockedStatuses: ['suspended']
  }
  const actions = new PlatformAdminActions(
    runner,
    options as never,
    STATUSES,
    repo,
    setup.enabled === false || setup.noRole === true ? undefined : 'SUPER',
    setup.platformAuth === false ? undefined : (auth as never)
  )
  return { actions, store, events, auth }
}

let seeded = 0
async function seed(store: InMemoryPlatformUserStore, role: string, status = 'active') {
  seeded += 1
  return await store.seed({
    email: `u${seeded}@example.com`,
    name: `U${seeded}`,
    role,
    status,
    mfaEnabled: false,
    createdAt: new Date(Date.UTC(2030, 0, seeded)),
    passwordHash: 'HASH'
  })
}

describe('PlatformAdminActions.changeRole', () => {
  /** The row takes the role, the access tokens end, the audit says what was asked and what was done. */
  it('changes the role, ends the access tokens and audits', async () => {
    const { actions, store, events, auth } = build()
    await seed(store, 'SUPER')
    const target = await seed(store, 'SUPPORT')
    const out = await actions.changeRole({ id: target.id, role: 'AUDITOR' }, SYSTEM)
    expect(out.role).toBe('AUDITOR')
    expect(auth.invalidatePlatformAccessTokens).toHaveBeenCalledWith(target.id)
    expect(auth.revokeAllPlatformSessions).not.toHaveBeenCalled()
    expect(events.map((e) => [e.action, e.outcome])).toEqual([
      ['platform.admin.role_changed', 'requested'],
      ['platform.admin.role_changed', 'succeeded']
    ])
    expect(events[1]?.details).toMatchObject({ to: 'AUDITOR', unchanged: false })
  })

  /** A failure after the write is audited as failed and surfaced; the write stands, and a repeat completes it. */
  it('audits a failed token invalidation, keeps the role write and completes on a repeat', async () => {
    const { actions, store, auth, events } = build()
    await seed(store, 'SUPER')
    const target = await seed(store, 'SUPPORT')
    auth.invalidatePlatformAccessTokens.mockRejectedValueOnce(new Error('redis down'))
    await expect(actions.changeRole({ id: target.id, role: 'AUDITOR' }, SYSTEM)).rejects.toThrow(
      'redis down'
    )
    expect(events.map((e) => e.outcome)).toEqual(['requested', 'failed'])
    expect((await store.findById(target.id))?.role).toBe('AUDITOR')
    await actions.changeRole({ id: target.id, role: 'AUDITOR' }, SYSTEM)
    expect(events[3]?.outcome).toBe('succeeded')
    expect(events[3]?.details).toMatchObject({ unchanged: true })
  })

  /** A repeat with the role already held runs the write and ends the tokens again, and says nothing changed. */
  it('runs the same steps for the role already held', async () => {
    const { actions, store, events, auth } = build()
    await seed(store, 'SUPER')
    const target = await seed(store, 'SUPPORT')
    await actions.changeRole({ id: target.id, role: 'SUPPORT' }, SYSTEM)
    expect(auth.invalidatePlatformAccessTokens).toHaveBeenCalledTimes(1)
    expect(events[1]?.details).toMatchObject({ unchanged: true })
  })

  /** The port refuses the demotion of the last non-blocked holder of the protected role. */
  it('refuses to demote the last holder of the protected role', async () => {
    const { actions, store, auth } = build()
    const only = await seed(store, 'SUPER')
    const error = await failure(() => actions.changeRole({ id: only.id, role: 'SUPPORT' }, SYSTEM))
    expect(code(error)).toBe(AUTH_ERROR_CODES.LAST_ADMIN)
    expect(auth.invalidatePlatformAccessTokens).not.toHaveBeenCalled()
  })

  /** Two demotions started together on the last two holders: exactly one gets through. */
  it('lets exactly one of two concurrent demotions of the last two holders through', async () => {
    const { actions, store } = build()
    const a = await seed(store, 'SUPER')
    const b = await seed(store, 'SUPER')
    const results = await Promise.allSettled([
      actions.changeRole({ id: a.id, role: 'SUPPORT' }, SYSTEM),
      actions.changeRole({ id: b.id, role: 'SUPPORT' }, SYSTEM)
    ])
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1)
    const lost = results.find((r) => r.status === 'rejected') as PromiseRejectedResult
    expect(code(lost.reason as AuthException)).toBe(AUTH_ERROR_CODES.LAST_ADMIN)
  })

  /** A caller cannot change itself, nor grant a role its own does not include. */
  it.each([
    ['itself', { id: 'caller', role: 'SUPPORT' }, SUPER, AUTH_ERROR_CODES.FORBIDDEN],
    ['a role above its own', { id: 'x', role: 'SUPER' }, SUPPORT, AUTH_ERROR_CODES.FORBIDDEN]
  ])('refuses %s', async (_name, input, actor, expected) => {
    const { actions, store } = build()
    await seed(store, 'SUPER')
    const error = await failure(() => actions.changeRole(input, actor))
    expect(code(error)).toBe(expected)
  })

  /** A target whose role the caller's does not include is refused, an unrelated role as well as a higher one. */
  it.each([['SUPER'], ['AUDITOR']])('refuses a target holding %s', async (role) => {
    const { actions, store } = build()
    await seed(store, 'SUPER')
    const target = await seed(store, role)
    const error = await failure(() =>
      actions.changeRole({ id: target.id, role: 'SUPPORT' }, SUPPORT)
    )
    expect(code(error)).toBe(AUTH_ERROR_CODES.INSUFFICIENT_ROLE)
  })

  /** The reach is checked again on the row a lost race re-reads: a target moved to an unrelated role in between is refused. */
  it('checks the reach again on a re-read row', async () => {
    const held: { store?: InMemoryPlatformUserStore } = {}
    const repo = {
      // The first write loses: another administrator moves the target to AUDITOR under it.
      updateRole: jest.fn(async (p: { userId: string; expectedStatus: string }) => {
        const store = held.store as InMemoryPlatformUserStore
        await store.updateRole?.({ ...p, expectedRole: 'SUPPORT', role: 'AUDITOR' })
        return 'role_changed' as const
      })
    }
    const { actions, store } = build({ repo: repo as never })
    held.store = store
    await seed(store, 'SUPER')
    const target = await seed(store, 'SUPPORT')
    const error = await failure(() =>
      actions.changeRole({ id: target.id, role: 'SUPPORT' }, SUPPORT)
    )
    expect(code(error)).toBe(AUTH_ERROR_CODES.INSUFFICIENT_ROLE)
    expect(repo.updateRole).toHaveBeenCalledTimes(1)
  })

  /** A write that keeps losing the race gives up with a conflict. */
  it('answers a conflict after three lost races', async () => {
    const repo = { updateRole: lostRaces('role_changed') }
    const { actions, store } = build({ repo })
    await seed(store, 'SUPER')
    const target = await seed(store, 'SUPPORT')
    const error = await failure(() =>
      actions.changeRole({ id: target.id, role: 'AUDITOR' }, SYSTEM)
    )
    expect(code(error)).toBe(AUTH_ERROR_CODES.ACCOUNT_STATE_CONFLICT)
    expect(repo.updateRole).toHaveBeenCalledTimes(3)
  })

  /** An unknown role and a missing id are refused before the audit. */
  it.each([[{ id: 'x', role: 'NOPE' }], [{ id: 'x' }], [{ role: 'SUPPORT' }], [null]])(
    'refuses the input %j before the audit',
    async (input) => {
      const { actions, events } = build()
      const error = await failure(() => actions.changeRole(input, SYSTEM))
      expect(code(error)).toBe(AUTH_ERROR_CODES.VALIDATION)
      expect(events).toEqual([])
    }
  )
})

describe('PlatformAdminActions.suspend', () => {
  /** The row is suspended and every session ends. */
  it('suspends and revokes every session', async () => {
    const { actions, store, auth, events } = build()
    await seed(store, 'SUPER')
    const target = await seed(store, 'SUPPORT')
    const out = await actions.suspend({ id: target.id, reason: 'left the team' }, SUPER)
    expect(out.status).toBe('suspended')
    expect(out.isBlocked).toBe(true)
    expect(auth.revokeAllPlatformSessions).toHaveBeenCalledWith(target.id)
    expect(events[0]?.details).toEqual({ reason: 'left the team' })
    expect(events[1]?.details).toMatchObject({ unchanged: false })
  })

  /** A repeat still revokes, so a first call that wrote and then failed on the session store is completed. */
  it('revokes again for an administrator already suspended', async () => {
    const { actions, store, auth, events } = build()
    await seed(store, 'SUPER')
    const target = await seed(store, 'SUPPORT', 'suspended')
    await actions.suspend({ id: target.id }, SYSTEM)
    expect(auth.revokeAllPlatformSessions).toHaveBeenCalledTimes(1)
    expect(events[1]).toMatchObject({ outcome: 'succeeded', details: { unchanged: true } })
  })

  /** A status the host set for another reason is never overwritten. */
  it('refuses a status that is neither the active nor the suspended one', async () => {
    const { actions, store, auth } = build()
    await seed(store, 'SUPER')
    const target = await seed(store, 'SUPPORT', 'pending')
    const error = await failure(() => actions.suspend({ id: target.id }, SYSTEM))
    expect(code(error)).toBe(AUTH_ERROR_CODES.ACCOUNT_STATE_CONFLICT)
    expect(auth.revokeAllPlatformSessions).not.toHaveBeenCalled()
  })

  /** Two suspensions started together on the last two holders: exactly one gets through. */
  it('lets exactly one of two concurrent suspensions of the last two holders through', async () => {
    const { actions, store } = build()
    const a = await seed(store, 'SUPER')
    const b = await seed(store, 'SUPER')
    const results = await Promise.allSettled([
      actions.suspend({ id: a.id }, SYSTEM),
      actions.suspend({ id: b.id }, SYSTEM)
    ])
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1)
    const lost = results.find((r) => r.status === 'rejected') as PromiseRejectedResult
    expect(code(lost.reason as AuthException)).toBe(AUTH_ERROR_CODES.LAST_ADMIN)
  })

  /** A caller never suspends itself. */
  it('refuses a self-suspension', async () => {
    const { actions, store } = build()
    await seed(store, 'SUPER')
    const error = await failure(() => actions.suspend({ id: 'caller' }, SUPER))
    expect(code(error)).toBe(AUTH_ERROR_CODES.FORBIDDEN)
  })

  /** A failure after the write is audited as failed and surfaced; the write stands. */
  it('audits a failed revocation and keeps the write', async () => {
    const { actions, store, auth, events } = build()
    await seed(store, 'SUPER')
    const target = await seed(store, 'SUPPORT')
    auth.revokeAllPlatformSessions.mockRejectedValueOnce(new Error('redis down'))
    await expect(actions.suspend({ id: target.id }, SYSTEM)).rejects.toThrow('redis down')
    expect(events[1]?.outcome).toBe('failed')
    expect((await store.findById(target.id))?.status).toBe('suspended')
  })

  /** A reason over 500 characters is refused. */
  it('refuses an over-long or mistyped reason', async () => {
    const { actions } = build()
    for (const reason of ['x'.repeat(501), 7]) {
      const error = await failure(() => actions.suspend({ id: 'x', reason }, SYSTEM))
      expect(code(error)).toBe(AUTH_ERROR_CODES.VALIDATION)
    }
  })

  /** With no platform hierarchy configured nothing is granted: an administrator reaches no one. */
  it('refuses an administrator when the host configures no platform hierarchy', async () => {
    const { actions, store } = build({ noHierarchy: true })
    const target = await seed(store, 'SUPPORT')
    const error = await failure(() => actions.suspend({ id: target.id }, SUPER))
    expect(code(error)).toBe(AUTH_ERROR_CODES.INSUFFICIENT_ROLE)
  })
})

describe('PlatformAdminActions.reactivate', () => {
  /** The write and the sessions both go through the same store, so a test can see which came first. */
  function watched() {
    const held: { store?: InMemoryPlatformUserStore } = {}
    const repo = {
      updateStatusGuarded: jest.fn(
        async (p: Parameters<NonNullable<IPlatformUserRepository['updateStatusGuarded']>>[0]) =>
          await (held.store as InMemoryPlatformUserStore).updateStatusGuarded?.(p)
      )
    }
    const built = build({ repo: repo as never })
    held.store = built.store
    return { ...built, repo }
  }

  /** A suspended account loses its sessions before the active status is written, so none can come back. */
  it('revokes the sessions before it writes the active status', async () => {
    const { actions, store, auth, repo } = watched()
    await seed(store, 'SUPER')
    const target = await seed(store, 'SUPPORT', 'suspended')
    const out = await actions.reactivate({ id: target.id }, SYSTEM)
    expect(out.status).toBe('active')
    expect(auth.revokeAllPlatformSessions).toHaveBeenCalledWith(target.id)
    expect(auth.revokeAllPlatformSessions.mock.invocationCallOrder[0]).toBeLessThan(
      repo.updateStatusGuarded.mock.invocationCallOrder[0] as number
    )
  })

  /** A suspension whose sweep failed is repaired by the reactivation that follows it. */
  it('sweeps the sessions a failed suspension left behind', async () => {
    const { actions, store, auth, repo } = watched()
    await seed(store, 'SUPER')
    const target = await seed(store, 'SUPPORT')
    auth.revokeAllPlatformSessions.mockRejectedValueOnce(new Error('redis down'))
    await expect(actions.suspend({ id: target.id }, SYSTEM)).rejects.toThrow('redis down')
    await actions.reactivate({ id: target.id }, SYSTEM)
    expect(auth.revokeAllPlatformSessions).toHaveBeenCalledTimes(2)
    expect(auth.revokeAllPlatformSessions.mock.invocationCallOrder[1]).toBeLessThan(
      repo.updateStatusGuarded.mock.invocationCallOrder[1] as number
    )
  })

  /** A sweep that fails leaves the account suspended, fails the call and closes the event as failed. */
  it('stays suspended and fails when the sweep fails', async () => {
    const { actions, store, auth, events, repo } = watched()
    await seed(store, 'SUPER')
    const target = await seed(store, 'SUPPORT', 'suspended')
    auth.revokeAllPlatformSessions.mockRejectedValueOnce(new Error('redis down'))
    await expect(actions.reactivate({ id: target.id }, SYSTEM)).rejects.toThrow('redis down')
    expect((await store.findById(target.id))?.status).toBe('suspended')
    expect(repo.updateStatusGuarded).not.toHaveBeenCalled()
    expect(events[1]?.outcome).toBe('failed')
  })

  /** A refused sweep row (503) leaves the administrator suspended with its sessions ended; a repeat completes. */
  it('stays suspended on a refused sweep row and a repeat completes the reactivation', async () => {
    const { actions, store, auth, events, repo } = watched()
    await seed(store, 'SUPER')
    const target = await seed(store, 'SUPPORT', 'suspended')
    const refusal = new AuthException(AUTH_ERROR_CODES.SERVICE_UNAVAILABLE)
    auth.revokeAllPlatformSessions.mockRejectedValueOnce(refusal)
    await expect(actions.reactivate({ id: target.id }, SYSTEM)).rejects.toBe(refusal)
    expect((await store.findById(target.id))?.status).toBe('suspended')
    expect(repo.updateStatusGuarded).not.toHaveBeenCalled()
    expect(events.at(-1)?.outcome).toBe('failed')
    await actions.reactivate({ id: target.id }, SYSTEM)
    expect((await store.findById(target.id))?.status).toBe('active')
    expect(events.at(-1)?.outcome).toBe('succeeded')
  })

  /** An active account keeps its sessions: the sweep is only for a suspended row. */
  it('revokes nothing for an active administrator', async () => {
    const { actions, store, auth } = watched()
    await seed(store, 'SUPER')
    const target = await seed(store, 'SUPPORT')
    await actions.reactivate({ id: target.id }, SYSTEM)
    expect(auth.revokeAllPlatformSessions).not.toHaveBeenCalled()
  })

  /** A caller that does not reach the target ends nothing: the sweep comes after the reach check. */
  it('revokes nothing for a target the caller does not reach', async () => {
    const { actions, store, auth } = watched()
    await seed(store, 'SUPER')
    const target = await seed(store, 'AUDITOR', 'suspended')
    const error = await failure(() => actions.reactivate({ id: target.id }, SUPPORT))
    expect(code(error)).toBe(AUTH_ERROR_CODES.INSUFFICIENT_ROLE)
    expect(auth.revokeAllPlatformSessions).not.toHaveBeenCalled()
  })

  /** A lost race re-reads the row, and a row still suspended is swept again before the next write. */
  it('sweeps again on the row a lost race re-reads', async () => {
    const { actions, store, auth } = build({
      repo: { updateStatusGuarded: jest.fn().mockResolvedValueOnce('status_changed') }
    })
    await seed(store, 'SUPER')
    const target = await seed(store, 'SUPPORT', 'suspended')
    await expect(actions.reactivate({ id: target.id }, SYSTEM)).rejects.toBeInstanceOf(
      AuthException
    )
    expect(auth.revokeAllPlatformSessions).toHaveBeenCalledTimes(2)
  })

  /** A blocked administrator holding a live token must not lift its own block; no audit event opens. */
  it('refuses a self-reactivation before any audit event', async () => {
    const { actions, store, events } = build()
    await seed(store, 'SUPER', 'suspended')
    const error = await failure(() => actions.reactivate({ id: 'caller' }, SUPER))
    expect(code(error)).toBe(AUTH_ERROR_CODES.FORBIDDEN)
    expect(events).toEqual([])
  })

  /** An active administrator is a success that changed nothing. */
  it('is a success for an active administrator', async () => {
    const { actions, store, events } = build()
    await seed(store, 'SUPER')
    const target = await seed(store, 'SUPPORT')
    await actions.reactivate({ id: target.id }, SYSTEM)
    expect(events[1]?.details).toMatchObject({ unchanged: true })
  })

  /** Any other status is the host's own, and is refused. */
  it('refuses a status the host set', async () => {
    const { actions, store } = build()
    await seed(store, 'SUPER')
    const target = await seed(store, 'SUPPORT', 'pending')
    const error = await failure(() => actions.reactivate({ id: target.id }, SYSTEM))
    expect(code(error)).toBe(AUTH_ERROR_CODES.ACCOUNT_STATE_CONFLICT)
  })
})

describe('PlatformAdminActions.revokeSessions', () => {
  /** A caller may end its own sessions. */
  it('ends the sessions of the caller itself', async () => {
    const { actions, store, auth } = build()
    const me = await seed(store, 'SUPER')
    await actions.revokeSessions({ id: me.id }, { ...SUPER, userId: me.id })
    expect(auth.revokeAllPlatformSessions).toHaveBeenCalledWith(me.id)
  })

  /** The reach applies: an unrelated role is refused. */
  it('refuses a target the caller does not reach', async () => {
    const { actions, store, auth } = build()
    const target = await seed(store, 'AUDITOR')
    const error = await failure(() => actions.revokeSessions({ id: target.id }, SUPPORT))
    expect(code(error)).toBe(AUTH_ERROR_CODES.INSUFFICIENT_ROLE)
    expect(auth.revokeAllPlatformSessions).not.toHaveBeenCalled()
  })
})

describe('PlatformAdminActions reads and refusals', () => {
  /** An unknown id answers 404 and a row whose id differs answers a fault. */
  it('answers not found, and a fault for a row that is not the one asked for', async () => {
    const { actions } = build()
    const missing = await failure(() => actions.reactivate({ id: 'nope' }, SYSTEM))
    expect(code(missing)).toBe(AUTH_ERROR_CODES.USER_NOT_FOUND)
    const other = build()
    const row = await seed(other.store, 'SUPPORT')
    const wrong = build({
      repo: {
        findById: async () => ({ ...(await other.store.findById(row.id)), id: 'other' }) as never
      }
    })
    const fault = await failure(() => wrong.actions.reactivate({ id: row.id }, SYSTEM))
    expect(code(fault)).toBe(AUTH_ERROR_CODES.INTERNAL)
  })

  /** A caller of the dashboard plane never reaches the platform writes. */
  it('refuses a dashboard caller', async () => {
    const { actions } = build()
    const dash = { plane: 'dashboard', userId: 'a', role: 'ADMIN', tenantId: 't' } as const
    const error = await failure(() => actions.suspend({ id: 'x' }, dash))
    expect(code(error)).toBe(AUTH_ERROR_CODES.FORBIDDEN)
  })

  /** Without an audit hook the write is refused before it is made. */
  it('refuses a write without an audit hook, before the store', async () => {
    const { actions, store } = build({ hook: false })
    const target = await seed(store, 'SUPPORT')
    const error = await failure(() => actions.suspend({ id: target.id }, SYSTEM))
    expect(code(error)).toBe(AUTH_ERROR_CODES.AUDIT_UNAVAILABLE)
    expect((await store.findById(target.id))?.status).toBe('active')
  })
})

describe('PlatformAdminActions 501 and capability flags', () => {
  const ACTIONS: PlatformAction[] = ['changeRole', 'suspend', 'reactivate', 'revokeSessions']
  const call = (a: PlatformAdminActions, action: PlatformAction): Promise<unknown> => {
    const input = { id: 'x', role: 'SUPPORT' }
    return {
      changeRole: () => a.changeRole(input, SYSTEM),
      suspend: () => a.suspend(input, SYSTEM),
      reactivate: () => a.reactivate(input, SYSTEM),
      revokeSessions: () => a.revokeSessions(input, SYSTEM)
    }[action]()
  }
  const SETUPS: [string, Setup][] = [
    ['everything', {}],
    ['no platform sessions', { platformAuth: false }],
    ['plane disabled', { enabled: false }],
    ['no repository', { repo: null }],
    ['no updateRole', { repo: { updateRole: undefined } }],
    ['no updateStatusGuarded', { repo: { updateStatusGuarded: undefined } }]
  ]

  /** A flag is true exactly when the call does not answer 501, and the 501 is answered before the audit. */
  it.each(SETUPS.flatMap(([name, setup]) => ACTIONS.map((a) => [name, setup, a] as const)))(
    'flag and call agree: %s, %s',
    async (_name, setup, action) => {
      const { actions, events } = build(setup)
      let refused: AuthException | undefined
      try {
        await call(actions, action)
      } catch (error) {
        refused = error as AuthException
      }
      const is501 =
        refused !== undefined && code(refused) === AUTH_ERROR_CODES.FEATURE_NOT_CONFIGURED
      expect(actions.can(action)).toBe(!is501)
      if (is501) expect(events).toEqual([])
    }
  )

  /** The 501 names what is missing. */
  it.each([
    [{ platformAuth: false }, 'suspend', 'platformAuth'],
    [{ platformAuth: false }, 'changeRole', 'platformAuth'],
    [{ planeOff: true }, 'suspend', 'platform'],
    [{ planeOff: true }, 'reactivate', 'platform'],
    [{ noRole: true }, 'suspend', 'platform'],
    [{ noRole: true }, 'reactivate', 'platform'],
    [{ enabled: false }, 'changeRole', 'platform'],
    [{ enabled: false }, 'revokeSessions', 'platform'],
    [{ platformAuth: false }, 'reactivate', 'platformAuth'],
    [{ repo: null }, 'revokeSessions', 'repository'],
    [{ repo: { updateRole: undefined } }, 'changeRole', 'updateRole']
  ] as const)('names the missing part %j', async (setup, action, missing) => {
    const { actions } = build(setup as Setup)
    const error = await failure(() => call(actions, action))
    expect(error.getResponse()).toMatchObject({ error: { details: { missing: [missing] } } })
  })

  /** Every call reads the row through `findById`, so a repository without it is refused before the audit. */
  it.each(ACTIONS)(
    'answers 501 naming findById for %s, with the flag false and no audit event',
    async (action) => {
      const { actions, events } = build({ repo: { findById: undefined } })
      const error = await failure(() => call(actions, action))
      expect(code(error)).toBe(AUTH_ERROR_CODES.FEATURE_NOT_CONFIGURED)
      expect(error.getResponse()).toMatchObject({ error: { details: { missing: ['findById'] } } })
      expect(actions.can(action)).toBe(false)
      expect(events).toEqual([])
    }
  )
})

describe('PlatformAdminActions audit trail and input bounds', () => {
  /** Each action names its own event and the administrator it targets; a reactivation reports what it changed. */
  it('opens each event under its action name against the platform user', async () => {
    const { actions, store, events } = build()
    await seed(store, 'SUPER')
    const target = await seed(store, 'SUPPORT')
    await actions.suspend({ id: target.id }, SYSTEM)
    await actions.reactivate({ id: target.id }, SYSTEM)
    await actions.revokeSessions({ id: target.id }, SYSTEM)
    const opened = events.filter((e) => e.outcome === 'requested')
    expect(opened.map((e) => e.action)).toEqual([
      'platform.admin.suspended',
      'platform.admin.reactivated',
      'platform.admin.sessions_revoked'
    ])
    expect(
      opened.every((e) => e.target?.type === 'platform_user' && e.target.id === target.id)
    ).toBe(true)
    expect(events[3]?.details).toMatchObject({ unchanged: false })
    expect(events[5]?.details).toBeUndefined()
  })

  /** The reason may hold exactly 500 characters and no more. */
  it('accepts a reason of 500 characters and refuses 501', async () => {
    const { actions, store } = build()
    await seed(store, 'SUPER')
    const target = await seed(store, 'SUPPORT')
    await expect(
      actions.suspend({ id: target.id, reason: 'r'.repeat(500) }, SYSTEM)
    ).resolves.toMatchObject({ id: target.id })
    const error = await failure(() =>
      actions.suspend({ id: target.id, reason: 'r'.repeat(501) }, SYSTEM)
    )
    expect(code(error)).toBe(AUTH_ERROR_CODES.VALIDATION)
  })

  /** A system caller that carries a user id equal to the target's is still not refused as itself. */
  it('lets a system caller act on a target whose id it also carries', async () => {
    const { actions, store } = build()
    await seed(store, 'SUPER')
    const target = await seed(store, 'SUPPORT')
    const system = { system: true, name: 'bootstrap', userId: target.id } as never
    await expect(actions.suspend({ id: target.id }, system)).resolves.toMatchObject({
      id: target.id
    })
  })
})
