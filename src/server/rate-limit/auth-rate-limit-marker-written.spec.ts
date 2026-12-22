/**
 * @fileoverview An application that writes the external-limiter marker stays silent about it being unread,
 * with or without a core limiter. Apart from `auth-rate-limit-marker-unread.spec.ts` because the marker is
 * metadata on the library's own controllers, so one process cannot hold applications that set the option
 * differently.
 *
 * @layer Test
 */

import { Controller, Get, Logger, Module, UseGuards } from '@nestjs/common'
import { Test } from '@nestjs/testing'

import { BYMAX_AUTH_REDIS_CLIENT, BYMAX_AUTH_USER_REPOSITORY } from '../bymax-auth.constants'
import { BymaxAuthModule } from '../bymax-auth.module'
import { AuthRateLimit } from '../decorators/auth-rate-limit.decorator'
import { AuthRateLimitGuard } from '../guards/auth-rate-limit.guard'
import { BYMAX_RATE_LIMIT_OPTIONS_TOKEN } from './auth-rate-limit-external-limiter'

// Stands in for core's limiter module, which this package may not import: what the warning reads is the
// options key, so a provider under it is what a registered core limiter looks like from here.
const CORE_LIMITER = { provide: BYMAX_RATE_LIMIT_OPTIONS_TOKEN, useValue: Object.freeze({}) }
const WINDOW = { default: { limit: 4, ttl: 90_000 } }
const REDIS = {
  provide: BYMAX_AUTH_REDIS_CLIENT,
  useValue: { get: jest.fn(), set: jest.fn(), ping: jest.fn().mockResolvedValue('PONG') }
}
const USERS = { provide: BYMAX_AUTH_USER_REPOSITORY, useValue: {} }
const WARNED = Symbol.for('@bymax-one/nest-auth:rate-limit-marker-unread-warned')

function fresh(): new () => object {
  @Controller('written')
  @UseGuards(AuthRateLimitGuard)
  class Limited {
    @Get('a')
    @AuthRateLimit(WINDOW)
    limited(): string {
      return 'a'
    }
  }
  return Limited
}

async function boot(core: boolean): Promise<void> {
  @Module({
    imports: [
      BymaxAuthModule.registerAsync({
        useFactory: () =>
          ({
            jwt: { secret: 'xY9!kL2@mN5#pQ8$rS1%tU4^vW7&zA0B' },
            roles: { hierarchy: { ADMIN: ['MEMBER'], MEMBER: [] } },
            rateLimit: { enabled: true, clientIpSource: 'peer', writeExternalMarker: true }
          }) as never,
        extraProviders: [REDIS, USERS] as never
      })
    ],
    controllers: [fresh()],
    providers: core ? [CORE_LIMITER] : []
  })
  class Host {}
  const module = await Test.createTestingModule({ imports: [Host] }).compile()
  await module.init()
}

describe('unread external-limiter marker warning with the marker written', () => {
  // Scenario: the marker is written, with and without a core limiter wired. Expected: no warning.
  it('stays silent when the marker is written', async () => {
    Reflect.deleteProperty(globalThis, WARNED)
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined)

    await boot(false)
    await boot(true)

    const unread = warn.mock.calls.filter(
      ([entry]) => (entry as { event?: string }).event === 'AUTH_RATE_LIMIT_MARKER_UNREAD'
    )
    warn.mockRestore()
    expect(unread).toHaveLength(0)
  })
})
