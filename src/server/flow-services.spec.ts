/**
 * @fileoverview Tests for `FLOW_SERVICES`: the provisioner token resolves to the creator an `AuthService` bound.
 *
 * @layer Test
 */

import { BYMAX_AUTH_ACCOUNT_PROVISIONER } from './bymax-auth.constants'
import { FLOW_SERVICES } from './flow-services'
import { AuthService } from './services/auth.service'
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
})
