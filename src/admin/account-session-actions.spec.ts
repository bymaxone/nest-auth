/**
 * @fileoverview `AccountSessionActions`: each action reads the account, checks the actor outranks it,
 * then calls the service that owns the effect, and an audit trail wraps all of it.
 *
 * @layer Test
 */

import { AUTH_ERROR_CODES, AuthException } from '@bymax-one/nest-auth'
import type { AdminAuditEvent } from '@bymax-one/nest-auth'

import { AccountSessionActions } from './account-session-actions'
import { AdminAuditRunner } from './admin-audit-runner'

const HIERARCHY = { OWNER: ['ADMIN', 'MEMBER'], ADMIN: ['MEMBER'], MEMBER: [] }
const DASH = { plane: 'dashboard', userId: 'a1', role: 'ADMIN', tenantId: 't1' } as const
const REF = { tenantId: 't1', userId: 'u1' }
const HASH = 'a'.repeat(64)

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

function build(over: { found?: Record<string, unknown> | null; hook?: boolean } = {}) {
  const events: AdminAuditEvent[] = []
  const runner = new AdminAuditRunner(
    over.hook === false ? {} : { onAdminAction: (e: AdminAuditEvent): void => void events.push(e) }
  )
  const auth = {
    getAccountLockoutSeconds: jest.fn().mockResolvedValue(0),
    unlockAccount: jest.fn().mockResolvedValue(undefined),
    revokeAllSessions: jest.fn().mockResolvedValue(undefined)
  }
  const sessions = { revokeOtherSession: jest.fn().mockResolvedValue(undefined) }
  const users = {
    findById: jest.fn().mockResolvedValue(over.found === undefined ? row() : over.found)
  }
  const actions = new AccountSessionActions(
    runner,
    auth as never,
    sessions as never,
    { roles: { hierarchy: HIERARCHY }, blockedStatuses: ['BANNED'] } as never,
    users as never
  )
  return { actions, events, auth, sessions, users }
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

describe('unlock', () => {
  it('clears the lockout of the account address in its tenant and audits both events', async () => {
    const s = build()
    const summary = await s.actions.unlock(REF, DASH)
    expect(s.auth.unlockAccount).toHaveBeenCalledWith('ann@example.com', 't1')
    expect(summary.id).toBe('u1')
    expect(s.events.map((e) => [e.action, e.outcome])).toEqual([
      ['auth.user.unlocked', 'requested'],
      ['auth.user.unlocked', 'succeeded']
    ])
  })

  it('refuses an account whose role the actor does not outrank and clears nothing', async () => {
    const s = build({ found: row({ role: 'OWNER' }) })
    expect(await code(s.actions.unlock(REF, DASH))).toBe(AUTH_ERROR_CODES.INSUFFICIENT_ROLE)
    expect(s.auth.unlockAccount).not.toHaveBeenCalled()
  })

  it('refuses a caller of another tenant before reading the account', async () => {
    const s = build()
    const other = { ...DASH, tenantId: 't2' }
    expect(await code(s.actions.unlock(REF, other))).toBe(AUTH_ERROR_CODES.FORBIDDEN)
    expect(s.users.findById).not.toHaveBeenCalled()
  })

  it('answers user_not_found for an account the tenant does not hold', async () => {
    const s = build({ found: null })
    expect(await code(s.actions.unlock(REF, DASH))).toBe(AUTH_ERROR_CODES.USER_NOT_FOUND)
    expect(s.auth.unlockAccount).not.toHaveBeenCalled()
  })

  it('does not unlock when the trail cannot record the request', async () => {
    const s = build({ hook: false })
    expect(await code(s.actions.unlock(REF, DASH))).toBeDefined()
    expect(s.auth.unlockAccount).not.toHaveBeenCalled()
  })

  it('reports a failure of the unlock and audits it as failed', async () => {
    const s = build()
    s.auth.unlockAccount.mockRejectedValue(new Error('redis down'))
    await expect(s.actions.unlock(REF, DASH)).rejects.toThrow('redis down')
    expect(s.events.at(-1)?.outcome).toBe('failed')
  })
})

describe('revokeAll', () => {
  it('ends every session of the account named, in its tenant', async () => {
    const s = build()
    await s.actions.revokeAll(REF, DASH)
    expect(s.auth.revokeAllSessions).toHaveBeenCalledWith({ userId: 'u1', tenantId: 't1' })
    expect(s.events.map((e) => e.action)).toEqual([
      'auth.user.sessions_revoked',
      'auth.user.sessions_revoked'
    ])
  })

  it('refuses an account whose role the actor does not outrank and revokes nothing', async () => {
    const s = build({ found: row({ role: 'OWNER' }) })
    expect(await code(s.actions.revokeAll(REF, DASH))).toBe(AUTH_ERROR_CODES.INSUFFICIENT_ROLE)
    expect(s.auth.revokeAllSessions).not.toHaveBeenCalled()
  })

  it('reports a revocation failure and audits it as failed', async () => {
    const s = build()
    s.auth.revokeAllSessions.mockRejectedValue(new Error('redis down'))
    await expect(s.actions.revokeAll(REF, DASH)).rejects.toThrow('redis down')
    expect(s.events.at(-1)?.outcome).toBe('failed')
  })
})

describe('revokeOne', () => {
  it('ends the named session of the account through the owner-side revocation', async () => {
    const s = build()
    await s.actions.revokeOne(REF, DASH, { sessionHash: HASH })
    expect(s.sessions.revokeOtherSession).toHaveBeenCalledWith({
      userId: 'u1',
      tenantId: 't1',
      sessionHash: HASH
    })
    expect(s.events.map((e) => [e.action, e.outcome])).toEqual([
      ['auth.user.session_revoked', 'requested'],
      ['auth.user.session_revoked', 'succeeded']
    ])
  })

  it.each([[undefined], [7], ['short'], ['A'.repeat(64)], ['a'.repeat(65)]])(
    'refuses the session hash %p before reading anything',
    async (sessionHash) => {
      const s = build()
      expect(await code(s.actions.revokeOne(REF, DASH, { sessionHash }))).toBe(
        AUTH_ERROR_CODES.VALIDATION
      )
      expect(s.users.findById).not.toHaveBeenCalled()
    }
  )

  it('refuses an account whose role the actor does not outrank and revokes nothing', async () => {
    const s = build({ found: row({ role: 'OWNER' }) })
    expect(await code(s.actions.revokeOne(REF, DASH, { sessionHash: HASH }))).toBe(
      AUTH_ERROR_CODES.INSUFFICIENT_ROLE
    )
    expect(s.sessions.revokeOtherSession).not.toHaveBeenCalled()
  })

  it('passes a missing session through as session_not_found and audits it as failed', async () => {
    const s = build()
    s.sessions.revokeOtherSession.mockRejectedValue(
      new AuthException(AUTH_ERROR_CODES.SESSION_NOT_FOUND)
    )
    expect(await code(s.actions.revokeOne(REF, DASH, { sessionHash: HASH }))).toBe(
      AUTH_ERROR_CODES.SESSION_NOT_FOUND
    )
    expect(s.events.at(-1)?.outcome).toBe('failed')
  })
})
