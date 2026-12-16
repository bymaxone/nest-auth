/**
 * @fileoverview Tests for the wiring of the capabilities route: `controllers.capabilities` mounts
 * the route, and the service behind it is registered and exported whatever the switch says.
 *
 * @layer Test
 */

import { Test } from '@nestjs/testing'

import {
  BYMAX_AUTH_REDIS_CLIENT,
  BYMAX_AUTH_REGISTERED_CONTROLLERS,
  BYMAX_AUTH_USER_REPOSITORY
} from './bymax-auth.constants'
import { BymaxAuthModule } from './bymax-auth.module'
import { CapabilitiesController } from './controllers/capabilities.controller'
import type { BymaxAuthModuleOptions } from './interfaces/auth-module-options.interface'
import { AuthCapabilitiesService } from './services/auth-capabilities.service'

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

/** Compiles the module with the given controller switches. */
function compile(controllers: BymaxAuthModuleOptions['controllers'] = {}) {
  return Test.createTestingModule({
    imports: [
      BymaxAuthModule.registerAsync({
        useFactory: () => OPTIONS,
        controllers,
        extraProviders: [REDIS, { provide: BYMAX_AUTH_USER_REPOSITORY, useValue: {} }]
      })
    ]
  }).compile()
}

describe('BymaxAuthModule — capabilities', () => {
  it('mounts the route when controllers.capabilities is on', async () => {
    const module = await compile({ capabilities: true })

    expect(module.get(CapabilitiesController)).toBeInstanceOf(CapabilitiesController)
  })

  // The default is off: a host that never asks for the route does not get one.
  it('mounts no route when the switch is absent', async () => {
    const module = await compile()

    expect(() => module.get(CapabilitiesController)).toThrow()
  })

  it('mounts no route when the switch is off', async () => {
    const module = await compile({ capabilities: false })

    expect(() => module.get(CapabilitiesController)).toThrow()
  })

  // A host that serves the value on its own path injects the service, so the switch must not
  // decide whether the service exists.
  it.each([
    ['on', { capabilities: true }],
    ['off', { capabilities: false }],
    ['absent', {}]
  ])('registers the service when the switch is %s', async (_label, controllers) => {
    const module = await compile(controllers)

    expect(module.get(AuthCapabilitiesService)).toBeInstanceOf(AuthCapabilitiesService)
  })

  // The OpenAPI document is built from this record: a route recorded as mounted that is not would
  // fail the consumer's document build, and one mounted but unrecorded would be left out of it.
  it.each([
    ['omitted', {}, false],
    ['false', { capabilities: false }, false],
    ['true', { capabilities: true }, true]
  ])('records the route as mounted for %s', async (_label, controllers, mounted) => {
    const module = await compile(controllers)

    expect(module.get<{ capabilities: boolean }>(BYMAX_AUTH_REGISTERED_CONTROLLERS)).toEqual(
      expect.objectContaining({ capabilities: mounted })
    )
  })
})
