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

import { AccountDeletionService } from './account-deletion.service'
import { eventsReceived, expectEvent } from '../__tests__/log-events'
import { userSubject } from '../constants/user-subject'
import { hmacSha256 } from '../crypto/secure-token'
import { AUTH_ERROR_CODES } from '../errors/auth-error-codes'
import { AuthException } from '../errors/auth-exception'
import type { HookContext, IAuthHooks } from '../interfaces/auth-hooks.interface'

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
const SUBJECT = hmacSha256(userSubject('dashboard', 'user-1', 'tenant-1'), HMAC_KEY)

/** Every step the deletion takes, recorded in the order it was taken. */
const steps: string[] = []

function step<T>(name: string, value?: T): jest.Mock {
  return jest.fn(async (...args: unknown[]) => {
    steps.push(args.length > 0 && name === 'del' ? `del ${String(args[0])}` : name)
    return value
  })
}

let userRepo: { findById: jest.Mock; delete: jest.Mock | undefined }
let redis: { invalidateUserSessions: jest.Mock; bumpUserTokenEpoch: jest.Mock; del: jest.Mock }
let reauthentication: { assertReauthenticated: jest.Mock }
let accountStatus: { invalidate: jest.Mock }
let memberships: { removeAllForUser: jest.Mock } | undefined
let hooks: IAuthHooks | null

function build(): AccountDeletionService {
  return new AccountDeletionService(
    { hmacKey: HMAC_KEY } as never,
    userRepo as never,
    redis as never,
    reauthentication as never,
    accountStatus as never,
    hooks,
    memberships as never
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
      invalidateUserSessions: step('invalidateUserSessions'),
      bumpUserTokenEpoch: step('bumpUserTokenEpoch', 1),
      del: step('del', true)
    }
    reauthentication = { assertReauthenticated: step('assertReauthenticated') }
    accountStatus = { invalidate: step('invalidate') }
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

    it('boots when the repository implements delete', () => {
      expect(() => build().onModuleInit()).not.toThrow()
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
        'invalidateUserSessions',
        'bumpUserTokenEpoch',
        `del mfa_setup:${SUBJECT}`,
        `del otp:email_verification:${ADDRESS}`,
        `del otp:password_reset:${ADDRESS}`,
        'invalidate',
        'delete',
        'invalidate'
      ])
    })

    // The one-time codes are issued under the lower-cased address; a stored address with capitals
    // must still reach them, or a code survives for the address's next registrant.
    it('drops the one-time codes of an address stored with capitals', async () => {
      userRepo.findById.mockResolvedValue({ ...USER, email: ' Owner@Example.COM' })

      await build().deleteAccount(CALLER, 'right', CONTEXT)

      expect(redis.del).toHaveBeenCalledWith(`otp:email_verification:${ADDRESS}`)
      expect(redis.del).toHaveBeenCalledWith(`otp:password_reset:${ADDRESS}`)
    })

    // The codes are keyed by tenant and address. Two accounts whose pairs differ only in where the
    // separator falls must not reach each other's records, whatever either address contains.
    it('never reaches the one-time codes of a different tenant whose pair shares the text', async () => {
      const drop = async (tenantId: string, email: string): Promise<string[]> => {
        redis.del.mockClear()
        userRepo.findById.mockResolvedValue({ ...USER, tenantId, email })
        await build().deleteAccount({ ...CALLER, tenantId }, 'right', { ...CONTEXT, tenantId })
        return redis.del.mock.calls
          .map(([key]) => String(key))
          .filter((key) => key.startsWith('otp:'))
      }

      const first = await drop('a', 'b:c@example.com')
      const second = await drop('a:b', 'c@example.com')

      expect(first).toHaveLength(2)
      expect(second).toHaveLength(2)
      expect(first.filter((key) => second.includes(key))).toEqual([])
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
      expect(redis.invalidateUserSessions).toHaveBeenCalledWith('user-1', 'tenant-1', 'dashboard')
      expect(redis.bumpUserTokenEpoch).toHaveBeenCalledWith('user-1', 'tenant-1', 'dashboard')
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
      expect(redis.invalidateUserSessions).not.toHaveBeenCalled()
      expect(userRepo.delete).not.toHaveBeenCalled()
    })

    // The row is never removed while a session of it may still be live.
    it('keeps the row when the sessions cannot be revoked', async () => {
      const failure = new Error('redis down')
      redis.invalidateUserSessions.mockRejectedValue(failure)

      await expect(build().deleteAccount(CALLER, 'right', CONTEXT)).rejects.toBe(failure)
      expect(redis.del).not.toHaveBeenCalled()
      expect(userRepo.delete).not.toHaveBeenCalled()
    })

    // Each record is attempted even when an earlier one fails, and the row survives the failure
    // so a retry can finish the job.
    it('attempts every library record, raises the first failure and keeps the row', async () => {
      const failure = new Error('del failed')
      redis.del.mockRejectedValueOnce(failure)

      await expect(build().deleteAccount(CALLER, 'right', CONTEXT)).rejects.toBe(failure)
      expect(redis.del).toHaveBeenCalledTimes(3)
      expect(accountStatus.invalidate).toHaveBeenCalledTimes(1)
      expect(userRepo.delete).not.toHaveBeenCalled()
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
})
