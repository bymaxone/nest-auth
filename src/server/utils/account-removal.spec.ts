/**
 * @fileoverview The removal steps the main entry binds for the `admin` subpath: one token for both
 * bundles, sessions ended under the reason the account's own deletion reports, and the removal logged
 * with the fields of that deletion.
 *
 * @layer Test
 */

import { Logger } from '@nestjs/common'

import { BYMAX_AUTH_ACCOUNT_REMOVAL as ADMIN_TOKEN } from '../../admin/account-removal'
import { hooksRefOf } from '../__tests__/hooks-ref-of'
import { AuthRedisService } from '../redis/auth-redis.service'
import { AuthEventsRecorder } from '../services/auth-events.recorder'
import { InvitationService } from '../services/invitation.service'
import { AuthHooksRef } from './auth-hooks-ref'
import { ACCOUNT_REMOVAL, BYMAX_AUTH_ACCOUNT_REMOVAL, type AccountRemoval } from './account-removal'
import { ADMIN_CAPABILITIES, ADMIN_CAPABILITY_TOKENS } from './admin-capabilities'

const REF = { userId: 'u1', tenantId: 't1' }

function bind(
  hooks: unknown,
  settle: jest.Mock = jest.fn().mockResolvedValue(undefined),
  invitations: unknown = undefined
): {
  removal: AccountRemoval
  settle: jest.Mock
  redis: { revokeSessionsAndBumpEpoch: jest.Mock; bumpUserTokenEpoch: jest.Mock }
} {
  const redis = {
    revokeSessionsAndBumpEpoch: jest.fn().mockResolvedValue({ epoch: 1, revoked: [] }),
    bumpUserTokenEpoch: jest.fn().mockResolvedValue(1)
  }
  const factory = (
    ACCOUNT_REMOVAL as {
      useFactory: (r: unknown, e: unknown, h: unknown, i: unknown) => AccountRemoval
    }
  ).useFactory
  return {
    removal: factory(
      redis,
      { settle },
      hooks == null ? hooks : hooksRefOf(hooks as never),
      invitations
    ),
    settle,
    redis
  }
}

