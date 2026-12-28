/**
 * @fileoverview Booting the module with `accountDeletion.graceDays`: above zero is refused, zero
 * and an unset option boot.
 *
 * @layer Test
 */

import { Test } from '@nestjs/testing'

import { BYMAX_AUTH_REDIS_CLIENT, BYMAX_AUTH_USER_REPOSITORY } from './bymax-auth.constants'
import { BymaxAuthModule } from './bymax-auth.module'
import type { BymaxAuthModuleOptions } from './interfaces/auth-module-options.interface'

const BASE: BymaxAuthModuleOptions = {
  jwt: { secret: 'xY9!kL2@mN5#pQ8$rS1%tU4^vW7&zA0B' },
  roles: { hierarchy: { ADMIN: ['MEMBER'], MEMBER: [] } },
  rateLimit: { clientIpSource: 'peer' }
}

/** Compiles and initialises the module with the deletion route on and the given grace period. */
async function boot(accountDeletion: unknown) {
  const module = await Test.createTestingModule({
    imports: [
      BymaxAuthModule.registerAsync({
        useFactory: () =>
          accountDeletion === undefined ? BASE : Object.assign({}, BASE, { accountDeletion }),
        controllers: { accountDeletion: true },
        extraProviders: [
          {
            provide: BYMAX_AUTH_REDIS_CLIENT,
            useValue: { ping: jest.fn().mockResolvedValue('PONG') }
          },
          {
            provide: BYMAX_AUTH_USER_REPOSITORY,
            useValue: { findById: jest.fn(), delete: jest.fn() }
          }
        ]
      })
    ]
  }).compile()
  return module.init()
}

describe('BymaxAuthModule: accountDeletion.graceDays at boot', () => {
  // Scenario: no component reads the grace period. Expected: a value above zero is refused instead
  // of deleting at once behind an accepted option.
  it.each([1, 30, 90])('refuses %s days', async (graceDays) => {
    await expect(boot({ graceDays })).rejects.toThrow(/does not schedule deletions/)
  })

  // Scenario: the group written as a number or as text, by a host in JavaScript or through a cast.
  // Expected: a refusal naming the option, because read as an object it would yield no grace period
  // and the module would boot with the route deleting at once.
  it.each([[30], ['30'], [true]])(
    'refuses accountDeletion given as %p',
    async (accountDeletion) => {
      await expect(boot(accountDeletion)).rejects.toThrow(/accountDeletion/)
    }
  )

  it.each([[undefined], [{}], [{ graceDays: 0 }]])('boots with %p', async (accountDeletion) => {
    await expect(boot(accountDeletion)).resolves.toBeDefined()
  })
})
