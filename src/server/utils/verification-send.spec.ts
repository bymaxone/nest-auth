/**
 * @fileoverview The verification send the `admin` subpath receives: one token for both bundles, the same
 * cooldown as the public resend, the tenant taken from the account it is given, and `true` only when a
 * message was handed to the email provider.
 *
 * @layer Test
 */

import { Logger } from '@nestjs/common'

import { BYMAX_AUTH_VERIFICATION_SEND as ADMIN_TOKEN } from '../../admin/verification-send'
import { ADMIN_CAPABILITIES, ADMIN_CAPABILITY_TOKENS } from './admin-capabilities'
import { BYMAX_AUTH_EMAIL_PROVIDER } from '../bymax-auth.constants'
import { hmacSha256 } from '../crypto/secure-token'
import { NoOpEmailProvider } from '../providers/no-op-email.provider'
import { AuthRedisService } from '../redis/auth-redis.service'
import { OtpService } from '../services/otp.service'
import { BYMAX_AUTH_VERIFICATION_SEND, VERIFICATION_SEND } from './verification-send'
import type { VerificationSend } from './verification-send'

const HMAC_KEY = 'k'.repeat(32)
const cooldownOf = (tenantId: string, email: string): string =>
  `resend:email_verification:${hmacSha256(`${tenantId.length}:${tenantId}:${email}`, HMAC_KEY)}`

interface Setup {
  held?: boolean
  user?: Record<string, unknown> | null
  provider?: boolean | 'noop' | 'noop-subclass'
  stored?: boolean
  lookup?: 'throw'
}

function build(setup: Setup = {}) {
  const redis = {
    setnx: jest.fn().mockResolvedValue(setup.held !== true),
    del: jest.fn().mockResolvedValue(1)
  }
  const user =
    setup.user === undefined ? { id: 'u1', tenantId: 't1', emailVerified: false } : setup.user
  const userRepo = {
    findByEmail:
      setup.lookup === 'throw'
        ? jest.fn().mockRejectedValue(new Error('db down'))
        : jest.fn().mockResolvedValue(user),
    findById: jest.fn().mockResolvedValue(null)
  }
  const emailProvider = { sendEmailVerificationOtp: jest.fn().mockResolvedValue(undefined) }
  class Subclass extends NoOpEmailProvider {}
  const given =
    setup.provider === 'noop'
      ? new NoOpEmailProvider()
      : setup.provider === 'noop-subclass'
        ? new Subclass()
        : emailProvider
  const otp = {
    generate: jest.fn().mockReturnValue('123456'),
    store:
      setup.stored === false
        ? jest.fn().mockRejectedValue(new Error('redis down'))
        : jest.fn().mockResolvedValue(undefined)
  }
  const options = { hmacKey: HMAC_KEY, emailVerification: { otpTtlSeconds: 600 } }
  const factory = (VERIFICATION_SEND as { useFactory: (...a: unknown[]) => VerificationSend })
    .useFactory
  const send = factory(options, userRepo, setup.provider === false ? null : given, redis, otp)
  return { send, redis, userRepo, emailProvider, otp }
}

