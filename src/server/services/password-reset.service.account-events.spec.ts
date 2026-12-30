/**
 * @fileoverview PasswordResetService stores `password_reset` and `password_changed`: what each event
 * carries, that a refused proof or a refused write stores nothing, and that in `events.mode:
 * 'required'` a refused append reaches the caller only after the sessions are ended and the owner is
 * told, while a failure of the sweep outranks the append's.
 *
 * Built over the real recorder, so a site that passed no recorder shows up as a missing record.
 *
 * @layer Test
 */

// The reset flows wait out a timing floor; nothing here measures it.
jest.mock('../utils/sleep', () => ({ sleep: jest.fn().mockResolvedValue(undefined) }))

import { Logger } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import type { Request } from 'express'

import {
  BYMAX_AUTH_EMAIL_PROVIDER,
  BYMAX_AUTH_HOOKS,
  BYMAX_AUTH_OPTIONS,
  GUARDED_USER_REPOSITORY
} from '../bymax-auth.constants'
import { resolveEvents } from '../config/events-options'
import type { ResolvedOptions } from '../config/resolved-options'
import { AUTH_ERROR_CODES } from '../errors/auth-error-codes'
import { AuthException } from '../errors/auth-exception'
import type { AuthEventRecord } from '../interfaces/auth-event-repository.interface'
import { AuthRedisService } from '../redis/auth-redis.service'
import { pendingAppend } from './__tests__/pending-append'
import { storedResetRecord } from './__tests__/reset-record-fixtures'
import { AuthEventsRecorder } from './auth-events.recorder'
import { BruteForceService } from './brute-force.service'
import { ReauthenticationService } from './reauthentication.service'
import { OtpService } from './otp.service'
import { PasswordResetService } from './password-reset.service'
import { PasswordService } from './password.service'
import { SessionService } from './session.service'
import { TenantGateService } from './tenant-gate.service'
import { settleDefaults, settleMocks } from '../__tests__/settle-mocks'

const REQUEST = {
  ip: '1.2.3.4',
  headers: { 'user-agent': 'TestBrowser' }
} as Partial<Request> as Request

/** The account every reset here names; the mailbox it holds is what a notice goes to. */
const ACCOUNT = {
  id: 'u1',
  email: 'user@example.com',
  status: 'active',
  tenantId: 'tenant1',
  passwordHash: null
}

const mockUserRepo = {
  findByEmail: jest.fn(),
  findById: jest.fn(),
  updatePassword: jest.fn()
}
const mockEmail = { sendPasswordChangedNotification: jest.fn() }
const mockPasswords = { hash: jest.fn(), assertAcceptable: jest.fn(), compare: jest.fn() }
const mockRedis = {
  getdel: jest.fn(),
  revokeSessionsAndBumpEpoch: jest.fn(),
  bumpUserTokenEpoch: jest.fn()
}
const mockSessions = { resolveLiveSession: jest.fn() }
const mockOtp = { verify: jest.fn() }
const mockBruteForce = {
  isLockedOut: jest.fn(),
  ...settleMocks()
}

/** A recorder over `append` in the given mode. */
function recorderOver(append: jest.Mock, mode: 'required' | 'best-effort'): AuthEventsRecorder {
  const options = { events: resolveEvents({ enabled: true, mode }) } as ResolvedOptions
  const port = {
    append,
    list: jest.fn(),
    countByReason: jest.fn(),
    countByIp: jest.fn(),
    purge: jest.fn()
  }
  return new AuthEventsRecorder(port as never, options)
}

const refusing = (): jest.Mock => jest.fn().mockRejectedValue(new Error('store down'))
const accepting = (): jest.Mock => jest.fn().mockResolvedValue(undefined)
const recorded = (append: jest.Mock): AuthEventRecord[] =>
  append.mock.calls.map((call) => call[0] as AuthEventRecord)

/** What a rejected call answers with, or `undefined` when it resolved. */
async function failureOf(call: Promise<unknown>): Promise<unknown> {
  return call.then(
    () => undefined,
    (rejected: unknown) => rejected
  )
}

