/**
 * @fileoverview `AccountSecurityActions`: what each action refuses before it reads anything, the order
 * of the write and the token bump, and that a failure is audited.
 *
 * @layer Test
 */

import { AUTH_ERROR_CODES, AuthException } from '@bymax-one/nest-auth'
import type { AdminAuditEvent } from '@bymax-one/nest-auth'

import { AccountSecurityActions } from './account-security-actions'
import { AdminAuditRunner } from './admin-audit-runner'

const HIERARCHY = { OWNER: ['ADMIN', 'MEMBER'], ADMIN: ['MEMBER'], MEMBER: [] }
const DASH = { plane: 'dashboard', userId: 'a1', role: 'ADMIN', tenantId: 't1' } as const
const REF = { tenantId: 't1', userId: 'u1' }

function row(over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: 'u1',
    tenantId: 't1',
    email: 'ann@example.com',
    name: 'Ann',
    role: 'MEMBER',
    status: 'active',
    emailVerified: false,
    mfaEnabled: true,
    oauthProvider: null,
    lastLoginAt: null,
    createdAt: '2026-01-01T00:00:00.000Z',
    ...over
  }
}

interface Setup {
  found?: Record<string, unknown> | null
  required?: boolean
  resolver?: boolean
  mfa?: boolean
  hook?: boolean
  /** The answers of the guarded verified-flag write, in order; absent builds a directory without it. */
  guarded?: string[]
  /** The rows each read after the first returns, in order. */
  reads?: Record<string, unknown>[]
  /** Builds the module without a user directory at all. */
  noDirectory?: boolean
  /** What the verification send answers, in order; `'throw'` makes it reject. */
  sends?: (boolean | 'throw')[]
}

/** The mocks of the status cache and of the verification send, which record their calls in order. */
function ordered(calls: string[], sends: (boolean | 'throw')[] = []) {
  const accountStatus = {
    invalidate: jest.fn().mockImplementation(() => (calls.push('drop'), Promise.resolve())),
    invalidateAccessTokens: jest
      .fn()
      .mockImplementation(() => (calls.push('bump'), Promise.resolve()))
  }
  const answersOfSend = [...sends]
  const verificationSend = {
    resend: jest.fn().mockImplementation(() => {
      calls.push('send')
      const next = answersOfSend.shift() ?? true
      return next === 'throw' ? Promise.reject(new Error('provider down')) : Promise.resolve(next)
    })
  }
  return { accountStatus, verificationSend }
}

/** The user repository and the directory with the guarded write the setup asks for. */
function stores(setup: Setup, calls: string[]) {
  const users = {
    findById: jest.fn().mockResolvedValue(setup.found === undefined ? row() : setup.found),
    updateEmailVerified: jest
      .fn()
      .mockImplementation(() => (calls.push('write'), Promise.resolve()))
  }
  for (const next of setup.reads ?? []) users.findById.mockResolvedValueOnce(next)
  const answers = [...(setup.guarded ?? [])]
  const guarded = jest.fn().mockImplementation(() => {
    calls.push('guarded')
    return Promise.resolve(answers.shift() ?? 'ok')
  })
  const directory = setup.guarded === undefined ? {} : { updateEmailVerifiedGuarded: guarded }
  return { users, guarded, directory }
}

function build(setup: Setup = {}) {
  const events: AdminAuditEvent[] = []
  const calls: string[] = []
  const runner = new AdminAuditRunner(
    setup.hook === false ? {} : { onAdminAction: (e: AdminAuditEvent): void => void events.push(e) }
  )
  const auth = {
    getAccountLockoutSeconds: jest.fn().mockResolvedValue(0),
    resendVerificationEmail: jest.fn().mockResolvedValue({ sent: true })
  }
  const { accountStatus, verificationSend } = ordered(calls, setup.sends)
  const { users, guarded, directory } = stores(setup, calls)
  const mfa = { resetMfa: jest.fn().mockResolvedValue(undefined) }
  const resolver = jest.fn()
  const options = {
    roles: { hierarchy: HIERARCHY },
    blockedStatuses: ['BANNED'],
    emailVerification: { required: setup.required ?? true },
    ...(setup.resolver === true ? { tenantIdResolver: resolver } : {})
  }

  const actions = new AccountSecurityActions(
    runner,
    auth as never,
    accountStatus as never,
    options as never,
    users as never,
    verificationSend as never,
    setup.mfa === false ? undefined : (mfa as never),
    setup.noDirectory === true ? undefined : (directory as never)
  )
  return {
    actions,
    events,
    calls,
    auth,
    accountStatus,
    users,
    mfa,
    guarded,
    verificationSend,
    resolver
  }
}

