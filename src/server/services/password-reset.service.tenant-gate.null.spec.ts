/**
 * @fileoverview The four password-reset entry points of a service built with no tenant gate: in
 * `enforce` the tenant the resolver names is refused with `FEATURE_NOT_CONFIGURED` before any
 * collaborator is touched; in `observe` and `off` the flow goes on as before.
 *
 * @layer Test
 */

import type { Request } from 'express'

import { PasswordResetService } from './password-reset.service'
import { stubOf } from '../__tests__/stub-of'
import { tripwire } from '../__tests__/tripwire'
import { AUTH_ERROR_CODES } from '../errors/auth-error-codes'
import { AuthException } from '../errors/auth-exception'

type Mode = 'off' | 'observe' | 'enforce'

/** A service with no gate whose every collaborator records a call and throws. */
function build(mode: Mode) {
  const wire = tripwire()
  const options = {
    hmacKey: 'k',
    tenants: { mode, reservedLabels: [], cacheTtlSeconds: 0, minDeletionDelayDays: 1 },
    tenantIdResolver: () => 'tenant-1',
    passwordReset: {
      method: 'otp',
      otpTtlSeconds: 600,
      tokenTtlSeconds: 3600,
      resendCooldownSeconds: 60
    }
  }
  const service = new PasswordResetService(
    options as never,
    wire.stand as never,
    null,
    wire.stand as never,
    wire.stand as never,
    wire.stand as never,
    wire.stand as never,
    wire.stand as never,
    wire.stand as never
  )
  return { service, wire }
}

const REQUEST = stubOf<Request>({ headers: { 'user-agent': 'jest' }, ip: '1.2.3.4' })
const EMAIL = 'u@example.com'
const ENTRY_POINTS = [
  [
    'initiateReset',
    (s: PasswordResetService) => s.initiateReset({ email: EMAIL } as never, REQUEST)
  ],
  [
    'resetPassword',
    (s: PasswordResetService) =>
      s.resetPassword({ email: EMAIL, otp: '123456', newPassword: 'Secure123!' } as never, REQUEST)
  ],
  [
    'verifyOtp',
    (s: PasswordResetService) => s.verifyOtp({ email: EMAIL, otp: '123456' } as never, REQUEST)
  ],
  ['resendOtp', (s: PasswordResetService) => s.resendOtp({ email: EMAIL } as never, REQUEST)]
] as const

describe('PasswordResetService with no tenant gate', () => {
  it.each(ENTRY_POINTS)(
    'refuses %s with FEATURE_NOT_CONFIGURED before any collaborator is touched in enforce',
    async (_name, call) => {
      // Scenario: a resolver that names a tenant, tenants.mode 'enforce', no TenantGateService built.
      // Expected: FEATURE_NOT_CONFIGURED; the repository, OTP, Redis and lockout collaborators are not called.
      const { service, wire } = build('enforce')

      const refusal: unknown = await call(service).catch((error: unknown) => error)

      expect(refusal).toBeInstanceOf(AuthException)
      expect((refusal as AuthException).getResponse()).toMatchObject({
        error: { code: AUTH_ERROR_CODES.FEATURE_NOT_CONFIGURED }
      })
      expect(wire.calls).toEqual([])
    }
  )

  it.each(
    ENTRY_POINTS.flatMap(([name, call]) => [
      ['off', name, call] as const,
      ['observe', name, call] as const
    ])
  )('goes on past the tenant step when the mode is %s for %s', async (mode, _name, call) => {
    // Scenario: the same resolver with no gate and a non-enforce mode.
    // Expected: the flow reaches a collaborator (the tripwire) instead of refusing.
    const { service, wire } = build(mode)

    // The enumeration-proof entry points answer a failed lookup their own way, so only the reach is asserted.
    await call(service).catch(() => undefined)

    expect(wire.calls.length).toBeGreaterThan(0)
  })
})
