/**
 * @fileoverview Tests that the one-time-code record of `PasswordResetService` keeps a tenant and
 * an address apart when either one contains the separator.
 *
 * @layer Test
 */

import type { Request } from 'express'

import { PasswordResetService } from './password-reset.service'
import type { ResolvedOptions } from '../config/resolved-options'
import { hooksRefOf } from '../__tests__/hooks-ref-of'

const REQUEST = { ip: '1.2.3.4', headers: { 'user-agent': 'jest' } } as Partial<Request> as Request

describe('PasswordResetService tenant and address boundary', () => {
  // The resend cooldown is keyed on the same identifier as the code record. Two pairs whose text
  // differs only where the separator falls must not share it, or one tenant's resend request
  // spends another tenant's cooldown.
  it('keeps the records of such pairs apart', async () => {
    const setnx = jest.fn().mockResolvedValue(true)
    const service = new PasswordResetService(
      {
        tenants: { mode: 'off' },
        hmacKey: 'a'.repeat(64),
        passwordReset: { method: 'otp', otpLength: 6, otpTtlSeconds: 600 }
      } as Partial<ResolvedOptions> as ResolvedOptions,
      { findByEmail: jest.fn().mockResolvedValue(null) } as never,
      null,
      hooksRefOf(null),
      {} as never,
      {} as never,
      { setnx } as never,
      {} as never,
      {} as never
    )

    await service.resendOtp({ email: 'b:c@example.com', tenantId: 'a' }, REQUEST)
    await service.resendOtp({ email: 'c@example.com', tenantId: 'a:b' }, REQUEST)

    const [first, second] = setnx.mock.calls.map(([key]) => String(key))
    expect(first).toMatch(/^resend:password_reset:/)
    expect(first).not.toBe(second)
  })
})