async function code(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise
  } catch (error) {
    return error instanceof AuthException
      ? (error.getResponse() as { error?: { code?: string } }).error?.code
      : error
  }
  return undefined
}

describe('resetMfa', () => {
  it('resets the factor of the account in its tenant and audits both events', async () => {
    const s = build()
    await s.actions.resetMfa(REF, DASH)
    expect(s.mfa.resetMfa).toHaveBeenCalledWith('u1', 'dashboard', 't1')
    expect(s.events.map((e) => [e.action, e.outcome])).toEqual([
      ['auth.user.mfa_reset', 'requested'],
      ['auth.user.mfa_reset', 'succeeded']
    ])
  })

  it('refuses a deployment without MFA before reading the account', async () => {
    const s = build({ mfa: false })
    expect(await code(s.actions.resetMfa(REF, DASH))).toBe(AUTH_ERROR_CODES.FEATURE_NOT_CONFIGURED)
    expect(s.users.findById).not.toHaveBeenCalled()
  })

  it('refuses a dashboard actor that names itself', async () => {
    const s = build()
    expect(await code(s.actions.resetMfa({ tenantId: 't1', userId: 'a1' }, DASH))).toBe(
      AUTH_ERROR_CODES.FORBIDDEN
    )
    expect(s.mfa.resetMfa).not.toHaveBeenCalled()
  })

  it('refuses an account whose role the actor does not outrank', async () => {
    const s = build({ found: row({ role: 'OWNER' }) })
    expect(await code(s.actions.resetMfa(REF, DASH))).toBe(AUTH_ERROR_CODES.INSUFFICIENT_ROLE)
    expect(s.mfa.resetMfa).not.toHaveBeenCalled()
  })

  it('audits a failed reset as failed', async () => {
    const s = build()
    s.mfa.resetMfa.mockRejectedValue(new Error('boom'))
    await expect(s.actions.resetMfa(REF, DASH)).rejects.toThrow('boom')
    expect(s.events.at(-1)?.outcome).toBe('failed')
  })
})

