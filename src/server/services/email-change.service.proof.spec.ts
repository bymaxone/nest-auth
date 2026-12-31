/**
 * Unit tests for {@link EmailChangeService.requestChange} on the two proofs of the caller: the
 * password an account holds, and the recent sign-in an account with no password stands on.
 *
 * @layer Service
 */

import { Test } from '@nestjs/testing'

import {
  BYMAX_AUTH_EMAIL_PROVIDER,
  BYMAX_AUTH_OPTIONS,
  GUARDED_USER_REPOSITORY
} from '../bymax-auth.constants'
import { AUTH_ERROR_CODES } from '../errors/auth-error-codes'
import { AuthException } from '../errors/auth-exception'
import { AuthRedisService } from '../redis/auth-redis.service'
import { BruteForceService } from './brute-force.service'
import { EmailChangeService } from './email-change.service'
import { PasswordService } from './password.service'
import { ReauthenticationService } from './reauthentication.service'
import { settleDefaults, settleMocks } from '../__tests__/settle-mocks'

const USER = {
  id: 'user-1',
  email: 'old@example.com',
  name: 'Test User',
  passwordHash: 'scrypt:salt:hash',
  role: 'member',
  status: 'active',
  tenantId: 'tenant-1',
  emailVerified: true,
  mfaEnabled: false,
  lastLoginAt: null,
  createdAt: new Date('2026-01-01')
}

const NEW_EMAIL = 'new@example.com'
const INVALID = { response: { error: { code: AUTH_ERROR_CODES.INVALID_CREDENTIALS } } }

const mockUserRepo = {
  findById: jest.fn(),
  findByEmail: jest.fn(),
  updateEmail: jest.fn(),
  getLocale: jest.fn()
}
const mockEmailProvider = {
  sendEmailChangeVerification: jest.fn(),
  sendEmailChangedNotification: jest.fn()
}
const mockReauth = { assertReauthenticated: jest.fn() }
const mockPasswordService = { compare: jest.fn() }
const mockRedis = { get: jest.fn(), del: jest.fn(), eval: jest.fn() }
const mockBruteForce = {
  isLockedOut: jest.fn().mockResolvedValue(false),
  ...settleMocks()
}
const mockOptions = {
  hmacKey: 'test-hmac-key',
  emailChange: { tokenTtlSeconds: 3600 },
  blockedStatuses: ['BANNED', 'INACTIVE', 'SUSPENDED']
}

describe('EmailChangeService.requestChange — proof of the caller', () => {
  let service: EmailChangeService

  beforeEach(async () => {
    jest.resetAllMocks()
    settleDefaults(mockBruteForce)
    mockUserRepo.findById.mockResolvedValue(USER)
    mockUserRepo.findByEmail.mockResolvedValue(null)
    mockPasswordService.compare.mockResolvedValue(true)
    mockRedis.get.mockResolvedValue(null)
    mockRedis.eval.mockResolvedValue(1)
    mockEmailProvider.sendEmailChangeVerification.mockResolvedValue(undefined)
    mockEmailProvider.sendEmailChangedNotification.mockResolvedValue(undefined)

    const module = await Test.createTestingModule({
      providers: [
        EmailChangeService,
        { provide: BYMAX_AUTH_OPTIONS, useValue: mockOptions },
        { provide: GUARDED_USER_REPOSITORY, useValue: mockUserRepo },
        { provide: BYMAX_AUTH_EMAIL_PROVIDER, useValue: mockEmailProvider },
        { provide: PasswordService, useValue: mockPasswordService },
        { provide: AuthRedisService, useValue: mockRedis },
        { provide: BruteForceService, useValue: mockBruteForce },
        { provide: ReauthenticationService, useValue: mockReauth }
      ]
    }).compile()

    service = module.get(EmailChangeService)
  })

  // An account with a password that leaves the field out is answered like one that got it wrong:
  // it pays the same derivation, counts the same failure and says the same thing.
  it.each([[undefined], ['']])(
    'treats a current password of %p as a wrong one on an account with a password',
    async (currentPassword) => {
      mockPasswordService.compare.mockResolvedValue(false)

      await expect(
        service.requestChange('user-1', 'tenant-1', {
          newEmail: NEW_EMAIL,
          ...(currentPassword === undefined ? {} : { currentPassword })
        })
      ).rejects.toMatchObject(INVALID)

      expect(mockPasswordService.compare).toHaveBeenCalledWith('', USER.passwordHash)
      expect(mockBruteForce.settleFailure).toHaveBeenCalledTimes(1)
      expect(mockReauth.assertReauthenticated).not.toHaveBeenCalled()
      expect(mockRedis.eval).not.toHaveBeenCalled()
    }
  )

  describe('an account with no password', () => {
    beforeEach(() => {
      mockUserRepo.findById.mockResolvedValue({ ...USER, passwordHash: null })
      mockReauth.assertReauthenticated.mockResolvedValue(undefined)
    })

    // Scenario: a recent real sign-in stands in for the password. Expected: the request is stored
    // with an empty fingerprint, no password is compared and no failure is counted.
    it('stores the request with an empty fingerprint after a recent sign-in', async () => {
      await service.requestChange('user-1', 'tenant-1', { newEmail: NEW_EMAIL }, undefined, 'sid-1')

      expect(mockReauth.assertReauthenticated).toHaveBeenCalledWith(
        'dashboard',
        'user-1',
        null,
        undefined,
        'tenant-1',
        'sid-1'
      )
      const [, , [, value = ''] = []] = mockRedis.eval.mock.calls[0] as string[][]
      expect(JSON.parse(value)).toMatchObject({ passwordFingerprint: '' })
      expect(mockPasswordService.compare).not.toHaveBeenCalled()
      expect(mockBruteForce.settleFailure).not.toHaveBeenCalled()
    })

    // Scenario: an empty stored hash is the same as none. Expected: the same path.
    it.each([[''], [undefined]])('treats a stored hash of %p as no password', async (stored) => {
      mockUserRepo.findById.mockResolvedValue({ ...USER, passwordHash: stored })

      await service.requestChange('user-1', 'tenant-1', { newEmail: NEW_EMAIL })

      expect(mockReauth.assertReauthenticated).toHaveBeenCalledWith(
        'dashboard',
        'user-1',
        null,
        undefined,
        'tenant-1',
        undefined
      )
    })

    // Scenario: no recent sign-in. Expected: the refusal reaches the caller and nothing is stored.
    it('stores nothing when the sign-in is not recent', async () => {
      mockReauth.assertReauthenticated.mockRejectedValue(
        new AuthException(AUTH_ERROR_CODES.REAUTHENTICATION_REQUIRED)
      )

      await expect(
        service.requestChange('user-1', 'tenant-1', { newEmail: NEW_EMAIL })
      ).rejects.toMatchObject({
        response: { error: { code: AUTH_ERROR_CODES.REAUTHENTICATION_REQUIRED } }
      })

      expect(mockRedis.eval).not.toHaveBeenCalled()
    })
  })
})
