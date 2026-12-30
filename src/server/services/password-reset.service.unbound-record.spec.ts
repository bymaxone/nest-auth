/**
 * @fileoverview PasswordResetService — a stored reset record that carries no password binding.
 *
 * The wire contract makes `passwordFingerprint` required on both reset records: the digest of the
 * password hash in force when the token was minted, or `''` for an account that had no password.
 * A record without the field, or with anything other than a string under that name, escapes the
 * binding by omission, so it is refused exactly like an unknown token, on the `pw_reset:` key (the
 * emailed token) and on the `pw_vtok:` key (the token a verified OTP yields). It is refused as a
 * malformed record: the stale-token event would say the password changed, which nothing here shows.
 * The empty string is a value, not an absence: it binds the token to an account with no password,
 * so it is accepted while the account has none and refused once it has one, on both keys.
 *
 * Kept apart from `password-reset.service.spec.ts` because that file is over the size limit.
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
import { eventsReceived } from '../__tests__/log-events'
import { AUTH_ERROR_CODES } from '../errors/auth-error-codes'
import { AuthException } from '../errors/auth-exception'
import { AuthRedisService } from '../redis/auth-redis.service'
import { storedResetRecord } from './__tests__/reset-record-fixtures'
import { BruteForceService } from './brute-force.service'
import { ReauthenticationService } from './reauthentication.service'
import { OtpService } from './otp.service'
import { PasswordResetService } from './password-reset.service'
import { PasswordService } from './password.service'
import { SessionService } from './session.service'

const mockOptions = {
  passwordReset: {
    method: 'token' as const,
    tokenTtlSeconds: 3600,
    otpLength: 6,
    otpTtlSeconds: 300
  },
  blockedStatuses: ['banned', 'suspended'],
  jwt: { secret: 'test-secret-32-characters-minimum', accessCookieMaxAgeMs: 900_000 },
  hmacKey: 'a'.repeat(64),
  previousHmacKeys: []
}

const mockUserRepo = { findByEmail: jest.fn(), findById: jest.fn(), updatePassword: jest.fn() }
const mockEmailProvider = { sendPasswordChangedNotification: jest.fn() }
const mockPasswordService = { hash: jest.fn(), assertAcceptable: jest.fn() }
const mockRedis = {
  getdel: jest.fn(),
  revokeSessionsAndBumpEpoch: jest.fn(),
  bumpUserTokenEpoch: jest.fn()
}

const mockReq = {
  ip: '1.2.3.4',
  headers: { 'user-agent': 'TestBrowser' }
} as Partial<Request> as Request

/** The account every record here names, holding a password now. */
const ACCOUNT = { id: 'u1', email: 'user@example.com', status: 'active', passwordHash: 'scrypt:x' }

/** The two ways a reset presents a stored record, each with the method that accepts it. */
const PATHS = [
  ['pw_reset', 'token', { token: 'tok' }],
  ['pw_vtok', 'otp', { verifiedToken: 'v'.repeat(64) }]
] as const

/** Stored records that carry no binding, each refused like an unknown token. */
const UNBOUND_RECORDS = [
  [
    'no fingerprint field',
    JSON.stringify({ userId: 'u1', email: 'user@example.com', tenantId: 'tenant1' })
  ],
  ['a number as the fingerprint', storedResetRecord({ passwordFingerprint: 42 })],
  ['an object as the fingerprint', storedResetRecord({ passwordFingerprint: { digest: 'x' } })],
  ['null as the fingerprint', storedResetRecord({ passwordFingerprint: null })]
] as const