describe('requireReverification', () => {
  it('marks the address unverified, ends the access tokens, then drops the cached status', async () => {
    const s = build({ found: row({ emailVerified: true }) })
    const result = await s.actions.requireReverification(REF, DASH)
    expect(s.users.updateEmailVerified).toHaveBeenCalledWith({
      id: 'u1',
      tenantId: 't1',
      verified: false
    })
    expect(s.accountStatus.invalidate).toHaveBeenCalledWith({ userId: 'u1', tenantId: 't1' })
    expect(s.calls).toEqual(['write', 'bump', 'drop'])
    expect(result).toMatchObject({ id: 'u1', accessChanged: true })
    expect(result).not.toHaveProperty('sent')
    expect(s.events.map((e) => [e.action, e.outcome])).toEqual([
      ['auth.user.email_reverification_required', 'requested'],
      ['auth.user.email_reverification_required', 'succeeded']
    ])
  })

  it('marks the address and drops the cached status without ending a token when verification is not required', async () => {
    const s = build({ required: false, found: row({ emailVerified: true }) })
    const result = await s.actions.requireReverification(REF, DASH)
    expect(s.calls).toEqual(['write', 'drop'])
    expect(s.accountStatus.invalidateAccessTokens).not.toHaveBeenCalled()
    expect(result.accessChanged).toBe(false)
  })

  it('refuses a dashboard actor that names itself', async () => {
    const s = build()
    expect(
      await code(s.actions.requireReverification({ tenantId: 't1', userId: 'a1' }, DASH))
    ).toBe(AUTH_ERROR_CODES.FORBIDDEN)
    expect(s.users.updateEmailVerified).not.toHaveBeenCalled()
  })

  it('refuses an account whose role the actor does not outrank and writes nothing', async () => {
    const s = build({ found: row({ role: 'OWNER' }) })
    expect(await code(s.actions.requireReverification(REF, DASH))).toBe(
      AUTH_ERROR_CODES.INSUFFICIENT_ROLE
    )
    expect(s.calls).toEqual([])
  })

  it('reports a failed bump after the write and audits it as failed', async () => {
    const s = build()
    s.accountStatus.invalidateAccessTokens.mockRejectedValue(new Error('redis down'))
    await expect(s.actions.requireReverification(REF, DASH, { send: true })).rejects.toThrow(
      'redis down'
    )
    expect(s.users.updateEmailVerified).toHaveBeenCalledTimes(1)
    expect(s.verificationSend.resend).not.toHaveBeenCalled()
    expect(s.events.at(-1)?.outcome).toBe('failed')
  })

  it('ends the access tokens even when dropping the cached status fails, and audits the failure', async () => {
    const s = build()
    s.accountStatus.invalidate.mockRejectedValue(new Error('redis down'))
    await expect(s.actions.requireReverification(REF, DASH, { send: true })).rejects.toThrow(
      'redis down'
    )
    expect(s.accountStatus.invalidateAccessTokens).toHaveBeenCalledTimes(1)
    expect(s.verificationSend.resend).not.toHaveBeenCalled()
    expect(s.events.at(-1)?.outcome).toBe('failed')
  })

  it('does not send unless asked to', async () => {
    const s = build()
    await s.actions.requireReverification(REF, DASH)
    expect(s.verificationSend.resend).not.toHaveBeenCalled()
  })

  it('sends last, for the address of the ref tenant, and answers sent', async () => {
    const s = build()
    const result = await s.actions.requireReverification(REF, DASH, { send: true })
    expect(s.calls).toEqual(['write', 'bump', 'drop', 'send'])
    expect(s.verificationSend.resend).toHaveBeenCalledWith({
      tenantId: 't1',
      email: 'ann@example.com'
    })
    expect(result.sent).toBe(true)
  })

  it('answers sent false when the send hands nothing over', async () => {
    const s = build({ sends: [false] })
    expect((await s.actions.requireReverification(REF, DASH, { send: true })).sent).toBe(false)
  })

  it('answers no sent and sends nothing when the option is explicitly off', async () => {
    const s = build()
    const result = await s.actions.requireReverification(REF, DASH, { send: false })
    expect(result).not.toHaveProperty('sent')
    expect(s.verificationSend.resend).not.toHaveBeenCalled()
  })

  it('sends after the cache drop when verification is not required, without ending a token', async () => {
    const s = build({ required: false, found: row({ emailVerified: true }) })
    const result = await s.actions.requireReverification(REF, DASH, { send: true })
    expect(s.calls).toEqual(['write', 'drop', 'send'])
    expect(result.accessChanged).toBe(false)
    expect(result.sent).toBe(true)
  })

  it('fails and audits a failed send with the flag already written, and a repeat succeeds', async () => {
    const s = build({ sends: ['throw', true] })
    await expect(s.actions.requireReverification(REF, DASH, { send: true })).rejects.toThrow(
      'provider down'
    )
    expect(s.calls).toEqual(['write', 'bump', 'drop', 'send'])
    expect(s.events.at(-1)?.outcome).toBe('failed')
    const again = await s.actions.requireReverification(REF, DASH, { send: true })
    expect(again.sent).toBe(true)
    expect(s.events.at(-1)?.outcome).toBe('succeeded')
  })

  it('never asks the tenant resolver', async () => {
    const s = build({ resolver: true })
    await s.actions.requireReverification(REF, DASH, { send: true })
    expect(s.resolver).not.toHaveBeenCalled()
    expect(s.verificationSend.resend).toHaveBeenCalledWith(
      expect.objectContaining({ tenantId: 't1' })
    )
  })
})

