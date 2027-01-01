/**
 * @fileoverview Tests that the one-time-code record and the login-failure counter of
 * `AuthService` keep a tenant and an address apart when either one contains the separator.
 *
 * @layer Test
 */

import type { Request } from 'express'

import { AuthService } from './auth.service'
import type { ResolvedOptions } from '../config/resolved-options'
import { hooksRefOf } from '../__tests__/hooks-ref-of'

const REQUEST = { ip: '1.2.3.4', headers: { 'user-agent': 'jest' } } as Partial<Request> as Request

/** An `AuthService` whose counter and code collaborators record what they are given. */
function build(): {
  service: AuthService
  resetFailures: jest.Mock
  verify: jest.Mock
} {
  const resetFailures = jest.fn().mockResolvedValue(undefined)
  const verify = jest.fn().mockRejectedValue(new Error('stop after the record is named'))
  const service = new AuthService(
    {
      hmacKey: 'a'.repeat(64),
      tenants: { mode: 'off' }
    } as Partial<ResolvedOptions> as ResolvedOptions,
    {} as never,
    null,
    hooksRefOf(null),
    {} as never,
    {} as never,
    { resetFailures } as never,
    {} as never,
    { verify } as never,
    {} as never,
    {} as never
  )
  return { service, resetFailures, verify }
}

describe('AuthService tenant and address boundary', () => {
  // The counter is keyed on a tenant and an address, both free text. Two pairs whose text differs
  // only where the separator falls must not share one, or one tenant's failed logins lock out,
  // and its unlock clears, another tenant's account.
  it('keeps the login counters of such pairs apart', async () => {
    const { service, resetFailures } = build()

    await service.unlockAccount('b:c@example.com', 'a')
    await service.unlockAccount('c@example.com', 'a:b')

    const [first, second] = resetFailures.mock.calls.map(([key]) => String(key))
    expect(first).not.toBe(second)
  })

  // The code record is keyed the same way. Such pairs must read different records, or one
  // tenant's code verifies another tenant's address.
  it('keeps the one-time-code records of such pairs apart', async () => {
    const { service, verify } = build()

    await service.verifyEmail('a', 'b:c@example.com', '123456', REQUEST).catch(() => undefined)
    await service.verifyEmail('a:b', 'c@example.com', '123456', REQUEST).catch(() => undefined)

    const [first, second] = verify.mock.calls.map(([, id]) => String(id))
    expect(first).toBeDefined()
    expect(first).not.toBe(second)
  })
})
