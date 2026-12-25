/**
 * @fileoverview `PlatformAdminCredentials`: who may reset a second factor, set a password and change
 * their own, what each does to the row, the sessions and the audit trail, and what it answers when the
 * deployment cannot do it.
 *
 * Every write runs against the in-memory platform store; the services behind it are doubles that record
 * how they were called.
 *
 * @layer Test
 */

import { Logger } from '@nestjs/common'

import { AUTH_ERROR_CODES, AuthException } from '@bymax-one/nest-auth'
import type { AdminAuditEvent, IPlatformUserRepository } from '@bymax-one/nest-auth'

import { createInMemoryPlatformUserStore } from '../testing/in-memory-platform-user-store'
import type { InMemoryPlatformUserStore } from '../testing/in-memory-platform-user-store'
import { AdminAuditRunner } from './admin-audit-runner'
import { PlatformAdminCredentials } from './platform-admin-credentials'
import type { PlatformCredentialAction } from './platform-admin-credentials'

const HIERARCHY = { SUPER: ['SUPPORT'], SUPPORT: [] as string[] }
const SUPER = { plane: 'platform', userId: 'caller', role: 'SUPER' } as const
const SUPPORT = { plane: 'platform', userId: 'support', role: 'SUPPORT' } as const
const DASHBOARD = { plane: 'dashboard', userId: 'd', role: 'ADMIN', tenantId: 't' } as const
const SYSTEM = { system: true, name: 'bootstrap' } as const
const CURRENT = 'current-Secret-0001'
const NEXT = 'next-Secret-0002'
const SID = '11111111-2222-4333-8444-555555555555'

interface Setup {
  hook?: boolean
  noHierarchy?: boolean
  enabled?: boolean
  repo?: boolean
  mfa?: boolean
  platformAuth?: boolean
  reauth?: boolean
  status?: string
  hash?: string
  prepare?: (plain: string) => Promise<string>
  /** A repository method the host did not implement. */
  without?: 'findById' | 'updateMfa' | 'updatePassword'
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
  const whole = store as IPlatformUserRepository
  const bare = new Proxy(whole, {
    get: (target, key) => (key === setup.without ? undefined : Reflect.get(target, key))
  })
  const repo = setup.repo === false ? undefined : bare
  const mfa = {
    resetMfa: jest.fn(async (id: string) => {
      await store.updateMfa(id, { mfaEnabled: false, mfaSecret: null, mfaRecoveryCodes: null })
    })
  }
  const auth = {
    revokeAllPlatformSessions: jest.fn().mockResolvedValue(undefined),
    revokeOtherPlatformSessions: jest.fn().mockResolvedValue(undefined)
  }
  const reauth = { assertReauthenticated: jest.fn().mockResolvedValue(undefined) }
  const passwords = { prepare: jest.fn(setup.prepare ?? (async () => 'NEW-HASH')) }
  const options = {
    roles:
      setup.noHierarchy === true
        ? { hierarchy: {} }
        : { hierarchy: {}, platformHierarchy: HIERARCHY },
    platform: { enabled: setup.enabled ?? true, mfa: 'optional', checkStatus: true },
    blockedStatuses: ['suspended']
  }
  const credentials = new PlatformAdminCredentials(
    runner,
    options as never,
    passwords,
    repo,
    setup.mfa === false ? undefined : (mfa as never),
    setup.platformAuth === false ? undefined : (auth as never),
    setup.reauth === false ? undefined : (reauth as never)
  )
  return { credentials, store, events, mfa, auth, reauth, passwords }
}

type World = ReturnType<typeof build>

let seeded = 0
async function seed(
  world: World,
  setup: { role?: string; status?: string; hash?: string; mfa?: boolean } = {}
) {
  seeded += 1
  return await world.store.seed({
    email: `u${seeded}@example.com`,
    name: `U${seeded}`,
    role: setup.role ?? 'SUPPORT',
    status: setup.status ?? 'active',
    mfaEnabled: setup.mfa ?? true,
    createdAt: new Date(Date.UTC(2030, 0, seeded)),
    passwordHash: setup.hash ?? 'OLD-HASH'
  })
}

