/**
 * @fileoverview Tests for the wiring of account deletion: `controllers.accountDeletion` registers
 * the route and its service, and a repository that cannot delete stops the boot.
 *
 * @layer Test
 */

import { Inject, Injectable, Module } from '@nestjs/common'
import { Test } from '@nestjs/testing'

import {
  BYMAX_AUTH_REDIS_CLIENT,
  BYMAX_AUTH_REGISTERED_CONTROLLERS,
  BYMAX_AUTH_USER_REPOSITORY
} from './bymax-auth.constants'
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

  // Scenario: a host module imports the auth module and injects the service into its own provider.
  // Expected: the provider resolves it. Why: the service is exported so a host can drive a
  // deletion from its own route; a provider that is registered but not exported would boot fine
  // and then fail only in the host.
  it('exports the service to a module that imports it', async () => {
    // Arrange
    @Injectable()
    class HostRoute {
      constructor(@Inject(AccountDeletionService) readonly deletion: AccountDeletionService) {}
    }
    @Module({
      imports: [
        BymaxAuthModule.registerAsync({
          useFactory: () => OPTIONS,
          controllers: { accountDeletion: true },
          extraProviders: [REDIS, { provide: BYMAX_AUTH_USER_REPOSITORY, useValue: deleting }]
        })
      ],
      providers: [HostRoute]
    })
    class HostModule {}

    // Act
    const module = await Test.createTestingModule({ imports: [HostModule] }).compile()

    // Assert
    expect(module.get(HostRoute).deletion).toBeInstanceOf(AccountDeletionService)
  })

  // Scenario: the switch is given as each value a host could pass. Expected: the registered-
  // controllers record, which the OpenAPI document is built from, says on only for the boolean
  // `true`. Why: the fragment names a handler the document must contain, so a record that said
  // on for a route that was never mounted would fail the consumer's document build.
  it.each([
    ['omitted', '{}', false],
    ['false', '{"accountDeletion":false}', false],
    ['true', '{"accountDeletion":true}', true]
  ])('records the route as mounted for %s: %s', async (_label, json, mounted) => {
    // Arrange
    const controllers = JSON.parse(json) as BymaxAuthModuleOptions['controllers']

    // Act
    const module = await compile(deleting, controllers)

    // Assert
    expect(module.get<{ accountDeletion: boolean }>(BYMAX_AUTH_REGISTERED_CONTROLLERS)).toEqual(
      expect.objectContaining({ accountDeletion: mounted })
    )
  })

  // A truthy value that is not a boolean never reaches the record: registration refuses it, so the
  // route cannot be switched on by `'yes'` or `1`. The value arrives as JSON text so a host's
  // untyped configuration is what the module sees.
  it.each([
    ['the string "yes"', '{"accountDeletion":"yes"}', '(received a string)'],
    ['the number 1', '{"accountDeletion":1}', '(received 1)']
  ])('refuses %s as the switch', (_label, json, received) => {
    // Arrange
    const controllers = JSON.parse(json) as BymaxAuthModuleOptions['controllers']

    // Act / Assert
    expect(() => compile(deleting, controllers)).toThrow(
      `controllers.accountDeletion must be true or false ${received}`
    )
  })
})
