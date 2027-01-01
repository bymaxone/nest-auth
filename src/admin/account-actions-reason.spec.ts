/**
 * @fileoverview `AccountActions.suspend`: an input that is neither absent, `null` nor an object that is not an
 * array is refused before anything is read, written or audited.
 *
 * @layer Test
 */

import { AUTH_ERROR_CODES, AuthException } from '@bymax-one/nest-auth'
import type { AdminAuditEvent, IUserDirectoryRepository } from '@bymax-one/nest-auth'

import { AccountActions } from './account-actions'
import { AdminAuditRunner } from './admin-audit-runner'

const DASH = { plane: 'dashboard', userId: 'a1', role: 'ADMIN', tenantId: 't1' } as const
const REF = { tenantId: 't1', userId: 'u1' }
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
  createdAt: '2026-01-01T00:00:00.000Z'
}

function build() {
  const events: AdminAuditEvent[] = []
  const runner = new AdminAuditRunner({
    onAdminAction: (e: AdminAuditEvent) => void events.push(e)
  })
  const directory: Pick<IUserDirectoryRepository, 'updateRole' | 'updateStatusGuarded'> = {
    updateRole: jest.fn().mockResolvedValue('ok'),
    updateStatusGuarded: jest.fn().mockResolvedValue('ok')
  }
  const users = { findById: jest.fn().mockResolvedValue(ROW) }
  const auth = {
    getAccountLockoutSeconds: jest.fn().mockResolvedValue(0),
    revokeAllSessions: jest.fn().mockResolvedValue(undefined)
  }
  const accountStatus = {
    invalidate: jest.fn().mockResolvedValue(undefined),
    invalidateAccessTokens: jest.fn().mockResolvedValue(undefined)
  }
  const actions = new AccountActions(
    runner,
    auth as never,
    accountStatus as never,
    {
      roles: { hierarchy: { OWNER: ['ADMIN', 'MEMBER'], ADMIN: ['MEMBER'], MEMBER: [] } },
      blockedStatuses: ['BANNED']
    } as never,
    users as never,
    { active: 'active', suspended: 'suspended' },
    'OWNER',
    directory as IUserDirectoryRepository
  )
  return { actions, events, users, directory }
}

async function codeOf(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise
  } catch (error) {
    return error instanceof AuthException
      ? (error.getResponse() as { error?: { code?: string } }).error?.code
      : error
  }
  return undefined
}

describe('AccountActions.suspend input', () => {
  // Scenario: the input is a bare string, a number, a boolean or an array. Expected: auth.validation before
  // the account is read, written or audited.
  it.each(['abuse', 5, true, ['abuse']])(
    'refuses the input %p instead of suspending without a reason',
    async (input) => {
      const s = build()
      expect(await codeOf(s.actions.suspend(REF, DASH, input as never))).toBe(
        AUTH_ERROR_CODES.VALIDATION
      )
      expect(s.users.findById).not.toHaveBeenCalled()
      expect(s.directory.updateStatusGuarded).not.toHaveBeenCalled()
      expect(s.events).toEqual([])
    }
  )

  // Scenario: no input, or null. Expected: the suspension goes through with no reason.
  it.each([undefined, null])('reads the input %p as no reason', async (input) => {
    const s = build()
    await s.actions.suspend(REF, DASH, input as never)
    expect(s.directory.updateStatusGuarded).toHaveBeenCalledTimes(1)
    expect(s.events[0]?.details).toBeUndefined()
  })
})