const own = (id: string, role = 'SUPPORT') => ({ plane: 'platform' as const, userId: id, role })
const outcomes = (w: World): unknown[] => w.events.map((e) => e.outcome)
/** Counts the reads of one account row; call it after seeding, so the seed is not counted. */
const rowReads = (w: World) => jest.spyOn(w.store, 'findById')

describe('PlatformAdminCredentials.changeOwnPassword against a write that lands meanwhile', () => {
  const input = { currentPassword: CURRENT, newPassword: NEXT, sid: SID }

  /** Holds the hashing of the new password until `release` runs; every other password hashes at once. */
  function held() {
    let release: () => void = () => undefined
    const gate = new Promise<void>((resolve) => void (release = resolve))
    return {
      release: () => release(),
      prepare: async (plain: string): Promise<string> => {
        if (plain !== NEXT) return 'RECOVERY-HASH'
        await gate
        return 'NEW-HASH'
      }
    }
  }

  /** Runs the change, lets `meanwhile` happen while the new hash is made, and answers what the change did. */
  async function interleave(
    w: World,
    id: string,
    gate: ReturnType<typeof held>,
    meanwhile: () => Promise<void>
  ) {
    const pending = failure(() => w.credentials.changeOwnPassword(input, own(id)))
    await new Promise((resolve) => setImmediate(resolve))
    await meanwhile()
    gate.release()
    return await pending
  }

  /** A recovery that finished while the new hash was made is not undone: both calls cannot succeed. */
  it('refuses to overwrite a recovery password', async () => {
    const gate = held()
    const w = build({ prepare: gate.prepare })
    const me = await seed(w, { hash: 'STORED' })

    const error = await interleave(w, me.id, gate, async () => {
      await w.credentials.setPassword({ id: me.id, password: 'recovery-Secret-0003' }, SYSTEM)
    })

    expect(code(error)).toBe(AUTH_ERROR_CODES.ACCOUNT_STATE_CONFLICT)
    expect((await w.store.findById(me.id))?.passwordHash).toBe('RECOVERY-HASH')
    expect(w.auth.revokeOtherPlatformSessions).not.toHaveBeenCalled()
    expect(outcomes(w)).toEqual(['requested', 'requested', 'succeeded', 'failed'])
  })

  /** A suspension that finished meanwhile blocks the account, so the change is refused. */
  it('refuses once the account was suspended', async () => {
    const gate = held()
    const w = build({ prepare: gate.prepare })
    const me = await seed(w, { hash: 'STORED' })

    const error = await interleave(w, me.id, gate, async () => {
      await w.store.updateStatus(me.id, 'suspended')
    })

    expect(code(error)).toBe(AUTH_ERROR_CODES.FORBIDDEN)
    expect((await w.store.findById(me.id))?.passwordHash).toBe('STORED')
    expect(w.auth.revokeOtherPlatformSessions).not.toHaveBeenCalled()
  })

  /** An account removed meanwhile is not found, and nothing is written. */
  it('answers not found once the row is gone', async () => {
    const gate = held()
    const w = build({ prepare: gate.prepare })
    const me = await seed(w, { hash: 'STORED' })

    const error = await interleave(w, me.id, gate, async () => {
      jest.spyOn(w.store, 'findById').mockResolvedValue(null)
    })

    expect(code(error)).toBe(AUTH_ERROR_CODES.USER_NOT_FOUND)
    expect(w.auth.revokeOtherPlatformSessions).not.toHaveBeenCalled()
  })
})

