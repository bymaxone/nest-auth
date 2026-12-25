/**
 * @fileoverview Tests for `FLOW_SERVICES`: the provisioner token resolves to the creator an `AuthService` bound.
 *
 * @layer Test
 */

import {
  BYMAX_AUTH_ACCOUNT_PROVISIONER,
  BYMAX_AUTH_PLATFORM_PASSWORD_PREPARER
} from './bymax-auth.constants'
import { FLOW_SERVICES } from './flow-services'
import type { IPlatformPasswordPreparer } from './interfaces/platform-password-preparer.interface'
import { AuthService } from './services/auth.service'
import { PasswordService } from './services/password.service'
import { bindAccountCreator } from './utils/account-creator'

describe('FLOW_SERVICES', () => {
  // Scenario: the provisioner token's factory is handed an owner that bound a creator. Expected: the value it
  // builds hands the call to that creator, so the admin subpath reaches the library's own account creation.
  it('builds the provisioner token from the creator the AuthService bound', async () => {
    const provider = FLOW_SERVICES.find(
      (entry) =>
        typeof entry === 'object' &&
        'provide' in entry &&
        entry.provide === BYMAX_AUTH_ACCOUNT_PROVISIONER
    ) as { inject: unknown[]; useFactory: (auth: AuthService) => unknown }
    const provision = jest.fn().mockResolvedValue({ user: { id: 'u1' } })
    const owner = {}
    const kept = { account: { user: { id: 'u2' } } }
    const provisionKeepingRefusal = jest.fn().mockResolvedValue(kept)
    bindAccountCreator(owner, { provision, provisionKeepingRefusal })

    const provisioner = provider.useFactory(owner as AuthService) as {
      provisionAccount: (input: unknown) => Promise<unknown>
      provisionKeepingRefusal: (input: unknown) => Promise<unknown>
    }
    const input = { email: 'a@example.com', name: 'A', tenantId: 't1' }

    await expect(provisioner.provisionAccount(input)).resolves.toEqual({ user: { id: 'u1' } })
    expect(provision).toHaveBeenCalledWith(input)
    await expect(provisioner.provisionKeepingRefusal(input)).resolves.toBe(kept)
    expect(provisionKeepingRefusal).toHaveBeenCalledWith(input)
    expect(provider.inject).toEqual([AuthService])
  })

  // Scenario: the preparer token's factory gets the password service. Expected: the value it builds runs the
  // service's acceptability check then its hash, and the token injects that service.
  it('builds the platform preparer token from the password service', async () => {
    const provider = FLOW_SERVICES.find(
      (entry) =>
        typeof entry === 'object' &&
        'provide' in entry &&
        entry.provide === BYMAX_AUTH_PLATFORM_PASSWORD_PREPARER
    ) as { inject: unknown[]; useFactory: (passwords: unknown) => IPlatformPasswordPreparer }
    const passwords = {
      assertAcceptable: jest.fn().mockResolvedValue(undefined),
      hash: jest.fn().mockResolvedValue('HASHED')
    }
    const preparer = provider.useFactory(passwords)
    await expect(preparer.prepare('secret', 'password')).resolves.toBe('HASHED')
    expect(passwords.assertAcceptable).toHaveBeenCalledWith('secret', 'password')
    expect(provider.inject).toEqual([PasswordService])
  })
})
