/**
 * @fileoverview Tests for the wiring of account deletion: `controllers.accountDeletion` registers
 * the route and its service, and a repository that cannot delete stops the boot.
 *
 * @layer Test
 */

import { Test } from '@nestjs/testing'

import { BYMAX_AUTH_REDIS_CLIENT, BYMAX_AUTH_USER_REPOSITORY } from './bymax-auth.constants'
import { BymaxAuthModule } from './bymax-auth.module'
import { AccountDeletionController } from './controllers/account-deletion.controller'
import type { BymaxAuthModuleOptions } from './interfaces/auth-module-options.interface'
import { AccountDeletionService } from './services/account-deletion.service'

const OPTIONS: BymaxAuthModuleOptions = {
  jwt: { secret: 'xY9!kL2@mN5#pQ8$rS1%tU4^vW7&zA0B' },
  roles: { hierarchy: { ADMIN: ['MEMBER'], MEMBER: [] } },
  rateLimit: { clientIpSource: 'peer' }
}

// Booting checks the store answers a ping; nothing else is read from it here.
const REDIS = {
  provide: BYMAX_AUTH_REDIS_CLIENT,
  useValue: { ping: jest.fn().mockResolvedValue('PONG') }
}

/** Compiles the module with the given user repository and controller switches. */
function compile(userRepository: object, controllers: BymaxAuthModuleOptions['controllers'] = {}) {
  return Test.createTestingModule({
    imports: [
      BymaxAuthModule.registerAsync({
        useFactory: () => OPTIONS,
        controllers,
        extraProviders: [REDIS, { provide: BYMAX_AUTH_USER_REPOSITORY, useValue: userRepository }]
      })
    ]
  }).compile()
}

describe('BymaxAuthModule — account deletion', () => {
  const deleting = { findById: jest.fn(), delete: jest.fn() }

  it('registers the route and its service when controllers.accountDeletion is on', async () => {
    const module = await compile(deleting, { accountDeletion: true })

    expect(module.get(AccountDeletionController)).toBeInstanceOf(AccountDeletionController)
    expect(module.get(AccountDeletionService)).toBeInstanceOf(AccountDeletionService)
  })

  // The default is off: a consumer who never asks for the route does not get one.
  it('registers neither when the switch is absent', async () => {
    const module = await compile(deleting)

    expect(() => module.get(AccountDeletionController)).toThrow()
    expect(() => module.get(AccountDeletionService)).toThrow()
  })

  it('boots when the switch is on and the repository can delete', async () => {
    const module = await compile(deleting, { accountDeletion: true })

    await expect(module.init()).resolves.toBe(module)
  })

  // Failing at boot keeps a deployment from answering a deletion it cannot perform.
  it('refuses to boot when the switch is on and the repository implements no delete', async () => {
    const module = await compile({ findById: jest.fn() }, { accountDeletion: true })

    await expect(module.init()).rejects.toThrow(
      'BymaxAuthModule: controllers.accountDeletion is enabled but the configured user ' +
        'repository implements no delete.'
    )
  })

  // With the switch off nothing asks for delete, so a repository without one keeps booting.
  it('boots without the switch and a repository that implements no delete', async () => {
    const module = await compile({ findById: jest.fn() })

    await expect(module.init()).resolves.toBe(module)
  })
})