/** A service configured for `method`, over the shared doubles and the recorder given. */
async function buildService(
  method: 'token' | 'otp',
  recorder: AuthEventsRecorder | null
): Promise<PasswordResetService> {
  const module = await Test.createTestingModule({
    providers: [
      PasswordResetService,
      {
        provide: BYMAX_AUTH_OPTIONS,
        useValue: {
          passwordReset: { method, tokenTtlSeconds: 3600, otpLength: 6, otpTtlSeconds: 300 },
          blockedStatuses: ['banned', 'suspended'],
          jwt: { secret: 'test-secret-32-characters-minimum', accessCookieMaxAgeMs: 900_000 },
          hmacKey: 'a'.repeat(64),
          previousHmacKeys: []
        }
      },
      { provide: GUARDED_USER_REPOSITORY, useValue: mockUserRepo },
      { provide: BYMAX_AUTH_EMAIL_PROVIDER, useValue: mockEmail },
      { provide: BYMAX_AUTH_HOOKS, useValue: null },
      { provide: OtpService, useValue: mockOtp },
      { provide: PasswordService, useValue: mockPasswords },
      { provide: AuthRedisService, useValue: mockRedis },
      { provide: SessionService, useValue: mockSessions },
      { provide: BruteForceService, useValue: mockBruteForce },
      { provide: ReauthenticationService, useValue: { assertReauthenticated: jest.fn() } },
      { provide: AuthEventsRecorder, useValue: recorder }
    ]
  }).compile()
  return module.get(PasswordResetService)
}

/** The three ways a reset presents its proof, with the method that accepts each. */
const PROOFS = [
  ['an emailed token', 'token', { token: 'tok' }],
  ['a verified OTP token', 'otp', { verifiedToken: 'v'.repeat(64) }],
  ['an OTP', 'otp', { otp: '123456' }]
] as const