describe('account removal', () => {
  afterEach(() => jest.restoreAllMocks())

  // Scenario: both bundles declare the token. Expected: they are the same symbol, bound and exported by the main entry.
  it('is one token for the main entry and the admin subpath', () => {
    expect(ADMIN_TOKEN).toBe(BYMAX_AUTH_ACCOUNT_REMOVAL)
    expect(ADMIN_CAPABILITY_TOKENS).toContain(BYMAX_AUTH_ACCOUNT_REMOVAL)
    expect(ADMIN_CAPABILITIES).toContain(ACCOUNT_REMOVAL)
  })

  // Scenario: the provider is registered. Expected: it asks the container for the store, the recorder and the optional hooks.
  it('is injected with the store, the recorder and the optional hooks', () => {
    const provider = ACCOUNT_REMOVAL as { inject: unknown }
    expect(provider.inject).toEqual([
      AuthRedisService,
      AuthEventsRecorder,
      { token: AuthHooksRef, optional: true },
      { token: InvitationService, optional: true }
    ])
  })

  // Scenario: sessions ended for a removal. Expected: the dashboard sessions of that account go, and onSessionsRevoked hears account_deleted, never all_sessions_revoked.
  it('ends the sessions and reports account_deleted', async () => {
    const onSessionsRevoked = jest.fn()
    const { removal, redis } = bind({ onSessionsRevoked })
    await removal.revokeSessions(REF)
    expect(redis.revokeSessionsAndBumpEpoch).toHaveBeenCalledWith('u1', 't1', 'dashboard')
    await Promise.resolve()
    expect(onSessionsRevoked).toHaveBeenCalledTimes(1)
    expect(onSessionsRevoked).toHaveBeenCalledWith({
      userId: 'u1',
      tenantId: 't1',
      plane: 'dashboard',
      reason: 'account_deleted'
    })
  })

  // Scenario: sessions ended for a removal. Expected: the sweep stores no row until the caller runs the step it got back; that step stores exactly one sessions_revoked row and raises the store's refusal.
  it('answers the step that stores one sessions_revoked row and raises its refusal', async () => {
    const stored = bind(null)
    const row = await stored.removal.revokeSessions(REF)
    expect(stored.settle).not.toHaveBeenCalled()
    await row()
    expect(stored.settle).toHaveBeenCalledTimes(1)
    expect(stored.settle).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'sessions_revoked', userId: 'u1', tenantId: 't1' })
    )
    const refused = bind(null, jest.fn().mockRejectedValue(new Error('store down')))
    const refusedRow = await refused.removal.revokeSessions(REF)
    await expect(refusedRow()).rejects.toThrow('store down')
    expect(refused.redis.revokeSessionsAndBumpEpoch).toHaveBeenCalledTimes(1)
  })

  // Scenario: the host has no hooks, and the store refuses the sweep. Expected: no hook is needed, and the refusal reaches the caller.
  it('needs no hooks and surfaces the store refusal', async () => {
    const quiet = bind(undefined)
    await expect(quiet.removal.revokeSessions(REF)).resolves.toEqual(expect.any(Function))
    const refused = bind(null)
    refused.redis.revokeSessionsAndBumpEpoch.mockRejectedValue(new Error('down'))
    await expect(refused.removal.revokeSessions(REF)).rejects.toThrow('down')
  })

  // Scenario: the removal is logged. Expected: one AUTH_ACCOUNT_DELETED line with the tenant and the account, under the AccountRemoval logger context.
  it('logs AUTH_ACCOUNT_DELETED with the tenant and the account', async () => {
    let context: string | undefined
    const log = jest.spyOn(Logger.prototype, 'log').mockImplementation(function (this: {
      context?: string
    }) {
      context = this.context
    })
    await bind(null).removal.logDeleted(REF)
    expect(log).toHaveBeenCalledTimes(1)
    expect(log.mock.calls[0]?.[0]).toMatchObject({
      event: 'AUTH_ACCOUNT_DELETED',
      tenantId: 't1',
      userId: 'u1'
    })
    expect(context).toBe('AccountRemoval')
  })

  // Scenario: the removal is recorded. Expected: one account_deleted event on the dashboard plane naming the account, with no address because no request made the removal.
  it('records one account_deleted event for the account', async () => {
    jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined)
    const { removal, settle } = bind(null)
    await removal.logDeleted(REF)
    expect(settle).toHaveBeenCalledTimes(1)
    expect(settle).toHaveBeenCalledWith({
      type: 'account_deleted',
      plane: 'dashboard',
      tenantId: 't1',
      userId: 'u1',
      ip: '',
      userAgent: ''
    })
  })

  // Scenario: the recorder refuses, as it does in required mode. Expected: the refusal reaches the caller after the line was logged.
  it('raises what the recorder raises, after logging', async () => {
    const log = jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined)
    const { removal } = bind(null, jest.fn().mockRejectedValue(new Error('store down')))
    await expect(removal.logDeleted(REF)).rejects.toThrow('store down')
    expect(log).toHaveBeenCalledTimes(1)
  })

  // Scenario: invitations are enabled. Expected: the withdrawal names the tenant and the address of the removed account.
  it('withdraws the tenant invitation addressed to the account', async () => {
    const withdrawInvitationFor = jest.fn().mockResolvedValue(true)
    const { removal } = bind(null, undefined, { withdrawInvitationFor })
    await removal.withdrawInvitation({ tenantId: 't1', email: 'Ann@Example.com' })
    expect(withdrawInvitationFor).toHaveBeenCalledWith('t1', 'Ann@Example.com')
  })

  // Scenario: invitations are not enabled, so there is no invitation service. Expected: the withdrawal does nothing and does not throw.
  it('does nothing when invitations are not enabled', async () => {
    const { removal } = bind(null)
    await expect(
      removal.withdrawInvitation({ tenantId: 't1', email: 'ann@example.com' })
    ).resolves.toBeUndefined()
  })
})
