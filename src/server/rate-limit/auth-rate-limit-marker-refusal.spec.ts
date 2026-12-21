/**
 * @fileoverview An application that writes the marker, started after one that binds only its port: the
 * other order of the refusal. Kept in a file of its own, because the agreement is recorded per handler
 * function for the whole process and the library's own controllers are shared by every application a
 * file boots.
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

describe('applications that disagree about the marker', () => {
  // Scenario: an application that leaves the marker to its port is running, and a second one built from the
  // same controller class writes it. Expected: the second refuses to start naming the handler, and nothing
  // is written to the handler, so the first application's route is still counted.
  it('refuses an application that writes the marker beside one that does not', async () => {
    const controller = fresh()
    const one = await compile(controller, false)
    await one.init()
    const two = await compile(controller, true)

    await expect(two.init()).rejects.toThrow(
      new RegExp(
        'rateLimit\\.writeExternalMarker differs between applications of this process that share ' +
          'OptIn\\.limited[^]*\\w+\\.\\w+, \\w+\\.\\w+\\. The marker is one value on the handler function, so an application that ' +
          "writes it makes another one's route uncounted by a limiter that reads it\\. Set it the same " +
          'in every application\\.'
      )
    )
    expect(marked(controller.prototype.limited)).toBeUndefined()
  })
})