describe('PasswordResetService account events', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    for (const level of ['log', 'warn', 'error'] as const)
      jest.spyOn(Logger.prototype, level).mockImplementation(() => undefined)
    mockUserRepo.findById.mockResolvedValue(ACCOUNT)
    mockUserRepo.findByEmail.mockResolvedValue(ACCOUNT)
    mockUserRepo.updatePassword.mockResolvedValue(undefined)
    mockEmail.sendPasswordChangedNotification.mockResolvedValue(undefined)
    mockPasswords.hash.mockResolvedValue('$hashed$')
    mockPasswords.assertAcceptable.mockResolvedValue(undefined)
    mockRedis.getdel.mockResolvedValue(storedResetRecord())
    mockRedis.revokeSessionsAndBumpEpoch.mockResolvedValue(undefined)
    mockRedis.bumpUserTokenEpoch.mockResolvedValue(1)
    mockOtp.verify.mockResolvedValue(undefined)
  })
  afterEach(() => jest.restoreAllMocks())

  describe.each(PROOFS)('a reset with %s', (_label, method, proof) => {
    const dto = { email: 'user@example.com', tenantId: 'tenant1', newPassword: 'NewPassword123!' }

    // Scenario: a completed reset. Expected: one password_reset event for the account with the
    // address the proof was issued for and the request's address and agent.
    it('stores password_reset with the account and the request', async () => {
      const append = accepting()
      const service = await buildService(method, recorderOver(append, 'required'))

      await service.resetPassword({ ...dto, ...proof }, REQUEST)

      expect(recorded(append)).toEqual([
        expect.objectContaining({
          type: 'password_reset',
          plane: 'dashboard',
          tenantId: 'tenant1',
          userId: 'u1',
          email: 'user@example.com',
          ip: '1.2.3.4',
          userAgent: 'TestBrowser'
        }),
        expect.objectContaining({ type: 'sessions_revoked', userId: 'u1', tenantId: 'tenant1' })
      ])
      expect(mockRedis.revokeSessionsAndBumpEpoch).toHaveBeenCalledTimes(1)
    })

    // Scenario: the proof is refused. Expected: no password was written and nothing is stored.
    it('stores nothing when the proof is refused', async () => {
      const append = accepting()
      const service = await buildService(method, recorderOver(append, 'required'))
      mockRedis.getdel.mockResolvedValue(null)
      mockOtp.verify.mockRejectedValue(new AuthException('auth.otp_invalid' as never))

      const caught = await failureOf(service.resetPassword({ ...dto, ...proof }, REQUEST))

      expect(caught).toBeInstanceOf(AuthException)
      expect(mockUserRepo.updatePassword).not.toHaveBeenCalled()
      expect(append).not.toHaveBeenCalled()
    })

    // Scenario: required mode and a refused append. Expected: 503 only after the password was
    // written, every session was ended and the owner was told.
    it('answers 503 after the sweep and the notice when the append is refused', async () => {
      const service = await buildService(method, recorderOver(refusing(), 'required'))

      const caught = await failureOf(service.resetPassword({ ...dto, ...proof }, REQUEST))

      expect((caught as AuthException).getStatus()).toBe(503)
      expect(mockUserRepo.updatePassword).toHaveBeenCalledTimes(1)
      expect(mockRedis.revokeSessionsAndBumpEpoch).toHaveBeenCalledTimes(1)
      expect(mockEmail.sendPasswordChangedNotification).toHaveBeenCalledTimes(1)
    })

    // Scenario: the sweep is refused and so is the append. Expected: the caller gets the sweep's
    // error, and the event was still stored once.
    it('answers the sweep refusal when the append is refused too', async () => {
      const append = refusing()
      const service = await buildService(method, recorderOver(append, 'required'))
      mockRedis.revokeSessionsAndBumpEpoch.mockRejectedValue(new Error('sweep down'))

      const caught = await failureOf(service.resetPassword({ ...dto, ...proof }, REQUEST))

      expect((caught as Error).message).toContain('sweep down')
      expect(append).toHaveBeenCalledTimes(1)
    })

    // Scenario: the sweep is refused but the store is healthy. Expected: the event is stored and the
    // caller gets the sweep's error: the password did change.
    it('stores the event when only the sweep is refused', async () => {
      const append = accepting()
      const service = await buildService(method, recorderOver(append, 'required'))
      mockRedis.revokeSessionsAndBumpEpoch.mockRejectedValue(new Error('sweep down'))

      const caught = await failureOf(service.resetPassword({ ...dto, ...proof }, REQUEST))

      expect((caught as Error).message).toContain('sweep down')
      expect(recorded(append).map((event) => event.type)).toEqual(['password_reset'])
    })

    // Scenario: the store never answers the append. Expected: the sweep and the notice are already
    // done while it is pending, and the call ends once it settles.
    it('ends the sessions and tells the owner without waiting for the append', async () => {
      const pending = pendingAppend()
      const service = await buildService(method, recorderOver(pending.append, 'required'))

      const call = service.resetPassword({ ...dto, ...proof }, REQUEST)
      await pending.reached()

      expect(mockRedis.revokeSessionsAndBumpEpoch).toHaveBeenCalledTimes(1)
      expect(mockEmail.sendPasswordChangedNotification).toHaveBeenCalledTimes(1)
      pending.release()
      await expect(call).resolves.toBeUndefined()
    })

    // Scenario: best-effort mode and a refused append. Expected: the reset completes.
    it('completes when a best-effort append is refused', async () => {
      const service = await buildService(method, recorderOver(refusing(), 'best-effort'))

      await expect(service.resetPassword({ ...dto, ...proof }, REQUEST)).resolves.toBeUndefined()
    })

    // Scenario: no recorder is provided. Expected: the reset completes.
    it('completes without a recorder', async () => {
      const service = await buildService(method, null)

      await expect(service.resetPassword({ ...dto, ...proof }, REQUEST)).resolves.toBeUndefined()
    })
  })

  describe('changePassword', () => {
    const dto = { currentPassword: 'the-old-one', newPassword: 'a-brand-new-one' }

    beforeEach(() => {
      mockUserRepo.findById.mockResolvedValue({ ...ACCOUNT, passwordHash: 'scrypt:stored' })
      mockPasswords.compare.mockResolvedValue(true)
      mockBruteForce.isLockedOut.mockResolvedValue(false)
      settleDefaults(mockBruteForce)
      mockSessions.resolveLiveSession.mockResolvedValue('kept-hash')
      mockRedis.revokeSessionsAndBumpEpoch.mockResolvedValue({ epoch: 1, revoked: ['s1'] })
    })

    // Scenario: a change called without the client. Expected: one password_changed event with the
    // account's stored address and the placeholders.
    it('stores password_changed with the placeholders when no client is given', async () => {
      const append = accepting()
      const service = await buildService('token', recorderOver(append, 'required'))

      await service.changePassword('u1', 'tenant1', dto, 'raw-refresh')

      expect(recorded(append)).toEqual([
        expect.objectContaining({
          type: 'password_changed',
          plane: 'dashboard',
          tenantId: 'tenant1',
          userId: 'u1',
          email: 'user@example.com',
          ip: 'unknown',
          userAgent: ''
        }),
        expect.objectContaining({ type: 'sessions_revoked', userId: 'u1', tenantId: 'tenant1' })
      ])
    })

    // Scenario: a change called with the caller's address and agent. Expected: both are stored.
    it('stores password_changed with the address and agent it is given', async () => {
      const append = accepting()
      const service = await buildService('token', recorderOver(append, 'required'))

      await service.changePassword('u1', 'tenant1', dto, 'raw-refresh', {
        ip: '9.8.7.6',
        userAgent: 'ChangeBrowser'
      })

      expect(recorded(append)).toEqual([
        expect.objectContaining({
          type: 'password_changed',
          email: 'user@example.com',
          ip: '9.8.7.6',
          userAgent: 'ChangeBrowser'
        }),
        expect.objectContaining({ type: 'sessions_revoked', userId: 'u1', tenantId: 'tenant1' })
      ])
    })

    // Scenario: a wrong current password. Expected: nothing is written and nothing is stored.
    it('stores nothing when the current password is wrong', async () => {
      const append = accepting()
      const service = await buildService('token', recorderOver(append, 'required'))
      mockPasswords.compare.mockResolvedValue(false)

      const caught = await failureOf(service.changePassword('u1', 'tenant1', dto, 'raw-refresh'))

      expect(caught).toBeInstanceOf(AuthException)
      expect(mockUserRepo.updatePassword).not.toHaveBeenCalled()
      expect(append).not.toHaveBeenCalled()
    })

    // Scenario: required mode and a refused append. Expected: 503 only after the password was
    // written, the other sessions were ended and the owner was told.
    it('answers 503 after the sweep and the notice when the append is refused', async () => {
      const service = await buildService('token', recorderOver(refusing(), 'required'))

      const caught = await failureOf(service.changePassword('u1', 'tenant1', dto, 'raw-refresh'))

      expect((caught as AuthException).getStatus()).toBe(503)
      expect(mockUserRepo.updatePassword).toHaveBeenCalledTimes(1)
      expect(mockRedis.revokeSessionsAndBumpEpoch).toHaveBeenCalledTimes(1)
      expect(mockEmail.sendPasswordChangedNotification).toHaveBeenCalledTimes(1)
    })

    // Scenario: the sweep is refused and so is the append. Expected: the sweep's error reaches the
    // caller and the event was still stored once.
    it('answers the sweep refusal when the append is refused too', async () => {
      const append = refusing()
      const service = await buildService('token', recorderOver(append, 'required'))
      mockSessions.resolveLiveSession
        .mockResolvedValueOnce('kept-hash')
        .mockRejectedValue(new Error('sweep down'))

      const caught = await failureOf(service.changePassword('u1', 'tenant1', dto, 'raw-refresh'))

      expect((caught as Error).message).toContain('sweep down')
      expect(append).toHaveBeenCalledTimes(1)
    })

    // Scenario: the store never answers the append. Expected: the other sessions are ended and the
    // owner is told while it is pending, and the call ends once it settles.
    it('ends the other sessions and tells the owner without waiting for the append', async () => {
      const pending = pendingAppend()
      const service = await buildService('token', recorderOver(pending.append, 'required'))

      const call = service.changePassword('u1', 'tenant1', dto, 'raw-refresh')
      await pending.reached()

      expect(mockRedis.revokeSessionsAndBumpEpoch).toHaveBeenCalledTimes(1)
      expect(mockEmail.sendPasswordChangedNotification).toHaveBeenCalledTimes(1)
      pending.release()
      await expect(call).resolves.toBeUndefined()
    })

    // Scenario: the sweep is refused but the store is healthy. Expected: the event is stored and the
    // caller gets the sweep's error: the password did change.
    it('stores the event when only the sweep is refused', async () => {
      const append = accepting()
      const service = await buildService('token', recorderOver(append, 'required'))
      mockSessions.resolveLiveSession
        .mockResolvedValueOnce('kept-hash')
        .mockRejectedValue(new Error('sweep down'))

      const caught = await failureOf(service.changePassword('u1', 'tenant1', dto, 'raw-refresh'))

      expect((caught as Error).message).toContain('sweep down')
      expect(recorded(append).map((event) => event.type)).toEqual(['password_changed'])
    })

    // Scenario: the account's own row is stored and the store never answers the sweep row.
    // Expected: the password, the sweep and the notice are done while it is pending, and the sweep
    // row is the last one stored.
    it('stores the sweep row last, after the write, the sweep and the notice', async () => {
      const sweepRow = pendingAppend()
      const append = jest.fn().mockResolvedValueOnce(undefined).mockImplementation(sweepRow.append)
      const service = await buildService('token', recorderOver(append, 'required'))

      const call = service.changePassword('u1', 'tenant1', dto, 'raw-refresh')
      await sweepRow.reached()

      expect(recorded(append).map((event) => event.type)).toEqual([
        'password_changed',
        'sessions_revoked'
      ])
      expect(mockUserRepo.updatePassword).toHaveBeenCalledTimes(1)
      expect(mockRedis.revokeSessionsAndBumpEpoch).toHaveBeenCalledTimes(1)
      expect(mockEmail.sendPasswordChangedNotification).toHaveBeenCalledTimes(1)
      sweepRow.release()
      await expect(call).resolves.toBeUndefined()
    })

    // Scenario: the sweep succeeds and the store refuses its row with the very error the fallback
    // listens for. Expected: that error is answered as it is, and no second sweep runs.
    it('does not end every session again when the sweep row is refused', async () => {
      const refusal = new AuthException(AUTH_ERROR_CODES.SESSION_NOT_FOUND)
      const settle = jest.fn(async (input: { type: string }) => {
        if (input.type === 'sessions_revoked') throw refusal
      })
      const recorder = Object.assign(Object.create(AuthEventsRecorder.prototype), {
        settle
      }) as AuthEventsRecorder
      const service = await buildService('token', recorder)

      const caught = await failureOf(service.changePassword('u1', 'tenant1', dto, 'raw-refresh'))

      expect(caught).toBe(refusal)
      expect(mockRedis.revokeSessionsAndBumpEpoch).toHaveBeenCalledTimes(1)
      expect(mockRedis.revokeSessionsAndBumpEpoch).toHaveBeenCalledWith(
        'u1',
        'tenant1',
        'dashboard',
        'kept-hash'
      )
    })

    // Scenario: no recorder is provided. Expected: the change completes.
    it('completes without a recorder', async () => {
      const service = await buildService('token', null)

      await expect(
        service.changePassword('u1', 'tenant1', dto, 'raw-refresh')
      ).resolves.toBeUndefined()
    })
  })
})

describe('PasswordResetService constructor', () => {
  // A host may construct the class positionally, so the optional recorder is the last parameter and
  // the tenant gate stays before it.
  it('takes the tenant gate before the event recorder, the recorder last', () => {
    const injected = (Reflect.getMetadata('self:paramtypes', PasswordResetService) ?? []) as {
      index: number
      param: unknown
    }[]
    const byIndex = [...injected].sort((a, b) => a.index - b.index).map((entry) => entry.param)

    expect(byIndex.slice(-2)).toEqual([TenantGateService, AuthEventsRecorder])
  })
})