describe('PlatformAdminCredentials.resetMfa', () => {
  /** An enrolled factor is removed and every session ends; the view read afterwards shows it gone. */
  it('removes the factor and answers the administrator as it stands', async () => {
    const w = build()
    const target = await seed(w)

    const view = await w.credentials.resetMfa({ id: target.id }, SUPER)

    expect(w.mfa.resetMfa).toHaveBeenCalledWith(target.id, 'platform')
    expect(view).toMatchObject({ id: target.id, mfaEnabled: false })
    expect(w.events.map((e) => e.action)).toEqual([
      'platform.admin.mfa_reset',
      'platform.admin.mfa_reset'
    ])
    expect(outcomes(w)).toEqual(['requested', 'succeeded'])
    expect(w.auth.revokeAllPlatformSessions).not.toHaveBeenCalled()
  })

  /** No factor enrolled still goes through the service, which ends the sessions itself. */
  it('goes through the service when no factor is enrolled', async () => {
    const w = build({ platformAuth: false })
    const target = await seed(w, { mfa: false })

    await expect(w.credentials.resetMfa({ id: target.id }, SYSTEM)).resolves.toMatchObject({
      mfaEnabled: false
    })
    expect(w.mfa.resetMfa).toHaveBeenCalledTimes(1)
  })

  /** An administrator may not reset its own factor, and the refusal comes before any read. */
  it('refuses an administrator naming itself', async () => {
    const w = build()
    const reads = rowReads(w)
    const error = await failure(() => w.credentials.resetMfa({ id: 'caller' }, SUPER))

    expect(code(error)).toBe(AUTH_ERROR_CODES.FORBIDDEN)
    expect(w.events).toEqual([])
    expect(reads).not.toHaveBeenCalled()
  })

  /** An unknown id answers 404 and the failed close is recorded. */
  it('answers not found for an unknown administrator', async () => {
    const w = build()
    const error = await failure(() => w.credentials.resetMfa({ id: 'ghost' }, SUPER))

    expect(code(error)).toBe(AUTH_ERROR_CODES.USER_NOT_FOUND)
    expect(outcomes(w)).toEqual(['requested', 'failed'])
    expect(w.mfa.resetMfa).not.toHaveBeenCalled()
  })

  /** A caller whose role does not include the target's is refused before the factor is touched. */
  it('refuses a target above the caller', async () => {
    const w = build()
    const target = await seed(w, { role: 'SUPER' })
    const error = await failure(() => w.credentials.resetMfa({ id: target.id }, SUPPORT))

    expect(code(error)).toBe(AUTH_ERROR_CODES.INSUFFICIENT_ROLE)
    expect(w.mfa.resetMfa).not.toHaveBeenCalled()
  })

  /** A host that configures no platform hierarchy grants an administrator reach over nobody. */
  it('refuses an administrator when the host configures no hierarchy', async () => {
    const w = build({ noHierarchy: true })
    const target = await seed(w)
    const error = await failure(() => w.credentials.resetMfa({ id: target.id }, SUPER))

    expect(code(error)).toBe(AUTH_ERROR_CODES.INSUFFICIENT_ROLE)
    expect(w.mfa.resetMfa).not.toHaveBeenCalled()
  })

  /** A deployment with no second factor answers 501 naming it, and records nothing. */
  it('answers 501 naming mfa before the audit', async () => {
    const w = build({ mfa: false })
    const error = await failure(() => w.credentials.resetMfa({ id: 'x' }, SUPER))

    expect(code(error)).toBe(AUTH_ERROR_CODES.FEATURE_NOT_CONFIGURED)
    expect((error.getResponse() as { error: { details: unknown } }).error.details).toEqual({
      missing: ['mfa']
    })
    expect(w.events).toEqual([])
  })

  /** Without an audit hook nothing is written. */
  it('answers 503 without the audit hook and resets nothing', async () => {
    const w = build({ hook: false })
    const target = await seed(w)
    const error = await failure(() => w.credentials.resetMfa({ id: target.id }, SUPER))

    expect(code(error)).toBe(AUTH_ERROR_CODES.AUDIT_UNAVAILABLE)
    expect(w.mfa.resetMfa).not.toHaveBeenCalled()
  })

  /** A reset that fails closes as failed and a repeat runs it again. */
  it('closes as failed when the service fails, and a repeat completes it', async () => {
    const w = build()
    const target = await seed(w)
    w.mfa.resetMfa.mockRejectedValueOnce(new Error('store down'))

    await expect(w.credentials.resetMfa({ id: target.id }, SUPER)).rejects.toThrow('store down')
    await expect(w.credentials.resetMfa({ id: target.id }, SUPER)).resolves.toMatchObject({
      mfaEnabled: false
    })
    expect(outcomes(w)).toEqual(['requested', 'failed', 'requested', 'succeeded'])
  })
})

