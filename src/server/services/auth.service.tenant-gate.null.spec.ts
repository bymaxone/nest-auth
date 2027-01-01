/**
 * @fileoverview Password sign-in by an AuthService built with no tenant gate: in `enforce` the tenant
 * the resolver names is refused with `FEATURE_NOT_CONFIGURED` before any collaborator is touched; in
 * `observe` and `off` the flow goes on as before.
 *
 * @layer Test
 */

import type { Request } from 'express'

import { AuthService } from './auth.service'
import { stubOf } from '../__tests__/stub-of'
import { TRIPPED, tripwire } from '../__tests__/tripwire'
import { AUTH_ERROR_CODES } from '../errors/auth-error-codes'
import { AuthException } from '../errors/auth-exception'

type Mode = 'off' | 'observe' | 'enforce'

/** A service with no gate whose every collaborator records a call and throws. */
function build(mode: Mode) {
  const wire = tripwire()
  const options = {
    hmacKey: 'k',
    tenants: { mode, reservedLabels: [], cacheTtlSeconds: 0, minDeletionDelayDays: 1 },
    tenantIdResolver: () => 'tenant-1'
  }
  const service = new AuthService(
    options as never,
    wire.stand as never,
    null,
    wire.stand as never,
    wire.stand as never,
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
const DTO = { email: 'u@example.com', password: 'Secure123!' }

describe('AuthService.login with no tenant gate', () => {
  it('refuses with FEATURE_NOT_CONFIGURED before any collaborator is touched in enforce', async () => {
    // Scenario: a resolver that names a tenant, tenants.mode 'enforce', no TenantGateService built.
    // Expected: FEATURE_NOT_CONFIGURED; the repository, lockout and token collaborators are not called.
    const { service, wire } = build('enforce')

    const refusal: unknown = await service.login(DTO, REQUEST).catch((error: unknown) => error)

    expect(refusal).toBeInstanceOf(AuthException)
    expect((refusal as AuthException).getResponse()).toMatchObject({
      error: { code: AUTH_ERROR_CODES.FEATURE_NOT_CONFIGURED }
    })
    expect(wire.calls).toEqual([])
  })

  it.each(['off', 'observe'] as const)(
    'goes on to the account lookup when the mode is %s',
    async (mode) => {
      // Scenario: the same resolver with no gate and a non-enforce mode.
      // Expected: the flow reaches a collaborator (the tripwire) instead of refusing.
      const { service, wire } = build(mode)

      await expect(service.login(DTO, REQUEST)).rejects.toBe(TRIPPED)

      expect(wire.calls.length).toBeGreaterThan(0)
    }
  )
})