/** A service configured for `method`, over the shared doubles. */
async function buildService(method: 'token' | 'otp'): Promise<PasswordResetService> {
  const module = await Test.createTestingModule({
    providers: [
      PasswordResetService,
      {
        provide: BYMAX_AUTH_OPTIONS,
        useValue: { ...mockOptions, passwordReset: { ...mockOptions.passwordReset, method } }
      },
      { provide: GUARDED_USER_REPOSITORY, useValue: mockUserRepo },
      { provide: BYMAX_AUTH_EMAIL_PROVIDER, useValue: mockEmailProvider },
      { provide: BYMAX_AUTH_HOOKS, useValue: null },
      { provide: OtpService, useValue: {} },
      { provide: PasswordService, useValue: mockPasswordService },
      { provide: AuthRedisService, useValue: mockRedis },
      { provide: SessionService, useValue: {} },
      { provide: BruteForceService, useValue: {} },
      { provide: ReauthenticationService, useValue: { assertReauthenticated: jest.fn() } }
    ]
  }).compile()
  return module.get(PasswordResetService)
}

describe('PasswordResetService — a stored reset record without a password binding', () => {
  const baseDto = { email: 'user@example.com', tenantId: 'tenant1', newPassword: 'NewPassword123!' }

  beforeEach(() => {
    jest.clearAllMocks()
    mockUserRepo.findById.mockResolvedValue(ACCOUNT)
    mockUserRepo.updatePassword.mockResolvedValue(undefined)
    mockEmailProvider.sendPasswordChangedNotification.mockResolvedValue(undefined)
    mockPasswordService.hash.mockResolvedValue('$hashed$')
    mockPasswordService.assertAcceptable.mockResolvedValue(undefined)
    mockRedis.revokeSessionsAndBumpEpoch.mockResolvedValue(undefined)
    mockRedis.bumpUserTokenEpoch.mockResolvedValue(1)
  })

  describe.each(PATHS)('on the %s key', (_key, method, proof) => {
    let service: PasswordResetService

    beforeEach(async () => {
      service = await buildService(method)
    })

    // Refused before any password is hashed or written, and without the stale-token event a
    // password change would log.
    it.each(UNBOUND_RECORDS)('refuses a record with %s', async (_label, stored) => {
      const warnSpy = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined)
      mockRedis.getdel.mockResolvedValue(stored)

      const caught = await service.resetPassword({ ...baseDto, ...proof }, mockReq).then(
        () => undefined,
        (err: unknown) => err
      )

      expect(caught).toBeInstanceOf(AuthException)
      expect(caught).toMatchObject({
        response: { error: { code: AUTH_ERROR_CODES.PASSWORD_RESET_TOKEN_INVALID } }
      })
      expect(mockPasswordService.hash).not.toHaveBeenCalled()
      expect(mockUserRepo.updatePassword).not.toHaveBeenCalled()
      expect(eventsReceived(warnSpy)).not.toContain('AUTH_PASSWORD_RESET_TOKEN_STALE')
      warnSpy.mockRestore()
    })

    // The empty string is the fingerprint of an account that had no password when the token was
    // minted. It is a value, not an absence, and the reset completes.
    it('completes a reset whose record carries the empty fingerprint', async () => {
      mockUserRepo.findById.mockResolvedValue({ ...ACCOUNT, passwordHash: null })
      mockRedis.getdel.mockResolvedValue(storedResetRecord())

      await service.resetPassword({ ...baseDto, ...proof }, mockReq)

      expect(mockUserRepo.updatePassword).toHaveBeenCalledWith({
        id: 'u1',
        tenantId: 'tenant1',
        passwordHash: '$hashed$'
      })
    })

    // The empty fingerprint binds the token to "no password": once the account has one, the token
    // is stale like any other whose password changed, and the stale event is logged.
    it('refuses a record with the empty fingerprint once the account has a password', async () => {
      const warnSpy = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined)
      mockRedis.getdel.mockResolvedValue(storedResetRecord())

      const caught = await service.resetPassword({ ...baseDto, ...proof }, mockReq).then(
        () => undefined,
        (err: unknown) => err
      )

      expect(caught).toMatchObject({
        response: { error: { code: AUTH_ERROR_CODES.PASSWORD_RESET_TOKEN_INVALID } }
      })
      expect(mockUserRepo.updatePassword).not.toHaveBeenCalled()
      expect(eventsReceived(warnSpy)).toContain('AUTH_PASSWORD_RESET_TOKEN_STALE')
      warnSpy.mockRestore()
    })
  })
})
