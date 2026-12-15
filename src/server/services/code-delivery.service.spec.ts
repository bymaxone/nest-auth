/**
 * `CodeDeliveryService.describe`: the configured lifetime of a flow's code and the cooldown left for
 * an address, read from that address's cooldown key and nothing else.
 */

import { Test } from '@nestjs/testing'

import { CodeDeliveryService } from './code-delivery.service'
import { BYMAX_AUTH_OPTIONS } from '../bymax-auth.constants'
import { hmacSha256 } from '../crypto/secure-token'
import { AUTH_ERROR_CODES } from '../errors/auth-error-codes'
import { AuthException } from '../errors/auth-exception'
import { AuthRedisService } from '../redis/auth-redis.service'

const HMAC_KEY = 'k'.repeat(64)
const redis = { ttl: jest.fn() }

async function serviceFor(method: 'otp' | 'token'): Promise<CodeDeliveryService> {
  const options = {
    hmacKey: HMAC_KEY,
    emailVerification: { otpTtlSeconds: 111 },
    passwordReset: { method, otpTtlSeconds: 222, tokenTtlSeconds: 333 }
  }
  const module = await Test.createTestingModule({
    providers: [
      CodeDeliveryService,
      { provide: BYMAX_AUTH_OPTIONS, useValue: options },
      { provide: AuthRedisService, useValue: redis }
    ]
  }).compile()
  return module.get(CodeDeliveryService)
}

beforeEach(() => {
  jest.resetAllMocks()
})

describe('CodeDeliveryService.describe', () => {
  // Scenario: an address that never asked for anything. Expected: the configured lifetime of the
  // flow, following the password-reset method, and no cooldown.
  it.each([
    ['email_verification', 'otp', 111],
    ['email_verification', 'token', 111],
    ['password_reset', 'otp', 222],
    ['password_reset', 'token', 333]
  ] as const)('answers %s under the %s method with %i seconds', async (flow, method, seconds) => {
    redis.ttl.mockResolvedValue(-2)
    const service = await serviceFor(method)

    await expect(
      service.describe(flow, { tenantId: 'tenant-1', email: 'user@example.com' })
    ).resolves.toStrictEqual({ expiresInSeconds: seconds, resendAvailableInSeconds: 0 })
  })

  // Scenario: the address is written in another case. Expected: the key the flow itself claims, so
  // the time left is read from the same cooldown.
  it.each(['email_verification', 'password_reset'] as const)(
    'reads the %s cooldown of the normalized address',
    async (flow) => {
      redis.ttl.mockResolvedValue(42)
      const service = await serviceFor('otp')

      await expect(
        service.describe(flow, { tenantId: 'tenant-1', email: ' USER@Example.COM ' })
      ).resolves.toMatchObject({ resendAvailableInSeconds: 42 })

      expect(redis.ttl).toHaveBeenCalledTimes(1)
      expect(redis.ttl).toHaveBeenCalledWith(
        `resend:${flow}:${hmacSha256('8:tenant-1:user@example.com', HMAC_KEY)}`
      )
    }
  )

  // Scenario: the store cannot answer. Expected: its failure, with no partial answer.
  it('passes on the failure of the store', async () => {
    const failure = new Error('store down')
    redis.ttl.mockRejectedValue(failure)
    const service = await serviceFor('otp')

    await expect(
      service.describe('password_reset', { tenantId: 'tenant-1', email: 'user@example.com' })
    ).rejects.toBe(failure)
  })

  // Scenario: a lone surrogate in the tenant or the address, which hashes as U+FFFD and so would read
  // another identifier's cooldown. Expected: a validation refusal and no Redis read; U+FFFD itself,
  // which is well formed, is read.
  it.each([
    ['tenantId', { tenantId: 't\uD800', email: 'user@example.com' }],
    ['tenantId', { tenantId: 't\uDC00', email: 'user@example.com' }],
    ['email', { tenantId: 'tenant-1', email: 'user\uD800@example.com' }],
    ['email', { tenantId: 'tenant-1', email: 'user\uDC00@example.com' }]
  ] as const)('refuses a lone surrogate in the %s', async (field, ref) => {
    const service = await serviceFor('otp')

    const refused = await service.describe('password_reset', ref).catch((error: unknown) => error)

    expect(refused).toBeInstanceOf(AuthException)
    expect((refused as AuthException).getResponse()).toMatchObject({
      error: { code: AUTH_ERROR_CODES.VALIDATION, details: [{ field }] }
    })
    expect(redis.ttl).not.toHaveBeenCalled()
  })

  it('reads the cooldown of an identifier holding U+FFFD', async () => {
    redis.ttl.mockResolvedValue(7)
    const service = await serviceFor('otp')

    await expect(
      service.describe('password_reset', { tenantId: 't\uFFFD', email: 'user@example.com' })
    ).resolves.toMatchObject({ resendAvailableInSeconds: 7 })
  })
})