describe('PlatformAdminCredentials.setPassword', () => {
  /** The hash is made by the library's own preparer, stored, and every session ends. */
  it('hashes, stores and ends every session', async () => {
    const w = build()
    const target = await seed(w)

    await w.credentials.setPassword({ id: target.id, password: NEXT }, SYSTEM)

    expect(w.passwords.prepare).toHaveBeenCalledWith(NEXT, 'password')
    expect((await w.store.findById(target.id))?.passwordHash).toBe('NEW-HASH')
    expect(w.auth.revokeAllPlatformSessions).toHaveBeenCalledWith(target.id)
    expect(w.events.map((e) => e.action)).toEqual([
      'platform.admin.password_set',
      'platform.admin.password_set'
    ])
  })

  /** Every administrator, whatever its role, is refused; so is a dashboard one. */
  it.each([[SUPER], [DASHBOARD]])('refuses %p before reading or recording', async (actor) => {
    const w = build()
    const target = await seed(w)
    const reads = rowReads(w)
    const error = await failure(() =>
      w.credentials.setPassword({ id: target.id, password: NEXT }, actor)
    )

    expect(code(error)).toBe(AUTH_ERROR_CODES.FORBIDDEN)
    expect(w.events).toEqual([])
    expect(w.passwords.prepare).not.toHaveBeenCalled()
    expect(reads).not.toHaveBeenCalled()
  })

  /** A password the sign-in could not take, or a bad id, is a validation failure. */
  it.each([
    [{ id: 'a', password: '   ' }],
    [{ id: 'a', password: 'x'.repeat(129) }],
    [{ id: 'a', password: 7 }],
    [{ id: 'a', password: '\ud800' }],
    [{ id: 3, password: NEXT }],
    [null]
  ])('refuses the input %p', async (input) => {
    const w = build()
    const error = await failure(() => w.credentials.setPassword(input, SYSTEM))

    expect(code(error)).toBe(AUTH_ERROR_CODES.VALIDATION)
    expect(w.events).toEqual([])
  })

  /** An unknown administrator answers 404 and nothing is hashed. */
  it('answers not found before hashing', async () => {
    const w = build()
    const error = await failure(() =>
      w.credentials.setPassword({ id: 'ghost', password: NEXT }, SYSTEM)
    )

    expect(code(error)).toBe(AUTH_ERROR_CODES.USER_NOT_FOUND)
    expect(w.passwords.prepare).not.toHaveBeenCalled()
  })

  /** Without the audit hook nothing is hashed or written. */
  it('answers 503 without the hook before any hash or write', async () => {
    const w = build({ hook: false })
    const target = await seed(w)
    const error = await failure(() =>
      w.credentials.setPassword({ id: target.id, password: NEXT }, SYSTEM)
    )

    expect(code(error)).toBe(AUTH_ERROR_CODES.AUDIT_UNAVAILABLE)
    expect(w.passwords.prepare).not.toHaveBeenCalled()
    expect((await w.store.findById(target.id))?.passwordHash).toBe('OLD-HASH')
  })

  /** A password the policy refuses is not stored. */
  it('stores nothing when the policy refuses the password', async () => {
    const w = build({
      prepare: async () => {
        throw new AuthException(AUTH_ERROR_CODES.PASSWORD_COMPROMISED)
      }
    })
    const target = await seed(w)
    const error = await failure(() =>
      w.credentials.setPassword({ id: target.id, password: NEXT }, SYSTEM)
    )

    expect(code(error)).toBe(AUTH_ERROR_CODES.PASSWORD_COMPROMISED)
    expect(outcomes(w)).toEqual(['requested', 'failed'])
    expect((await w.store.findById(target.id))?.passwordHash).toBe('OLD-HASH')
  })

  /** A sweep that failed after the write closes failed, and a repeat ends the sessions. */
  it('is completed by a repeat when the sessions could not be ended', async () => {
    const w = build()
    const target = await seed(w)
    w.auth.revokeAllPlatformSessions.mockRejectedValueOnce(new Error('store down'))

    await expect(
      w.credentials.setPassword({ id: target.id, password: NEXT }, SYSTEM)
    ).rejects.toThrow('store down')
    await w.credentials.setPassword({ id: target.id, password: NEXT }, SYSTEM)

    expect(outcomes(w)).toEqual(['requested', 'failed', 'requested', 'succeeded'])
    expect(w.auth.revokeAllPlatformSessions).toHaveBeenCalledTimes(2)
  })
})

