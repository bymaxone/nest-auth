/**
 * @fileoverview Booting the module with `accountDeletion.graceDays`: zero and an unset option boot,
 * and a value above zero boots only on a repository that implements the three scheduling methods.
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
async function boot(
  accountDeletion: unknown,
  repository: Record<string, jest.Mock> = { findById: jest.fn(), delete: jest.fn() },
  controllers: { accountDeletion: boolean } = { accountDeletion: true }
) {
  const module = await Test.createTestingModule({
    imports: [
      BymaxAuthModule.registerAsync({
        useFactory: () =>
          accountDeletion === undefined ? BASE : Object.assign({}, BASE, { accountDeletion }),
        controllers,
        extraProviders: [
          {
            provide: BYMAX_AUTH_REDIS_CLIENT,
            useValue: { ping: jest.fn().mockResolvedValue('PONG') }
          },
          {
            provide: BYMAX_AUTH_USER_REPOSITORY,
            useValue: repository
          }
        ]
      })
    ]
  }).compile()
  return module.init()
}

describe('BymaxAuthModule: accountDeletion.graceDays at boot', () => {
  const SCHEDULING = {
    scheduleDeletion: jest.fn(),
    cancelScheduledDeletion: jest.fn(),
    beginDeletion: jest.fn()
  }

  // Scenario: the deletion route is on with a grace period and the repository cannot schedule.
  // Expected: the boot stops there, not at a user's first request.
  it.each([1, 30, 90])(
    'refuses %s days on a repository that cannot schedule',
    async (graceDays) => {
      await expect(boot({ graceDays })).rejects.toThrow(
        /requires the user repository to implement scheduleDeletion, cancelScheduledDeletion, and beginDeletion/
      )
    }
  )

  // Scenario: a grace period above zero, the deletion route off, and a repository that implements
  // all three scheduling methods, so the repository check has nothing to refuse.
  // Expected: the boot names controllers.accountDeletion, since no route would ever schedule.
  it.each([1, 30, 90])('refuses %s days when the deletion route is off', async (graceDays) => {
    await expect(
      boot(
        { graceDays },
        { findById: jest.fn(), delete: jest.fn(), ...SCHEDULING },
        { accountDeletion: false }
      )
    ).rejects.toThrow(/requires controllers\.accountDeletion: true/)
  })

  it.each([1, 30, 90])('boots with %s days on a repository that schedules', async (graceDays) => {
    await expect(
      boot({ graceDays }, { findById: jest.fn(), delete: jest.fn(), ...SCHEDULING })
    ).resolves.toBeDefined()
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
