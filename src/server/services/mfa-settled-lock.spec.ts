/**
 * @fileoverview The second-factor challenge and removal when the early read finds the counter under
 * its limit but the attempt, settled against it, finds it at the limit.
 *
 * Layer: unit. Goal: the settled verdict is answered with the locked answer, and no secret is spent.
 * Mocks: the flow counter answers "not locked" to the read and "locked" to the settled attempt.
 *
 * @layer Test
 */

import { Logger } from '@nestjs/common'

import { encrypt } from '../crypto/aes-gcm'
import { generateTotpSecret } from '../crypto/totp'
import { AUTH_ERROR_CODES } from '../errors/auth-error-codes'
import { MfaChallengeService } from './mfa-challenge.service'
import { MfaManagementService } from './mfa-management.service'

/** TEST FIXTURE ONLY: a structurally valid 32-byte AES-256-GCM key, not a credential. */
const KEY = Buffer.from('nest-auth-test-encryption-key-32').toString('base64')
const OPTIONS = { hmacKey: 'k'.repeat(48), previousHmacKeys: [], tenants: { mode: 'off' } } as never
const MFA = { encryptionKey: KEY, issuer: 'T', totpWindow: 1, recoveryCodeCount: 2 } as never
const LOCKED = { response: { error: { code: AUTH_ERROR_CODES.ACCOUNT_LOCKED } } }

const settledLocked = (): { isLockedOut: jest.Mock; settleCode: jest.Mock } => ({
  isLockedOut: jest.fn().mockResolvedValue(false),
  settleCode: jest.fn().mockResolvedValue('locked')
})

describe('a verdict settled as locked', () => {
  afterEach(() => jest.restoreAllMocks())

  // Scenario: the read finds room, the settled attempt finds none. Expected: the challenge is
  // refused as locked and nothing downstream (the temp token, the session) is touched.
  it('refuses the challenge as locked without consuming anything', async () => {
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation()
    const { base32 } = generateTotpSecret()
    const lockout = settledLocked()
    const tokenManager = {
      verifyMfaTempToken: async () => ({ userId: 'u1', context: 'dashboard', tenantId: 't1' })
    } as never
    const records = {
      loadAccount: async () => ({
        mfaEnabled: true,
        mfaSecret: encrypt(base32, KEY),
        email: 'a@b.c'
      })
    } as never
    const service = new MfaChallengeService(
      OPTIONS,
      {} as never,
      null,
      tokenManager,
      lockout as never,
      records,
      {} as never,
      {} as never
    )

    await expect(service.challenge('token', '123456', '1.2.3.4', 'ua', MFA)).rejects.toMatchObject(
      LOCKED
    )

    expect(lockout.settleCode).toHaveBeenCalledTimes(1)
    expect(warn).toHaveBeenCalledTimes(1)
  })

  // Scenario: the same on the removal of the factor. Expected: refused as locked.
  it('refuses the removal as locked', async () => {
    jest.spyOn(Logger.prototype, 'warn').mockImplementation()
    const { base32 } = generateTotpSecret()
    const lockout = settledLocked()
    const records = {
      loadAccount: async () => ({ mfaEnabled: true, mfaSecret: encrypt(base32, KEY) })
    } as never
    const service = new MfaManagementService(
      OPTIONS,
      null,
      {} as never,
      lockout as never,
      records,
      {} as never,
      {} as never,
      {} as never
    )

    await expect(
      service.disable('u1', '123456', '1.2.3.4', 'ua', 'dashboard', 't1', MFA)
    ).rejects.toMatchObject(LOCKED)

    expect(lockout.settleCode).toHaveBeenCalledTimes(1)
  })
})