describe('PlatformAdminCredentials.changeOwnPassword', () => {
  const input = { currentPassword: CURRENT, newPassword: NEXT, sid: SID }

  /** The current password is proved with the stored hash and the caller's session, then replaced. */
  it('proves the current password, stores the new hash and ends the other sessions', async () => {
    const w = build()
    const me = await seed(w, { hash: 'STORED' })

    await w.credentials.changeOwnPassword(input, own(me.id))

    expect(w.reauth.assertReauthenticated).toHaveBeenCalledWith(
      'platform',
      me.id,
      'STORED',
      CURRENT,
      undefined,
      SID
    )
    expect(w.passwords.prepare).toHaveBeenCalledWith(NEXT, 'newPassword')
    expect((await w.store.findById(me.id))?.passwordHash).toBe('NEW-HASH')
    expect(w.auth.revokeOtherPlatformSessions).toHaveBeenCalledWith(me.id, SID)
    expect(w.events.map((e) => e.action)).toEqual([
      'platform.admin.password_changed',
      'platform.admin.password_changed'
    ])
  })

  /** Without a `sid` nothing can be spared. */
  it('passes an absent sid on', async () => {
    const w = build()
    const me = await seed(w)

    await w.credentials.changeOwnPassword(
      { currentPassword: CURRENT, newPassword: NEXT },
      own(me.id)
    )

    expect(w.auth.revokeOtherPlatformSessions).toHaveBeenCalledWith(me.id, undefined)
    expect(w.reauth.assertReauthenticated).toHaveBeenCalledWith(
      'platform',
      me.id,
      'OLD-HASH',
      CURRENT,
      undefined,
      undefined
    )
  })

  /** Only a platform administrator changes its own password. */
  it.each([[SYSTEM], [DASHBOARD]])('refuses %p', async (actor) => {
    const w = build()
    const reads = rowReads(w)
    const error = await failure(() => w.credentials.changeOwnPassword(input, actor))

    expect(code(error)).toBe(AUTH_ERROR_CODES.FORBIDDEN)
    expect(w.events).toEqual([])
    expect(reads).not.toHaveBeenCalled()
  })

  /** A shape the sign-in could not take fails before anything is read. */
  it.each([
    [{ currentPassword: CURRENT, newPassword: NEXT, sid: 5 }],
    [{ currentPassword: '', newPassword: NEXT }],
    [{ currentPassword: CURRENT, newPassword: ' ' }],
    [{ currentPassword: CURRENT }],
    [undefined]
  ])('refuses the input %p', async (bad) => {
    const w = build()
    const reads = rowReads(w)
    const error = await failure(() => w.credentials.changeOwnPassword(bad, own('me')))

    expect(code(error)).toBe(AUTH_ERROR_CODES.VALIDATION)
    expect(w.events).toEqual([])
    expect(reads).not.toHaveBeenCalled()
  })

  /** A blocked account is refused before its password is checked. */
  it('refuses a blocked account without proving anything', async () => {
    const w = build()
    const me = await seed(w, { status: 'suspended' })
    const error = await failure(() => w.credentials.changeOwnPassword(input, own(me.id)))

    expect(code(error)).toBe(AUTH_ERROR_CODES.FORBIDDEN)
    expect(w.reauth.assertReauthenticated).not.toHaveBeenCalled()
  })

  /** An account with no hash to compare is a wrong password, never the recent-login branch. */
  it.each([[''], [undefined]])('refuses a stored hash of %p as a wrong password', async (hash) => {
    const w = build()
    const me = await seed(w)
    await w.store.updatePassword(me.id, hash as never)
    const error = await failure(() => w.credentials.changeOwnPassword(input, own(me.id)))

    expect(code(error)).toBe(AUTH_ERROR_CODES.INVALID_CREDENTIALS)
    expect(w.reauth.assertReauthenticated).not.toHaveBeenCalled()
    expect(w.passwords.prepare).not.toHaveBeenCalled()
  })

  /** A wrong current password stops everything: no hash, no write, no revocation. */
  it('stops at a wrong current password', async () => {
    const w = build()
    const me = await seed(w)
    w.reauth.assertReauthenticated.mockRejectedValueOnce(
      new AuthException(AUTH_ERROR_CODES.INVALID_CREDENTIALS)
    )
    const error = await failure(() => w.credentials.changeOwnPassword(input, own(me.id)))

    expect(code(error)).toBe(AUTH_ERROR_CODES.INVALID_CREDENTIALS)
    expect(w.passwords.prepare).not.toHaveBeenCalled()
    expect(w.auth.revokeOtherPlatformSessions).not.toHaveBeenCalled()
    expect(outcomes(w)).toEqual(['requested', 'failed'])
  })

  /** The new password is checked only after the current one was proved, and refused without a write. */
  it('stores nothing when the policy refuses the new password', async () => {
    const w = build({
      prepare: async () => {
        throw new AuthException(AUTH_ERROR_CODES.PASSWORD_COMPROMISED)
      }
    })
    const me = await seed(w)
    const error = await failure(() => w.credentials.changeOwnPassword(input, own(me.id)))

    expect(code(error)).toBe(AUTH_ERROR_CODES.PASSWORD_COMPROMISED)
    expect((await w.store.findById(me.id))?.passwordHash).toBe('OLD-HASH')
  })

  /** Without the hook the proof is not even attempted. */
  it('answers 503 without the hook before the proof', async () => {
    const w = build({ hook: false })
    const me = await seed(w)
    const error = await failure(() => w.credentials.changeOwnPassword(input, own(me.id)))

    expect(code(error)).toBe(AUTH_ERROR_CODES.AUDIT_UNAVAILABLE)
    expect(w.reauth.assertReauthenticated).not.toHaveBeenCalled()
  })

  /** A caller whose own row is gone is not found. */
  it('answers not found for a caller with no row', async () => {
    const w = build()
    const error = await failure(() => w.credentials.changeOwnPassword(input, own('ghost')))

    expect(code(error)).toBe(AUTH_ERROR_CODES.USER_NOT_FOUND)
  })

  /** The new password is stored even when the later revocation fails; the close says failed. */
  it('closes as failed when the revocation fails after the write', async () => {
    const w = build()
    const me = await seed(w)
    w.auth.revokeOtherPlatformSessions.mockRejectedValueOnce(new Error('store down'))

    await expect(w.credentials.changeOwnPassword(input, own(me.id))).rejects.toThrow('store down')

    expect((await w.store.findById(me.id))?.passwordHash).toBe('NEW-HASH')
    expect(outcomes(w)).toEqual(['requested', 'failed'])
  })
})

