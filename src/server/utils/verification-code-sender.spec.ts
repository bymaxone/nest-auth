/**
 * @fileoverview The shared mint-and-send of a verification code: the identifier it is kept under, and how
 * one send ends for each state of the provider, the store and the account.
 *
 * @layer Test
 */

import { Logger } from '@nestjs/common'

import { hmacSha256 } from '../crypto/secure-token'
import type { AuthUser, IUserRepository } from '../interfaces/user-repository.interface'
import type { ResolvedOptions } from '../config/resolved-options'
import type { AuthRedisService } from '../redis/auth-redis.service'
import { OtpService } from '../services/otp.service'
import {
  sendToUnverified,
  sendVerificationCode,
  verificationIdentifier
} from './verification-code-sender'
import type { VerificationSenderDeps } from './verification-code-sender'

const HMAC_KEY = 'k'.repeat(32)

function deps(over: { provider?: boolean; storeFails?: boolean; user?: unknown } = {}) {
  const provider = { sendEmailVerificationOtp: jest.fn().mockResolvedValue(undefined) }
  const otp = new OtpService({} as AuthRedisService, {} as ResolvedOptions)
  const generate = jest.spyOn(otp, 'generate').mockReturnValue('654321')
  const store = jest.spyOn(otp, 'store')
  if (over.storeFails) store.mockRejectedValue(new Error('down'))
  else store.mockResolvedValue(undefined)
  const userRepo = {
    findByEmail: jest
      .fn<ReturnType<IUserRepository['findByEmail']>, Parameters<IUserRepository['findByEmail']>>()
      .mockResolvedValue(
        (over.user === undefined
          ? { id: 'u1', tenantId: 't1', emailVerified: false }
          : over.user) as AuthUser | null
      )
  }
  const all: VerificationSenderDeps = {
    options: { hmacKey: HMAC_KEY, emailVerification: { otpTtlSeconds: 600 } },
    userRepo,
    emailProvider: over.provider === false ? null : provider,
    otp,
    logger: new Logger('sender-spec')
  }
  return { all, provider, otp: { generate, store }, userRepo }
}

describe('verification code sender', () => {
  // Scenario: two tenants with the same address. Expected: the identifier differs, and is the digest of the length-prefixed pair.
  it('keeps the identifier apart per tenant and per address', () => {
    expect(verificationIdentifier(HMAC_KEY, 'a', 'x@e.com')).toBe(
      hmacSha256('1:a:x@e.com', HMAC_KEY)
    )
    expect(verificationIdentifier(HMAC_KEY, 'a', 'x@e.com')).not.toBe(
      verificationIdentifier(HMAC_KEY, 'b', 'x@e.com')
    )
  })

  // Scenario: a provider and a free store. Expected: handed, the code kept for the ttl and passed on for the tenant.
  it('answers handed after keeping the code and passing it to the provider', async () => {
    const d = deps()
    expect(await sendVerificationCode(d.all, 't1', 'x@e.com', 'u1')).toBe('handed')
    expect(d.otp.store).toHaveBeenCalledWith(
      'email_verification',
      verificationIdentifier(HMAC_KEY, 't1', 'x@e.com'),
      '654321',
      600
    )
    await new Promise((resolve) => setImmediate(resolve))
    expect(d.provider.sendEmailVerificationOtp).toHaveBeenCalledWith('t1', 'x@e.com', '654321')
  })

  // Scenario: no provider. Expected: no_provider, the code is neither made nor kept.
  it('answers no_provider and keeps no code', async () => {
    const d = deps({ provider: false })
    expect(await sendVerificationCode(d.all, 't1', 'x@e.com', 'u1')).toBe('no_provider')
    expect(d.otp.store).not.toHaveBeenCalled()
    expect(d.otp.generate).not.toHaveBeenCalled()
  })

  // Scenario: the store fails. Expected: not_stored, and the provider is never reached.
  it('answers not_stored and sends nothing when the code is not kept', async () => {
    const d = deps({ storeFails: true })
    expect(await sendVerificationCode(d.all, 't1', 'x@e.com', 'u1')).toBe('not_stored')
    await new Promise((resolve) => setImmediate(resolve))
    expect(d.provider.sendEmailVerificationOtp).not.toHaveBeenCalled()
  })

  // Scenario: a missing, a verified and a foreign-tenant account. Expected: undefined and nothing kept, for each.
  it.each([
    ['missing', null],
    ['verified', { id: 'u1', tenantId: 't1', emailVerified: true }],
    ['foreign', { id: 'u1', tenantId: 't2', emailVerified: false }]
  ])('answers undefined for a %s account', async (_label, user) => {
    const d = deps({ user })
    expect(await sendToUnverified(d.all, 't1', 'x@e.com')).toBeUndefined()
    expect(d.otp.store).not.toHaveBeenCalled()
  })

  // Scenario: an unverified account of the tenant. Expected: the outcome of the send.
  it('answers the outcome for an unverified account', async () => {
    const d = deps()
    expect(await sendToUnverified(d.all, 't1', 'x@e.com')).toBe('handed')
    expect(d.userRepo.findByEmail).toHaveBeenCalledWith({ email: 'x@e.com', tenantId: 't1' })
  })
})