describe('verification send', () => {
  // Scenario: the two bundles each declare the token. Expected: the same symbol.
  it('is one token for the main entry and the admin subpath', () => {
    expect(ADMIN_TOKEN).toBe(BYMAX_AUTH_VERIFICATION_SEND)
  })

  // Scenario: the provider is registered in the module. Expected: it binds the token and asks for exactly its parts.
  it('is bound to its token and injected with its parts', () => {
    const provider = VERIFICATION_SEND as { provide: unknown; inject: unknown[] }
    expect(provider.provide).toBe(BYMAX_AUTH_VERIFICATION_SEND)
    expect(provider.inject).toHaveLength(5)
    expect(provider.inject.slice(3)).toEqual([AuthRedisService, OtpService])
  })

  // Scenario: a host with no email provider boots the module. Expected: the provider is an optional dependency.
  it('asks for the email provider as an optional dependency', () => {
    const provider = VERIFICATION_SEND as { inject: unknown[] }
    expect(provider.inject[2]).toEqual({ token: BYMAX_AUTH_EMAIL_PROVIDER, optional: true })
  })

  // Scenario: the module registers the admin capabilities. Expected: the send is provided and shared with the admin subpath.
  it('is registered with the admin capabilities', () => {
    expect(ADMIN_CAPABILITIES).toContain(VERIFICATION_SEND)
    expect(ADMIN_CAPABILITY_TOKENS).toContain(BYMAX_AUTH_VERIFICATION_SEND)
  })

  // Scenario: the module's default provider, which only logs. Expected: false, with the code stored and the
  // cooldown held as for any provider.
  it('answers false for the built-in no-operation provider and still holds the cooldown', async () => {
    const s = build({ provider: 'noop' })
    expect(await s.send.resend({ tenantId: 't1', email: 'ann@example.com' })).toBe(false)
    expect(s.otp.store).toHaveBeenCalledTimes(1)
    expect(s.redis.del).not.toHaveBeenCalled()
  })

  // Scenario: a host provider that extends the built-in one. Expected: it counts as delivering.
  it('answers true for a subclass of the built-in provider', async () => {
    const s = build({ provider: 'noop-subclass' })
    expect(await s.send.resend({ tenantId: 't1', email: 'ann@example.com' })).toBe(true)
  })

  // Scenario: an unverified account of the tenant, a free cooldown. Expected: the code is stored under the
  // account's identifier, handed to the provider for the tenant, and the call answers true.
  it('hands a stored code to the provider and answers true', async () => {
    const s = build()
    expect(await s.send.resend({ tenantId: 't1', email: 'ann@example.com' })).toBe(true)
    expect(s.otp.store).toHaveBeenCalledWith(
      'email_verification',
      hmacSha256('2:t1:ann@example.com', HMAC_KEY),
      '123456',
      600
    )
    await new Promise((resolve) => setImmediate(resolve))
    expect(s.emailProvider.sendEmailVerificationOtp).toHaveBeenCalledWith(
      't1',
      'ann@example.com',
      '123456'
    )
  })

  // Scenario: the address arrives in another case. Expected: it draws on the cooldown the public route
  // draws on, the key built from the lower-case address in the same tenant.
  it('takes the cooldown of the public resend for the normalised address', async () => {
    const s = build()
    await s.send.resend({ tenantId: 't1', email: 'Ann@Example.COM' })
    expect(s.redis.setnx).toHaveBeenCalledWith(cooldownOf('t1', 'ann@example.com'), 60)
    expect(s.userRepo.findByEmail).toHaveBeenCalledWith({
      email: 'ann@example.com',
      tenantId: 't1'
    })
  })

  // Scenario: the cooldown is held (by the public route or an earlier send). Expected: nothing is looked up
  // or sent, and the answer is false.
  it('answers false and touches nothing while the cooldown is held', async () => {
    const s = build({ held: true })
    expect(await s.send.resend({ tenantId: 't1', email: 'ann@example.com' })).toBe(false)
    expect(s.userRepo.findByEmail).not.toHaveBeenCalled()
    expect(s.otp.store).not.toHaveBeenCalled()
    expect(s.redis.del).not.toHaveBeenCalled()
  })

  // Scenario: no account, an account already verified, an account of another tenant. Expected: false for
  // each, with nothing stored or sent, kept apart from the held cooldown.
  it.each([
    ['no account', null],
    ['a verified account', { id: 'u1', tenantId: 't1', emailVerified: true }],
    ['an account of another tenant', { id: 'u1', tenantId: 't2', emailVerified: false }]
  ])('answers false for %s and sends nothing', async (_label, user) => {
    const s = build({ user })
    expect(await s.send.resend({ tenantId: 't1', email: 'ann@example.com' })).toBe(false)
    expect(s.redis.setnx).toHaveBeenCalledTimes(1)
    expect(s.otp.store).not.toHaveBeenCalled()
    expect(s.emailProvider.sendEmailVerificationOtp).not.toHaveBeenCalled()
  })

  // Scenario: no email provider is configured. Expected: false, and no code is kept for a mail that is not sent.
  it('answers false without a provider', async () => {
    const s = build({ provider: false })
    expect(await s.send.resend({ tenantId: 't1', email: 'ann@example.com' })).toBe(false)
    expect(s.otp.store).not.toHaveBeenCalled()
  })

  // Scenario: no email provider is configured. Expected: the missing provider is logged under this send's name.
  it('logs a missing provider under its own logger name', async () => {
    const contexts: unknown[] = []
    const spy = jest.spyOn(Logger.prototype, 'warn').mockImplementation(function (this: Logger) {
      contexts.push(Reflect.get(this, 'context'))
    })
    try {
      await build({ provider: false }).send.resend({ tenantId: 't1', email: 'ann@example.com' })
      expect(contexts).toEqual(['VerificationSend'])
    } finally {
      spy.mockRestore()
    }
  })

  // Scenario: the code cannot be stored. Expected: false, and nothing is handed to the provider.
  it('answers false when the code could not be stored', async () => {
    const s = build({ stored: false })
    expect(await s.send.resend({ tenantId: 't1', email: 'ann@example.com' })).toBe(false)
    await new Promise((resolve) => setImmediate(resolve))
    expect(s.emailProvider.sendEmailVerificationOtp).not.toHaveBeenCalled()
  })

  // Scenario: the account lookup raises. Expected: the call raises and releases the cooldown it took.
  it('raises and releases the cooldown when the work fails', async () => {
    const s = build({ lookup: 'throw' })
    await expect(s.send.resend({ tenantId: 't1', email: 'ann@example.com' })).rejects.toThrow(
      'db down'
    )
    expect(s.redis.del).toHaveBeenCalledWith(cooldownOf('t1', 'ann@example.com'))
  })
})