describe('PlatformAdminCredentials readiness', () => {
  const ACTIONS: PlatformCredentialAction[] = ['resetMfa', 'setPassword', 'changeOwnPassword']
  const CASES: [string, Setup, boolean[]][] = [
    ['everything bound', {}, [true, true, true]],
    ['the plane off', { enabled: false }, [false, false, false]],
    ['no repository', { repo: false }, [false, false, false]],
    ['no second-factor service', { mfa: false }, [false, true, true]],
    ['no platform sessions', { platformAuth: false }, [true, false, false]],
    ['no re-proof service', { reauth: false }, [true, true, false]]
  ]

  /** Each flag is exactly "the call would not answer 501". */
  it.each(CASES)('reports %s', (_name, setup, expected) => {
    const { credentials } = build(setup)

    expect(ACTIONS.map((a) => credentials.can(a))).toEqual(expected)
  })

  /** The part named in the 501 is the first the write lacks. */
  it.each([
    ['plane', { enabled: false }, 'platform'],
    ['repository', { repo: false }, 'repository'],
    ['sessions', { platformAuth: false }, 'platformAuth'],
    ['proof', { reauth: false }, 'reauthentication']
  ] as const)('names the %s a change of own password lacks', async (_n, setup, missing) => {
    const w = build(setup)
    const error = await failure(() =>
      w.credentials.changeOwnPassword({ currentPassword: CURRENT, newPassword: NEXT }, SUPER)
    )

    expect(code(error)).toBe(AUTH_ERROR_CODES.FEATURE_NOT_CONFIGURED)
    expect((error.getResponse() as { error: { details: unknown } }).error.details).toEqual({
      missing: [missing]
    })
    expect(w.events).toEqual([])
  })
})

