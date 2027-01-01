/**
 * Unit tests for {@link AccountDeletionService}.
 *
 * The deletion is a fixed sequence in which each refusal stops every step after it: the re-proof,
 * the host's consent, the memberships, the sessions, the library's own records, the row. Most
 * tests here make one step refuse and check that nothing after it ran.
 *
 * @layer Service
 */

import { Logger } from '@nestjs/common'

import { pendingAppend } from './__tests__/pending-append'
import { realReauthentication } from './__tests__/real-reauthentication'
import { AccountDeletionService } from './account-deletion.service'
import { eventsReceived, expectEvent } from '../__tests__/log-events'
import { hmacSha256 } from '../crypto/secure-token'
import { AUTH_ERROR_CODES } from '../errors/auth-error-codes'
import { AuthException } from '../errors/auth-exception'
import type { HookContext, IAuthHooks } from '../interfaces/auth-hooks.interface'
import { hooksRefOf } from '../__tests__/hooks-ref-of'

const HMAC_KEY = 'test-hmac-key'

const USER = {
  id: 'user-1',
  email: 'owner@example.com',
  name: 'Test User',
  passwordHash: 'scrypt:salt:hash',
  mfaSecret: 'encrypted-secret',
  role: 'member',
  status: 'active',
  tenantId: 'tenant-1',
  emailVerified: true,
  mfaEnabled: true,
  lastLoginAt: null,
  createdAt: new Date('2026-01-01')
}

const CALLER = { sub: 'user-1', tenantId: 'tenant-1', sid: 'sid-1' }

const CONTEXT: HookContext = {
  plane: 'dashboard',
  userId: 'user-1',
  tenantId: 'tenant-1',
  ip: '203.0.113.7',
  userAgent: 'agent/1.0',
  sanitizedHeaders: {}
}

const ADDRESS = hmacSha256(`8:tenant-1:${USER.email}`, HMAC_KEY)

/** Steps recorded together with the arguments they were given. */
const NAMED = new Set(['discardSetup'])

/** Every step the deletion takes, recorded in the order it was taken. */
const steps: string[] = []

function step<T>(name: string, value?: T): jest.Mock {
  return jest.fn(async (...args: unknown[]) => {
    steps.push(args.length > 0 && NAMED.has(name) ? `${name} ${args.map(String).join(' ')}` : name)
    return value
  })
}

let userRepo: { findById: jest.Mock; delete: jest.Mock | undefined }
let redis: { revokeSessionsAndBumpEpoch: jest.Mock; bumpUserTokenEpoch: jest.Mock; del: jest.Mock }
let reauthentication: { assertReauthenticated: jest.Mock }
let accountStatus: { invalidate: jest.Mock }
let otp: { invalidate: jest.Mock }
let mfa: { discardSetup: jest.Mock } | undefined
let memberships: { removeAllForUser: jest.Mock } | undefined
let events: { settle: jest.Mock }
let invitations: { withdrawInvitationFor: jest.Mock }
let hooks: IAuthHooks | null

function build(accountDeletion = { graceDays: 0 }): AccountDeletionService {
  return new AccountDeletionService(
    { hmacKey: HMAC_KEY, accountDeletion } as never,
    userRepo as never,
    redis as never,
    reauthentication as never,
    accountStatus as never,
    otp as never,
    hooksRefOf(hooks),
    memberships as never,
    mfa as never,
    undefined,
    events as never,
    invitations as never
  )
}

/** The rejection's error body, or `undefined` when the promise resolved. */
async function errorOf(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise
  } catch (err) {
    return (err as AuthException).getResponse()
  }
  return undefined
}

/** The type of every event handed to the recorder, in the order it was handed over. */
function typesSettled(): string[] {
  return events.settle.mock.calls.map((call) => (call[0] as { type: string }).type)
}

/** Lets the detached hook run. */
function flush(): Promise<void> {
  return new Promise((resolve) => setImmediate(resolve))
}

