/**
 * @fileoverview The administrative removal of an account runs the same steps, in the same order and
 * with the same arguments, as the account's own deletion, once the re-proof the account alone can give
 * is left out. The two are written apart; this pins that they stay one sequence.
 *
 * @layer Test
 */

import { AccountDeletionService } from '../server/services/account-deletion.service'
import { AccountDeletionActions } from './account-deletion-actions'
import { AdminAuditRunner } from './admin-audit-runner'
import { hooksRefOf } from '../server/__tests__/hooks-ref-of'

const HMAC_KEY = 'k'.repeat(32)
const USER = {
  id: 'u1',
  tenantId: 't1',
  email: 'Ann@Example.com',
  name: 'Ann',
  role: 'MEMBER',
  status: 'active',
  emailVerified: true,
  mfaEnabled: true,
  oauthProvider: null,
  lastLoginAt: null,
  createdAt: new Date('2026-01-01T00:00:00.000Z'),
  passwordHash: 'hash',
  mfaSecret: 'secret'
}

/** The steps one run took, as `name arg arg`, in order. */
function recorder() {
  const steps: string[] = []
  const step = (name: string) =>
    jest.fn((...args: unknown[]) => {
      steps.push([name, ...args.filter((a) => typeof a === 'string')].join(' '))
      return Promise.resolve(undefined)
    })
  const hooks = {
    beforeAccountDeletion: jest.fn((user: { id: string }) => {
      steps.push(`before ${user.id}`)
      return { allowed: true }
    }),
    afterAccountDeletion: jest.fn((account: { id: string; tenantId: string; email: string }) => {
      steps.push(`after ${account.id} ${account.tenantId} ${account.email}`)
    })
  }
  return {
    steps,
    hooks,
    // Who authorizes differs by design: the account itself, or the administrator.
    memberships: { removeAllForUser: (t: string, u: string) => step('memberships')(t, u) },
    mfa: { discardSetup: step('mfa') },
    otp: { invalidate: step('otp') },
    accountStatus: { invalidate: step('status') },
    revoke: step('revoke'),
    withdraw: step('invitation'),
    remove: step('delete')
  }
}

async function ownDeletion(): Promise<string[]> {
  const r = recorder()
  const redis = {
    revokeSessionsAndBumpEpoch: (...args: unknown[]) => r.revoke(...args.slice(0, 2)),
    bumpUserTokenEpoch: jest.fn()
  }
  const service = new AccountDeletionService(
    { hmacKey: HMAC_KEY } as never,
    {
      findById: jest.fn().mockResolvedValue(USER),
      delete: (p: { id: string; tenantId: string }) => r.remove(p.tenantId, p.id)
    } as never,
    redis as never,
    { assertReauthenticated: jest.fn().mockResolvedValue(undefined) } as never,
    r.accountStatus as never,
    r.otp as never,
    hooksRefOf(r.hooks),
    r.memberships as never,
    r.mfa as never,
    undefined,
    { settle: jest.fn(async () => undefined) } as never,
    { withdrawInvitationFor: (t: string, e: string) => r.withdraw(t, e) } as never
  )
  await service.deleteAccount({ sub: 'u1', tenantId: 't1', sid: 's1' }, 'pw', {
    ip: '',
    userAgent: '',
    sanitizedHeaders: {}
  })
  await Promise.resolve()
  return r.steps
}

async function adminRemoval(): Promise<string[]> {
  const r = recorder()
  const actions = new AccountDeletionActions(
    new AdminAuditRunner({ onAdminAction: () => undefined }),
    {
      revokeSessions: async (p: { userId: string; tenantId: string }) => {
        await r.revoke(p.userId, p.tenantId)
        return () => Promise.resolve()
      },
      logDeleted: jest.fn(),
      withdrawInvitation: (p: { tenantId: string; email: string }) =>
        r.withdraw(p.tenantId, p.email)
    } as never,
    r.accountStatus as never,
    r.otp.invalidate as never,
    {
      roles: { hierarchy: { OWNER: [], MEMBER: [] } },
      blockedStatuses: [],
      hmacKey: HMAC_KEY
    } as never,
    { findById: jest.fn().mockResolvedValue(USER) } as never,
    'OWNER',
    { active: 'active', suspended: 'suspended' },
    r.hooks as never,
    r.memberships as never,
    r.mfa as never,
    {
      deleteGuarded: (p: { tenantId: string; userId: string }) =>
        r.remove(p.tenantId, p.userId).then(() => 'ok')
    } as never
  )
  await actions.deleteUser(
    { tenantId: 't1', userId: 'u1' },
    { plane: 'platform', userId: 'p1', role: 'SUPER' }
  )
  await Promise.resolve()
  return r.steps
}

describe('administrative removal and the account’s own deletion', () => {
  // Scenario: the same account removed both ways. Expected: the same steps with the same arguments in the same order.
  it('run one sequence', async () => {
    expect(await adminRemoval()).toEqual(await ownDeletion())
  })
})