describe('PlatformAdminCredentials repository methods', () => {
  const CALLS = {
    resetMfa: (w: World) => w.credentials.resetMfa({ id: 'x' }, SUPER),
    setPassword: (w: World) => w.credentials.setPassword({ id: 'x', password: NEXT }, SYSTEM),
    changeOwnPassword: (w: World) =>
      w.credentials.changeOwnPassword({ currentPassword: CURRENT, newPassword: NEXT }, SUPER)
  } as const
  const CASES = [
    ['resetMfa', 'findById'],
    ['resetMfa', 'updateMfa'],
    ['setPassword', 'findById'],
    ['setPassword', 'updatePassword'],
    ['changeOwnPassword', 'findById'],
    ['changeOwnPassword', 'updatePassword']
  ] as const

  /** The method the host left out is the one the 501 names, before any event or read. */
  it.each(CASES)('%s without %s answers 501 naming it', async (action, without) => {
    const w = build({ without })
    const reads = rowReads(w)
    const error = await failure(() => CALLS[action](w))

    expect(code(error)).toBe(AUTH_ERROR_CODES.FEATURE_NOT_CONFIGURED)
    expect((error.getResponse() as { error: { details: unknown } }).error.details).toEqual({
      missing: [without]
    })
    expect(w.events).toEqual([])
    expect(reads).not.toHaveBeenCalled()
    expect(w.credentials.can(action)).toBe(false)
  })

  /** A method another write needs does not switch this one off. */
  it('keeps the writes that do not end in the missing method', () => {
    expect(build({ without: 'updateMfa' }).credentials.can('setPassword')).toBe(true)
    expect(build({ without: 'updatePassword' }).credentials.can('resetMfa')).toBe(true)
  })
})

describe('PlatformAdminCredentials secrecy', () => {
  /** Neither password reaches a log line, an audit event or an error. */
  it('keeps both passwords out of logs, events and errors', async () => {
    const lines: unknown[] = []
    const spies = (['log', 'warn', 'error', 'debug', 'verbose'] as const).map((m) =>
      jest
        .spyOn(Logger.prototype, m)
        .mockImplementation((...args: unknown[]) => void lines.push(args))
    )
    const w = build()
    const me = await seed(w)
    const other = await seed(w)
    w.reauth.assertReauthenticated.mockRejectedValueOnce(
      new AuthException(AUTH_ERROR_CODES.INVALID_CREDENTIALS)
    )
    const wrong = await failure(() =>
      w.credentials.changeOwnPassword({ currentPassword: CURRENT, newPassword: NEXT }, own(me.id))
    )
    await w.credentials.changeOwnPassword(
      { currentPassword: CURRENT, newPassword: NEXT },
      own(me.id)
    )
    await w.credentials.setPassword({ id: other.id, password: NEXT }, SYSTEM)
    const invalid = await failure(() =>
      w.credentials.setPassword({ id: other.id, password: ' ' }, SYSTEM)
    )

    const seen = JSON.stringify([
      lines,
      w.events,
      wrong.getResponse(),
      invalid.getResponse(),
      wrong.message
    ])
    expect(seen).not.toContain(CURRENT)
    expect(seen).not.toContain(NEXT)
    spies.forEach((spy) => spy.mockRestore())
  })
})
