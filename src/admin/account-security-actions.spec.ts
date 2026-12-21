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
  const accountStatus = {
    invalidateAccessTokens: jest
      .fn()
      .mockImplementation(() => (calls.push('bump'), Promise.resolve()))
  }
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
  const mfa = { resetMfa: jest.fn().mockResolvedValue(undefined) }
  const options = {
    roles: { hierarchy: HIERARCHY },
    blockedStatuses: ['BANNED'],
    emailVerification: { required: setup.required ?? true },
    ...(setup.resolver === true ? { tenantIdResolver: jest.fn() } : {})
  }
  const actions = new AccountSecurityActions(
    runner,
    auth as never,
    accountStatus as never,
    options as never,
    users as never,
    setup.mfa === false ? undefined : (mfa as never),
    setup.noDirectory === true ? undefined : (directory as never)
  )
  return { actions, events, calls, auth, accountStatus, users, mfa, guarded }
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
  it('marks the address unverified, then ends the access tokens', async () => {
    const s = build({ found: row({ emailVerified: true }) })
    await s.actions.requireReverification(REF, DASH)
    expect(s.users.updateEmailVerified).toHaveBeenCalledWith({
      id: 'u1',
      tenantId: 't1',
      verified: false
    })
    expect(s.calls).toEqual(['write', 'bump'])
    expect(s.events.map((e) => [e.action, e.outcome])).toEqual([
      ['auth.user.email_reverification_required', 'requested'],
      ['auth.user.email_reverification_required', 'succeeded']
    ])
  })

  it('refuses a deployment that does not require verification before reading the account', async () => {
    const s = build({ required: false })
    expect(await code(s.actions.requireReverification(REF, DASH))).toBe(
      AUTH_ERROR_CODES.FEATURE_NOT_CONFIGURED
    )
    expect(s.users.findById).not.toHaveBeenCalled()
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
    await expect(s.actions.requireReverification(REF, DASH)).rejects.toThrow('redis down')
    expect(s.users.updateEmailVerified).toHaveBeenCalledTimes(1)
    expect(s.events.at(-1)?.outcome).toBe('failed')
  })
})

describe('requireReverification on a directory with the guarded write', () => {
  const GUARDED = { tenantId: 't1', userId: 'u1', emailVerified: false }

  // Scenario: the directory implements the guarded write. Expected: it is judged on the flag the actor read, and the
  // unguarded write is not used.
  it('writes through the guarded write on the flag it read', async () => {
    const s = build({ found: row({ emailVerified: true }), guarded: ['ok'] })
    await s.actions.requireReverification(REF, DASH)
    expect(s.guarded).toHaveBeenCalledTimes(1)
    expect(s.guarded).toHaveBeenCalledWith({ ...GUARDED, expectedEmailVerified: true })
    expect(s.users.updateEmailVerified).not.toHaveBeenCalled()
    expect(s.calls).toEqual(['guarded', 'bump'])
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
    expect(s.calls).toEqual(['guarded', 'guarded', 'bump'])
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

  // Scenario: no guarded write, or no directory. Expected: the unguarded write, as before.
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
    expect(s.calls).toEqual(['write', 'bump'])
  })
})

describe('resendVerification', () => {
  it('sends the code for an unverified account in its tenant', async () => {
    const s = build()
    await s.actions.resendVerification(REF, DASH)
    expect(s.auth.resendVerificationEmail).toHaveBeenCalledWith('t1', 'ann@example.com', {})
    expect(s.events.map((e) => [e.action, e.outcome])).toEqual([
      ['auth.user.verification_resent', 'requested'],
      ['auth.user.verification_resent', 'succeeded']
    ])
  })

  it('answers account_state_conflict for an already verified account and sends nothing', async () => {
    const s = build({ found: row({ emailVerified: true }) })
    expect(await code(s.actions.resendVerification(REF, DASH))).toBe(
      AUTH_ERROR_CODES.ACCOUNT_STATE_CONFLICT
    )
    expect(s.auth.resendVerificationEmail).not.toHaveBeenCalled()
    expect(s.events.at(-1)?.outcome).toBe('failed')
  })

  it('refuses a deployment whose tenant comes from a request before reading the account', async () => {
    const s = build({ resolver: true })
    expect(await code(s.actions.resendVerification(REF, DASH))).toBe(
      AUTH_ERROR_CODES.FEATURE_NOT_CONFIGURED
    )
    expect(s.users.findById).not.toHaveBeenCalled()
  })

  it('refuses an account whose role the actor does not outrank', async () => {
    const s = build({ found: row({ role: 'OWNER' }) })
    expect(await code(s.actions.resendVerification(REF, DASH))).toBe(
      AUTH_ERROR_CODES.INSUFFICIENT_ROLE
    )
    expect(s.auth.resendVerificationEmail).not.toHaveBeenCalled()
  })
})
