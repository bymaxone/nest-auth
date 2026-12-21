/**
 * @fileoverview The opt-in marker on a composed application, and the refusal of applications of one
 * process that disagree about it. Kept in a file of its own: the agreement is recorded per handler
 * function for the whole process, and the library's own controllers are shared by every application
 * a file boots.
 *
 * @layer Test
 */

import { Controller, Get, Module, UseGuards } from '@nestjs/common'
import { Test } from '@nestjs/testing'

import { BYMAX_AUTH_REDIS_CLIENT, BYMAX_AUTH_USER_REPOSITORY } from '../bymax-auth.constants'
import { BymaxAuthModule } from '../bymax-auth.module'
import { AuthRateLimit } from '../decorators/auth-rate-limit.decorator'
import { AuthRateLimitGuard } from '../guards/auth-rate-limit.guard'
import { BYMAX_RATE_LIMIT_EXTERNAL_LIMITER_METADATA } from './auth-rate-limit-marker'

const REDIS = {
  provide: BYMAX_AUTH_REDIS_CLIENT,
  useValue: { get: jest.fn(), set: jest.fn(), ping: jest.fn().mockResolvedValue('PONG') }
}
const USERS = { provide: BYMAX_AUTH_USER_REPOSITORY, useValue: {} }

/** A controller class of its own, so no earlier case has marked its handler. */
function fresh(): new () => object {
  @Controller('opt-in')
  @UseGuards(AuthRateLimitGuard)
  class OptIn {
    @Get('a')
    @AuthRateLimit({ default: { limit: 4, ttl: 90_000 } })
    limited(): string {
      return 'a'
    }
  }
  return OptIn
}

function compile(controller: new () => object, writeExternalMarker: boolean) {
  @Module({
    imports: [
      BymaxAuthModule.registerAsync({
        useFactory: () =>
          ({
            jwt: { secret: 'xY9!kL2@mN5#pQ8$rS1%tU4^vW7&zA0B' },
            roles: { hierarchy: { ADMIN: ['MEMBER'], MEMBER: [] } },
            rateLimit: { enabled: true, clientIpSource: 'peer', writeExternalMarker }
          }) as never,
        extraProviders: [REDIS, USERS] as never
      })
    ],
    controllers: [controller]
  })
  class Host {}
  return Test.createTestingModule({ imports: [Host] }).compile()
}

const marked = (target: object): unknown =>
  Reflect.getMetadata(BYMAX_RATE_LIMIT_EXTERNAL_LIMITER_METADATA, target)

describe('the opt-in marker', () => {
  // Scenario: the option is `true`, on two applications of one process and then on a third that leaves it
  // to its port. Expected: the handler is marked for a limiter that reads it, the applications that agree
  // both start, and the third refuses to start naming the handler and leaves the marker as it was, so no
  // application's route is left uncounted by core's limiter because of another's marker.
  it('is written when the option is true, and refuses an application that disagrees', async () => {
    const controller = fresh()
    const one = await compile(controller, true)
    await one.init()
    const two = await compile(controller, true)

    await expect(two.init()).resolves.toBeDefined()
    expect(marked(controller.prototype.limited)).toBe(true)

    const three = await compile(controller, false)

    await expect(three.init()).rejects.toThrow(/writeExternalMarker differs[^]*OptIn\.limited/)
    expect(marked(controller.prototype.limited)).toBe(true)
  })
})
