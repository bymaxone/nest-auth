/**
 * @fileoverview Tests for the wiring of profile: `controllers.profile` registers
 * the route and its service, and a repository that cannot write a name stops the boot.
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
import { ProfileController } from './controllers/profile.controller'
import type { BymaxAuthModuleOptions } from './interfaces/auth-module-options.interface'
import { ProfileService } from './services/profile.service'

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

describe('BymaxAuthModule — profile', () => {
  const renaming = { findById: jest.fn(), updateProfile: jest.fn() }

  it('registers the route and its service when controllers.profile is on', async () => {
    const module = await compile(renaming, { profile: true })

    expect(module.get(ProfileController)).toBeInstanceOf(ProfileController)
    expect(module.get(ProfileService)).toBeInstanceOf(ProfileService)
  })

  // The default is off: a consumer who never asks for the route does not get one.
  it('registers neither when the switch is absent', async () => {
    const module = await compile(renaming)

    expect(() => module.get(ProfileController)).toThrow()
    expect(() => module.get(ProfileService)).toThrow()
  })

  it('boots when the switch is on and the repository can write a name', async () => {
    const module = await compile(renaming, { profile: true })

    await expect(module.init()).resolves.toBe(module)
  })

  // Failing at boot keeps a deployment from answering a rename it cannot perform.
  it('refuses to boot when the switch is on and the repository implements no updateProfile', async () => {
    const module = await compile({ findById: jest.fn() }, { profile: true })

    await expect(module.init()).rejects.toThrow(
      'BymaxAuthModule: controllers.profile is enabled but the configured user ' +
        'repository implements no updateProfile.'
    )
  })

  // With the switch off nothing asks for updateProfile, so a repository without updateProfile keeps booting.
  it('boots without the switch and a repository that implements no updateProfile', async () => {
    const module = await compile({ findById: jest.fn() })

    await expect(module.init()).resolves.toBe(module)
  })

  // Scenario: a host module imports the auth module and injects the service into its own provider.
  // Expected: the provider resolves it. Why: the service is exported so a host can drive a
  // rename from its own route; a provider that is registered but not exported would boot fine
  // and then fail only in the host.
  it('exports the service to a module that imports it', async () => {
    // Arrange
    @Injectable()
    class HostRoute {
      constructor(@Inject(ProfileService) readonly rename: ProfileService) {}
    }
    @Module({
      imports: [
        BymaxAuthModule.registerAsync({
          useFactory: () => OPTIONS,
          controllers: { profile: true },
          extraProviders: [REDIS, { provide: BYMAX_AUTH_USER_REPOSITORY, useValue: renaming }]
        })
      ],
      providers: [HostRoute]
    })
    class HostModule {}

    // Act
    const module = await Test.createTestingModule({ imports: [HostModule] }).compile()

    // Assert
    expect(module.get(HostRoute).rename).toBeInstanceOf(ProfileService)
  })

  // Scenario: the switch is given as each value a host could pass. Expected: the registered-
  // controllers record, which the OpenAPI document is built from, says on only for the boolean
  // `true`. Why: the fragment names a handler the document must contain, so a record that said
  // on for a route that was never mounted would fail the consumer's document build.
  it.each([
    ['omitted', '{}', false],
    ['false', '{"profile":false}', false],
    ['true', '{"profile":true}', true]
  ])('records the route as mounted for %s: %s', async (_label, json, mounted) => {
    // Arrange
    const controllers = JSON.parse(json) as BymaxAuthModuleOptions['controllers']

    // Act
    const module = await compile(renaming, controllers)

    // Assert
    expect(module.get<{ profile: boolean }>(BYMAX_AUTH_REGISTERED_CONTROLLERS)).toEqual(
      expect.objectContaining({ profile: mounted })
    )
  })

  // A truthy value that is not a boolean never reaches the record: registration refuses it, so the
  // route cannot be switched on by `'yes'` or `1`. The value arrives as JSON text so a host's
  // untyped configuration is what the module sees.
  it.each([
    ['the string "yes"', '{"profile":"yes"}', '(received a string)'],
    ['the number 1', '{"profile":1}', '(received 1)']
  ])('refuses %s as the switch', (_label, json, received) => {
    // Arrange
    const controllers = JSON.parse(json) as BymaxAuthModuleOptions['controllers']

    // Act / Assert
    expect(() => compile(renaming, controllers)).toThrow(
      `controllers.profile must be true or false ${received}`
    )
  })
})