describe('requireReverification on a directory with the guarded write', () => {
  const GUARDED = { tenantId: 't1', userId: 'u1', expectedRole: 'MEMBER', emailVerified: false }

  // Scenario: the directory implements the guarded write. Expected: it is judged on the flag the actor read, and the
  // unguarded write is not used.
  it('writes through the guarded write on the flag it read', async () => {
    const s = build({ found: row({ emailVerified: true }), guarded: ['ok'] })
    await s.actions.requireReverification(REF, DASH)
    expect(s.guarded).toHaveBeenCalledTimes(1)
    expect(s.guarded).toHaveBeenCalledWith({ ...GUARDED, expectedEmailVerified: true })
    expect(s.users.updateEmailVerified).not.toHaveBeenCalled()
    expect(s.calls).toEqual(['guarded', 'bump', 'drop'])
  })

  // Scenario: a verification completes between the read and the write. Expected: the write that lost is not
  // repeated on the stale flag; the account is read again and written on the flag it holds now.
  it('writes again on the flag it re-reads when a verification got there first', async () => {
    const s = build({
      found: row({ emailVerified: false }),
      guarded: ['email_verified_changed', 'ok'],
      reads: [row({ emailVerified: false }), row({ emailVerified: true })]
    })
    await s.actions.requireReverification(REF, DASH)
    expect(s.guarded.mock.calls.map(([p]) => p.expectedEmailVerified)).toEqual([false, true])
    expect(s.calls).toEqual(['guarded', 'guarded', 'bump', 'drop'])
  })

  // Scenario: the target is promoted between the read and the write. Expected: the write answers role_changed,
  // the account is read again, and an actor that no longer outranks it is refused with its flag untouched.
  it('refuses a target promoted above the actor between the read and the write', async () => {
    const s = build({
      guarded: ['role_changed'],
      reads: [row(), row({ role: 'OWNER' })]
    })
    expect(await code(s.actions.requireReverification(REF, DASH))).toBe(
      AUTH_ERROR_CODES.INSUFFICIENT_ROLE
    )
    expect(s.guarded).toHaveBeenCalledTimes(1)
    expect(s.accountStatus.invalidateAccessTokens).not.toHaveBeenCalled()
  })

  // Scenario: the role changes to one the actor still outranks. Expected: the write is repeated on the role it
  // holds now and succeeds.
  it('writes again on the role it re-reads while the actor still outranks it', async () => {
    const s = build({
      guarded: ['role_changed', 'ok'],
      reads: [row(), row({ role: 'ADMIN' })],
      found: row({ role: 'MEMBER' })
    })
    await s.actions.requireReverification({ ...REF }, { ...DASH, role: 'OWNER' })
    expect(s.guarded.mock.calls.map(([p]) => p.expectedRole)).toEqual(['MEMBER', 'ADMIN'])
  })

  // Scenario: the account is checked against the actor again after a lost write. Expected: a role the actor no
  // longer outranks stops the action before another write.
  it('checks the actor against the re-read row', async () => {
    const s = build({
      guarded: ['email_verified_changed', 'ok'],
      reads: [row(), row({ role: 'OWNER' })]
    })
    expect(await code(s.actions.requireReverification(REF, DASH))).toBe(
      AUTH_ERROR_CODES.INSUFFICIENT_ROLE
    )
    expect(s.guarded).toHaveBeenCalledTimes(1)
  })

  // Scenario: every attempt loses. Expected: three attempts, then a conflict, and nothing after the write.
  it('answers a conflict after three lost attempts and ends no token', async () => {
    const s = build({ guarded: Array(3).fill('email_verified_changed') })
    expect(await code(s.actions.requireReverification(REF, DASH))).toBe(
      AUTH_ERROR_CODES.ACCOUNT_STATE_CONFLICT
    )
    expect(s.guarded).toHaveBeenCalledTimes(3)
    expect(s.accountStatus.invalidateAccessTokens).not.toHaveBeenCalled()
    expect(s.events.at(-1)?.outcome).toBe('failed')
  })

  // Scenario: the directory no longer holds the account. Expected: not found, no token ended.
  it('answers not found when the directory has no such account', async () => {
    const s = build({ guarded: ['not_found'] })
    expect(await code(s.actions.requireReverification(REF, DASH))).toBe(
      AUTH_ERROR_CODES.USER_NOT_FOUND
    )
    expect(s.accountStatus.invalidateAccessTokens).not.toHaveBeenCalled()
  })

  // Scenario: the directory answers something the port does not define. Expected: an internal error, no token ended.
  it('answers internal on an answer the port does not define', async () => {
    const s = build({ guarded: ['bogus'] })
    expect(await code(s.actions.requireReverification(REF, DASH))).toBe(AUTH_ERROR_CODES.INTERNAL)
    expect(s.accountStatus.invalidateAccessTokens).not.toHaveBeenCalled()
  })

  // Scenario: no guarded write, or no directory. Expected: the unguarded write.
  it.each([
    ['a directory without the guarded write', {}],
    ['no directory', { noDirectory: true }]
  ])('falls back to the unguarded write with %s', async (_label, over) => {
    const s = build({ found: row({ emailVerified: true }), ...over })
    await s.actions.requireReverification(REF, DASH)
    expect(s.users.updateEmailVerified).toHaveBeenCalledWith({
      id: 'u1',
      tenantId: 't1',
      verified: false
    })
    expect(s.calls).toEqual(['write', 'bump', 'drop'])
  })
})