describe('AccountDeletionService', () => {
  beforeEach(() => {
    jest.restoreAllMocks()
    steps.length = 0
    userRepo = {
      findById: jest.fn(async () => {
        steps.push('findById')
        return { ...USER }
      }),
      delete: step('delete')
    }
    redis = {
      revokeSessionsAndBumpEpoch: step('revokeSessionsAndBumpEpoch'),
      bumpUserTokenEpoch: step('bumpUserTokenEpoch', 1),
      del: step('del', true)
    }
    reauthentication = { assertReauthenticated: step('assertReauthenticated') }
    accountStatus = { invalidate: step('invalidate') }
    otp = {
      invalidate: jest.fn(async (purpose: string, identifier: string) => {
        steps.push(`invalidateOtp ${purpose} ${identifier}`)
      })
    }
    mfa = { discardSetup: step('discardSetup') }
    events = { settle: step('settle') }
    invitations = { withdrawInvitationFor: step('withdrawInvitationFor', false) }
    memberships = { removeAllForUser: step('removeAllForUser', []) }
    hooks = {
      beforeAccountDeletion: jest.fn(() => {
        steps.push('beforeAccountDeletion')
        return { allowed: true }
      }),
      afterAccountDeletion: jest.fn(),
      onSessionsRevoked: jest.fn()
    }
    jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined)
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined)
  })

  describe('onModuleInit', () => {
    // The service exists only when the route is enabled, so a repository that cannot delete
    // must stop the boot rather than answer a user's request it cannot perform.
    it('refuses to boot when the repository implements no delete', () => {
      userRepo.delete = undefined
      const service = build()

      expect(() => service.onModuleInit()).toThrow(
        'BymaxAuthModule: controllers.accountDeletion is enabled but the configured user ' +
          'repository implements no delete.'
      )
    })

    // `delete` is called as `delete?.()`, so a value that is not undefined but not callable either
    // would boot and then skip the removal silently, reporting success for a row that stayed.
    it.each([
      ['null', null],
      ['a number', 1],
      ['a string', 'delete'],
      ['an object', {}]
    ])('refuses to boot when delete is %s', (_label, value) => {
      ;(userRepo as { delete: unknown }).delete = value

      expect(() => build().onModuleInit()).toThrow(
        'controllers.accountDeletion is enabled but the configured user repository implements no delete.'
      )
    })

    it('boots when the repository implements delete', () => {
      expect(() => build().onModuleInit()).not.toThrow()
    })

    it('asks for the scheduling methods only when the grace period is above zero', () => {
      expect(() => build({ graceDays: 0 }).onModuleInit()).not.toThrow()
      expect(() => build({ graceDays: 7 }).onModuleInit()).toThrow(
        /requires the user repository to implement scheduleDeletion, cancelScheduledDeletion, and beginDeletion/
      )
    })

    it('boots with a grace period when the repository schedules', () => {
      Object.assign(userRepo, {
        scheduleDeletion: jest.fn(),
        cancelScheduledDeletion: jest.fn(),
        beginDeletion: jest.fn()
      })

      expect(() => build({ graceDays: 7 }).onModuleInit()).not.toThrow()
    })
  })

  describe('deleteAccount', () => {
    it('runs every step in order', async () => {
      await build().deleteAccount(CALLER, 'right', CONTEXT)

      expect(steps).toEqual([
        'findById',
        'assertReauthenticated',
        'beforeAccountDeletion',
        'removeAllForUser',
        'revokeSessionsAndBumpEpoch',
        'discardSetup user-1 tenant-1',
        `invalidateOtp email_verification ${ADDRESS}`,
        `invalidateOtp password_reset ${ADDRESS}`,
        'withdrawInvitationFor',
        'invalidate',
        'delete',
        'revokeSessionsAndBumpEpoch',
        'invalidate',
        'settle',
        'settle',
        'settle'
      ])
    })

    // The second sweep follows the row's removal and must name the same account and tenant as the first.
    it('ends the sessions of the same account and tenant before and after the row goes', async () => {
      await build().deleteAccount(CALLER, 'right', CONTEXT)

      expect(redis.revokeSessionsAndBumpEpoch).toHaveBeenCalledTimes(2)
      expect(redis.revokeSessionsAndBumpEpoch).toHaveBeenNthCalledWith(
        1,
        'user-1',
        'tenant-1',
        'dashboard'
      )
      expect(redis.revokeSessionsAndBumpEpoch).toHaveBeenNthCalledWith(
        2,
        'user-1',
        'tenant-1',
        'dashboard'
      )
    })

    // The invitation of a tenant is keyed by tenant and address, so the account's removal names both.
    it('withdraws the tenant invitation addressed to the account', async () => {
      await build().deleteAccount(CALLER, 'right', CONTEXT)

      expect(invitations.withdrawInvitationFor).toHaveBeenCalledWith('tenant-1', USER.email)
    })

    // The one-time codes are issued under the lower-cased address; a stored address with capitals
    // must still reach them, or a code survives for the address's next registrant.
    it('drops the one-time codes of an address stored with capitals', async () => {
      userRepo.findById.mockResolvedValue({ ...USER, email: ' Owner@Example.COM' })

      await build().deleteAccount(CALLER, 'right', CONTEXT)

      expect(otp.invalidate).toHaveBeenCalledWith('email_verification', ADDRESS)
      expect(otp.invalidate).toHaveBeenCalledWith('password_reset', ADDRESS)
    })

    // Each record belongs to the service that writes it, which alone knows its key format. A key
    // built here would drift from the owner's the day the owner changes it, and the record would
    // survive the deletion with nothing failing.
    it('drops every library record through its owning service and writes no key itself', async () => {
      await build().deleteAccount(CALLER, 'right', CONTEXT)

      expect(redis.del).not.toHaveBeenCalled()
      expect(mfa?.discardSetup).toHaveBeenCalledWith('user-1', 'tenant-1')
      expect(otp.invalidate).toHaveBeenCalledTimes(2)
    })

    // MFA is an opt-in feature: without its service there is no enrolment to drop.
    it('completes when MFA is not registered', async () => {
      mfa = undefined

      await expect(build().deleteAccount(CALLER, 'right', CONTEXT)).resolves.toBeUndefined()
      expect(otp.invalidate).toHaveBeenCalledTimes(2)
      expect(userRepo.delete).toHaveBeenCalledTimes(1)
    })

    // The codes are keyed by tenant and address. Two accounts whose pairs differ only in where the
    // separator falls must not reach each other's records, whatever either address contains.
    it('never reaches the one-time codes of a different tenant whose pair shares the text', async () => {
      const drop = async (tenantId: string, email: string): Promise<string[]> => {
        otp.invalidate.mockClear()
        userRepo.findById.mockResolvedValue({ ...USER, tenantId, email })
        await build().deleteAccount({ ...CALLER, tenantId }, 'right', { ...CONTEXT, tenantId })
        return otp.invalidate.mock.calls.map(([purpose, id]) => `${String(purpose)}:${String(id)}`)
      }

      const first = await drop('a', 'b:c@example.com')
      const second = await drop('a:b', 'c@example.com')

      expect(first).toHaveLength(2)
      expect(second).toHaveLength(2)
      expect(first.filter((key) => second.includes(key))).toEqual([])
    })

    // A sign-in between the first revocation and the removal holds a live token; the second revocation
    // ends it, and a failure of it cannot undo a removal that already happened.
    it('completes and logs when the sessions cannot be ended once the row is gone', async () => {
      const errorSpy = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined)
      jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined)
      redis.revokeSessionsAndBumpEpoch
        .mockResolvedValueOnce(undefined)
        .mockRejectedValueOnce(new Error('redis down'))

      await expect(build().deleteAccount(CALLER, 'right', CONTEXT)).resolves.toBeUndefined()
      await flush()

      expect(eventsReceived(errorSpy)).toContain('AUTH_STORE_FAILED')
      expect(hooks?.afterAccountDeletion).toHaveBeenCalled()
    })

    // A status read between the first invalidation and the row's removal fills the cache again.
    // The account is gone either way, so a failure here is logged and the deletion still reports.
    it('completes and logs when the status cannot be dropped once the row is gone', async () => {
      const errorSpy = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined)
      const logSpy = jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined)
      accountStatus.invalidate
        .mockResolvedValueOnce(undefined)
        .mockRejectedValueOnce(new Error('redis down'))

      await expect(build().deleteAccount(CALLER, 'right', CONTEXT)).resolves.toBeUndefined()
      await flush()

      expect(accountStatus.invalidate).toHaveBeenCalledTimes(2)
      expect(eventsReceived(errorSpy)).toContain('AUTH_STORE_FAILED')
      expect(eventsReceived(logSpy)).toContain('AUTH_ACCOUNT_DELETED')
      expect(hooks?.afterAccountDeletion).toHaveBeenCalled()
    })

    // Each collaborator is told exactly which account, in which tenant: never a bare user id.
    it('names the caller and their tenant to every step', async () => {
      await build().deleteAccount(CALLER, 'right', CONTEXT)

      expect(userRepo.findById).toHaveBeenCalledWith({ id: 'user-1', tenantId: 'tenant-1' })
      expect(reauthentication.assertReauthenticated).toHaveBeenCalledWith(
        'dashboard',
        'user-1',
        USER.passwordHash,
        'right',
        'tenant-1',
        'sid-1'
      )
      expect(memberships?.removeAllForUser).toHaveBeenCalledWith(
        'tenant-1',
        'user-1',
        'user-1',
        CONTEXT
      )
      expect(redis.revokeSessionsAndBumpEpoch).toHaveBeenCalledWith(
        'user-1',
        'tenant-1',
        'dashboard'
      )
      expect(accountStatus.invalidate).toHaveBeenCalledWith({
        userId: 'user-1',
        tenantId: 'tenant-1'
      })
      expect(userRepo.delete).toHaveBeenCalledWith({ id: 'user-1', tenantId: 'tenant-1' })
    })

    it('announces the revocation with the account_deleted reason', async () => {
      await build().deleteAccount(CALLER, 'right', CONTEXT)
      await flush()

      expect(hooks?.onSessionsRevoked).toHaveBeenCalledWith({
        userId: 'user-1',
        tenantId: 'tenant-1',
        plane: 'dashboard',
        reason: 'account_deleted'
      })
    })

    // The hook sees the account without its credentials.
    it('asks beforeAccountDeletion with the account stripped of its secrets', async () => {
      await build().deleteAccount(CALLER, 'right', CONTEXT)

      const { passwordHash: _ph, mfaSecret: _ms, ...safe } = USER
      expect(hooks?.beforeAccountDeletion).toHaveBeenCalledWith(safe, CONTEXT)
    })

    it('logs the deletion with the tenant and account only', async () => {
      const logSpy = jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined)

      await build().deleteAccount(CALLER, 'right', CONTEXT)

      expectEvent(logSpy, 'AUTH_ACCOUNT_DELETED', { tenantId: 'tenant-1', userId: 'user-1' }, [
        USER.email
      ])
    })

    it('tells afterAccountDeletion which account was deleted, after the row is gone', async () => {
      await build().deleteAccount(CALLER, 'right', CONTEXT)
      await flush()

      expect(hooks?.afterAccountDeletion).toHaveBeenCalledWith(
        { id: 'user-1', tenantId: 'tenant-1', email: USER.email },
        CONTEXT
      )
    })

    // The deletion has already happened: a failing after-hook is reported, never raised.
    it('completes when afterAccountDeletion rejects, and reports the hook', async () => {
      const errorSpy = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined)
      ;(hooks?.afterAccountDeletion as jest.Mock).mockRejectedValue(new Error(USER.email))

      await expect(build().deleteAccount(CALLER, 'right', CONTEXT)).resolves.toBeUndefined()
      await flush()

      expectEvent(errorSpy, 'AUTH_HOOK_FAILED', { hook: 'afterAccountDeletion', how: 'rejected' }, [
        USER.email
      ])
    })

    it.each([
      ['no hooks at all', null],
      ['hooks without the deletion hooks', {}]
    ])('deletes with %s', async (_label, configured) => {
      hooks = configured

      await build().deleteAccount(CALLER, 'right', CONTEXT)

      expect(userRepo.delete).toHaveBeenCalledTimes(1)
    })

    // Workspaces are optional: without them there are no memberships to remove.
    it('deletes when workspaces are not configured', async () => {
      memberships = undefined

      await build().deleteAccount(CALLER, 'right', CONTEXT)

      expect(steps).not.toContain('removeAllForUser')
      expect(userRepo.delete).toHaveBeenCalledTimes(1)
    })

    it('refuses an account that no longer exists with auth.token_invalid and touches nothing', async () => {
      userRepo.findById = jest.fn(async () => null)

      expect(await errorOf(build().deleteAccount(CALLER, 'right', CONTEXT))).toMatchObject({
        error: { code: AUTH_ERROR_CODES.TOKEN_INVALID }
      })
      expect(steps).toEqual([])
    })

    it('stops at a failed re-proof', async () => {
      const refusal = new AuthException(AUTH_ERROR_CODES.INVALID_CREDENTIALS)
      reauthentication.assertReauthenticated.mockRejectedValue(refusal)

      await expect(build().deleteAccount(CALLER, 'wrong', CONTEXT)).rejects.toBe(refusal)
      expect(steps).toEqual(['findById'])
      expect(hooks?.beforeAccountDeletion).not.toHaveBeenCalled()
    })

    it('refuses with auth.forbidden and the host reason when beforeAccountDeletion refuses', async () => {
      ;(hooks?.beforeAccountDeletion as jest.Mock).mockReturnValue({
        allowed: false,
        reason: 'Open invoices'
      })

      expect(await errorOf(build().deleteAccount(CALLER, 'right', CONTEXT))).toMatchObject({
        error: {
          code: AUTH_ERROR_CODES.FORBIDDEN,
          details: [{ field: 'account', message: 'Open invoices' }]
        }
      })
      expect(steps).toEqual(['findById', 'assertReauthenticated'])
    })

    it('refuses with a default reason when beforeAccountDeletion gives none', async () => {
      ;(hooks?.beforeAccountDeletion as jest.Mock).mockResolvedValue({ allowed: false })

      expect(await errorOf(build().deleteAccount(CALLER, 'right', CONTEXT))).toMatchObject({
        error: { details: [{ field: 'account', message: 'Account deletion was refused' }] }
      })
      expect(userRepo.delete).not.toHaveBeenCalled()
    })

    it('stops when beforeAccountDeletion throws', async () => {
      const failure = new Error('host failure')
      ;(hooks?.beforeAccountDeletion as jest.Mock).mockRejectedValue(failure)

      await expect(build().deleteAccount(CALLER, 'right', CONTEXT)).rejects.toBe(failure)
      expect(steps).toEqual(['findById', 'assertReauthenticated'])
    })

    // The only owner of a workspace is refused before any session ends.
    it('stops at auth.last_owner with every session still live', async () => {
      const refusal = new AuthException(AUTH_ERROR_CODES.LAST_OWNER)
      memberships?.removeAllForUser.mockRejectedValue(refusal)

      await expect(build().deleteAccount(CALLER, 'right', CONTEXT)).rejects.toBe(refusal)
      expect(redis.revokeSessionsAndBumpEpoch).not.toHaveBeenCalled()
      expect(userRepo.delete).not.toHaveBeenCalled()
    })

    // The row is never removed while a session of it may still be live.
    it('keeps the row when the sessions cannot be revoked', async () => {
      const failure = new Error('redis down')
      redis.revokeSessionsAndBumpEpoch.mockRejectedValue(failure)

      await expect(build().deleteAccount(CALLER, 'right', CONTEXT)).rejects.toBe(failure)
      expect(otp.invalidate).not.toHaveBeenCalled()
      expect(userRepo.delete).not.toHaveBeenCalled()
    })

    // A withdrawal that fails leaves the row, like any other record, so a retry withdraws it and finishes.
    it('raises a failed invitation withdrawal and keeps the row', async () => {
      const failure = new Error('invitation store down')
      invitations.withdrawInvitationFor.mockRejectedValueOnce(failure)

      await expect(build().deleteAccount(CALLER, 'right', CONTEXT)).rejects.toBe(failure)
      expect(accountStatus.invalidate).toHaveBeenCalledTimes(1)
      expect(userRepo.delete).not.toHaveBeenCalled()
    })

    // Each record is attempted even when an earlier one fails, and the row survives the failure
    // so a retry can finish the job.
    it('attempts every library record, raises the first failure and keeps the row', async () => {
      const failure = new Error('del failed')
      otp.invalidate.mockRejectedValueOnce(failure)

      await expect(build().deleteAccount(CALLER, 'right', CONTEXT)).rejects.toBe(failure)
      expect(mfa?.discardSetup).toHaveBeenCalledTimes(1)
      expect(otp.invalidate).toHaveBeenCalledTimes(2)
      expect(accountStatus.invalidate).toHaveBeenCalledTimes(1)
      expect(userRepo.delete).not.toHaveBeenCalled()
    })

    // Scenario: the account is deleted. Expected: one account_deleted event on the dashboard plane, with the request's address, recorded after the row is gone.
    it('records one account_deleted event after the row is removed', async () => {
      await build().deleteAccount(CALLER, 'right', CONTEXT)

      expect(typesSettled()).toEqual(['account_deleted', 'sessions_revoked', 'sessions_revoked'])
      expect(events.settle).toHaveBeenCalledWith({
        type: 'account_deleted',
        plane: 'dashboard',
        tenantId: 'tenant-1',
        userId: USER.id,
        ip: '203.0.113.7',
        userAgent: 'agent/1.0'
      })
      expect(steps.indexOf('settle')).toBeGreaterThan(steps.indexOf('delete'))
    })

    // Scenario: the event store refuses, as it does in required mode. Expected: the host's hook was already told of the removed row and the refusal reaches the caller.
    it('tells afterAccountDeletion before a refused append raises', async () => {
      const refusal = new Error('event store down')
      events.settle.mockRejectedValue(refusal)

      await expect(build().deleteAccount(CALLER, 'right', CONTEXT)).rejects.toBe(refusal)
      await flush()

      expect(hooks?.afterAccountDeletion).toHaveBeenCalledTimes(1)
    })

    // Scenario: the store never answers. Expected: the row is removed, the cache dropped and the
    // hook told while the first append is pending; the call then resolves.
    it('removes the row and tells the hook without waiting for the append', async () => {
      const pending = pendingAppend()
      events.settle = pending.append

      const call = build().deleteAccount(CALLER, 'right', CONTEXT)
      await pending.reached()

      expect(steps.slice(-3)).toEqual(['delete', 'revokeSessionsAndBumpEpoch', 'invalidate'])
      await flush()
      expect(hooks?.afterAccountDeletion).toHaveBeenCalledTimes(1)
      pending.release()
      await expect(call).resolves.toBeUndefined()
      expect(typesSettled()).toEqual(['account_deleted', 'sessions_revoked', 'sessions_revoked'])
    })

    // Scenario: the row cannot be removed. Expected: no account_deleted row, the first sweep's row
    // stored once, and the failure answered.
    it('stores no account_deleted row and one sweep row when the row cannot be removed', async () => {
      userRepo.delete?.mockRejectedValue(new Error('db down'))

      await expect(build().deleteAccount(CALLER, 'right', CONTEXT)).rejects.toThrow('db down')

      expect(typesSettled()).toEqual(['sessions_revoked'])
    })

    it('neither logs nor tells afterAccountDeletion when the row cannot be removed', async () => {
      const logSpy = jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined)
      const failure = new Error('db down')
      userRepo.delete?.mockRejectedValue(failure)

      await expect(build().deleteAccount(CALLER, 'right', CONTEXT)).rejects.toBe(failure)
      await flush()

      expect(eventsReceived(logSpy)).not.toContain('AUTH_ACCOUNT_DELETED')
      expect(hooks?.afterAccountDeletion).not.toHaveBeenCalled()
    })
  })

  // Scenario: a host builds the service by hand and omits the optional recorder. Expected: each argument lands
  // in its own parameter, the deletion completes, `afterAccountDeletion` is told and nothing is recorded.
  // Why: the class is exported, so the recorder stays last and optional; a parameter in front of it would hand the hooks to it.
  it('completes a deletion, and records nothing, when the recorder is omitted', async () => {
    const earlier = new AccountDeletionService(
      { hmacKey: HMAC_KEY } as never,
      userRepo as never,
      redis as never,
      reauthentication as never,
      accountStatus as never,
      otp as never,
      hooksRefOf(hooks),
      memberships as never,
      mfa as never
    )

    await earlier.deleteAccount(CALLER, 'right', CONTEXT)
    await flush()

    expect(userRepo.delete).toHaveBeenCalledTimes(1)
    expect(memberships?.removeAllForUser).toHaveBeenCalledTimes(1)
    expect(hooks?.afterAccountDeletion).toHaveBeenCalledTimes(1)
    expect(events.settle).not.toHaveBeenCalled()
  })

  // Scenario: the account stores an empty string for "no password". Expected: the real re-proof
  // takes the recent sign-in for its proof, and asks for one when there is none; the account is
  // deleted only in the first case. Why: the empty string means "none" everywhere else.
  describe('an account that stores an empty hash, through the real re-proof', () => {
    // The recent sign-in mark is bound to a session id of the UUID shape; `sid-1` is not one.
    const SESSION_CALLER = { ...CALLER, sid: '11111111-2222-4333-8444-555555555555' }

    beforeEach(() => {
      userRepo.findById = jest.fn(async () => ({ ...USER, passwordHash: '' }))
    })

    it('deletes it on a recent sign-in without comparing a password', async () => {
      const real = realReauthentication(true)
      reauthentication = real.service as never

      await expect(
        build().deleteAccount(SESSION_CALLER, undefined, CONTEXT)
      ).resolves.toBeUndefined()

      expect(real.compare).not.toHaveBeenCalled()
      expect(userRepo.delete).toHaveBeenCalledTimes(1)
    })

    it('asks for a recent sign-in when there is none, and deletes nothing', async () => {
      reauthentication = realReauthentication(false).service as never

      expect(
        await errorOf(build().deleteAccount(SESSION_CALLER, undefined, CONTEXT))
      ).toMatchObject({
        error: { code: AUTH_ERROR_CODES.REAUTHENTICATION_REQUIRED }
      })
      expect(userRepo.delete).not.toHaveBeenCalled()
    })
  })
})