describe('resendVerification', () => {
  it('sends the code for an unverified account in the tenant of the ref and answers sent', async () => {
    const s = build()
    const result = await s.actions.resendVerification(REF, DASH)
    expect(s.verificationSend.resend).toHaveBeenCalledWith({
      tenantId: 't1',
      email: 'ann@example.com'
    })
    expect(s.auth.resendVerificationEmail).not.toHaveBeenCalled()
    expect(result).toMatchObject({ id: 'u1', sent: true })
    expect(s.events.map((e) => [e.action, e.outcome])).toEqual([
      ['auth.user.verification_resent', 'requested'],
      ['auth.user.verification_resent', 'succeeded']
    ])
  })

  it('answers sent false when the send hands nothing over', async () => {
    const s = build({ sends: [false] })
    expect((await s.actions.resendVerification(REF, DASH)).sent).toBe(false)
  })

  it('answers account_state_conflict for an already verified account and sends nothing', async () => {
    const s = build({ found: row({ emailVerified: true }) })
    expect(await code(s.actions.resendVerification(REF, DASH))).toBe(
      AUTH_ERROR_CODES.ACCOUNT_STATE_CONFLICT
    )
    expect(s.verificationSend.resend).not.toHaveBeenCalled()
    expect(s.events.at(-1)?.outcome).toBe('failed')
  })

  it('works for a deployment whose tenant comes from a request, without asking the resolver', async () => {
    const s = build({ resolver: true })
    const result = await s.actions.resendVerification(REF, DASH)
    expect(result.sent).toBe(true)
    expect(s.resolver).not.toHaveBeenCalled()
    expect(s.verificationSend.resend).toHaveBeenCalledWith(
      expect.objectContaining({ tenantId: 't1' })
    )
  })

  it('refuses an account whose role the actor does not outrank', async () => {
    const s = build({ found: row({ role: 'OWNER' }) })
    expect(await code(s.actions.resendVerification(REF, DASH))).toBe(
      AUTH_ERROR_CODES.INSUFFICIENT_ROLE
    )
    expect(s.verificationSend.resend).not.toHaveBeenCalled()
  })

  it('audits a failed send as failed', async () => {
    const s = build({ sends: ['throw'] })
    await expect(s.actions.resendVerification(REF, DASH)).rejects.toThrow('provider down')
    expect(s.events.at(-1)?.outcome).toBe('failed')
  })
})

describe('requireReverification send option', () => {
  // Scenario: send is neither a boolean nor absent, or the options are not an object. Expected:
  // auth.validation with no row written and no audit event opened.
  it.each([[{ send: 'true' }], [{ send: 1 }], [{ send: {} }], ['x'], [[true]]])(
    'refuses the options %p before anything is written',
    async (options) => {
      const s = build({ found: row({ emailVerified: true }) })
      expect(await code(s.actions.requireReverification(REF, DASH, options as never))).toBe(
        AUTH_ERROR_CODES.VALIDATION
      )
      expect(s.users.updateEmailVerified).not.toHaveBeenCalled()
      expect(s.verificationSend.resend).not.toHaveBeenCalled()
      expect(s.events).toEqual([])
    }
  )

  // Scenario: null options, an own undefined send and send false. Expected: no send and no `sent`.
  it.each([[null], [{ send: undefined }], [{ send: false }]])('reads %p as no send', async (o) => {
    const s = build()
    const result = await s.actions.requireReverification(REF, DASH, o as never)
    expect(result).not.toHaveProperty('sent')
    expect(s.verificationSend.resend).not.toHaveBeenCalled()
  })

  // Scenario: send true. Expected: the code is sent once, and `send` is read once.
  it('sends once for true and reads send once', async () => {
    const s = build()
    let reads = 0
    const options = {
      get send(): boolean {
        reads += 1
        return true
      }
    }
    const result = await s.actions.requireReverification(REF, DASH, options)
    expect(result).toHaveProperty('sent')
    expect(reads).toBe(1)
    expect(s.verificationSend.resend).toHaveBeenCalledTimes(1)
  })
})
