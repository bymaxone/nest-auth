/**
 * @fileoverview The startup warning for an application whose external-limiter marker is off while no
 * core limiter reads the port, observed on a composed application. Applications that write the marker
 * are in `auth-rate-limit-marker-written.spec.ts`: the library's own controllers carry the marker, so one
 * process cannot hold applications that set the option differently.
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
/** What core's limiter module binds once it is wired: its resolved options, under its own key. */
/** Where the process records that the warning was written. */
const WARNED = Symbol.for('@bymax-one/nest-auth:rate-limit-marker-unread-warned')

// A class for each application: the marker is metadata on the handler function, so applications that
// share a class and set the option differently are refused at startup.
function fresh(): new () => object {
  @Controller('unread')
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

async function boot(options: {
  enabled?: boolean
  core?: boolean
  routes?: boolean
}): Promise<void> {
  @Module({
    imports: [
      BymaxAuthModule.registerAsync({
        controllers: options.routes === false ? { auth: false, passwordReset: false } : undefined,
        useFactory: () =>
          ({
            jwt: { secret: 'xY9!kL2@mN5#pQ8$rS1%tU4^vW7&zA0B' },
            roles: { hierarchy: { ADMIN: ['MEMBER'], MEMBER: [] } },
            rateLimit: {
              enabled: options.enabled ?? true,
              clientIpSource: 'peer',
              writeExternalMarker: false
            }
          }) as never,
        extraProviders: [REDIS, USERS] as never
      })
    ],
    controllers: options.routes === false ? [] : [fresh()],
    providers: options.core === true ? [CORE_LIMITER] : []
  })
  class Host {}
  const module = await Test.createTestingModule({ imports: [Host] }).compile()
  await module.init()
}

describe('unread external-limiter marker warning', () => {
  let warn: jest.SpyInstance
  beforeEach(() => {
    Reflect.deleteProperty(globalThis, WARNED)
    warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined)
  })
  afterEach(() => warn.mockRestore())

  const unread = (): Array<Record<string, unknown>> =>
    warn.mock.calls
      .map(([entry]) => entry as Record<string, unknown>)
      .filter((entry) => entry.event === 'AUTH_RATE_LIMIT_MARKER_UNREAD')

  // Scenario: the marker is off, the application limits a route and no core limiter is wired.
  // Expected: one warning that carries the event and the message and no other field.
  it('warns once when the marker is off and no core limiter is wired', async () => {
    await boot({})

    expect(unread()).toHaveLength(1)
    const [entry] = unread()

    expect(Object.keys(entry ?? {}).sort()).toEqual(['event', 'message'])
    expect(entry?.message).toContain('rateLimit.writeExternalMarker')
  })

  // Scenario: core's limiter binds its options in the application. Expected: no warning.
  it('stays silent when a core limiter is wired', async () => {
    await boot({ core: true })

    expect(unread()).toHaveLength(0)
  })

  // Scenario: the library limiter is off, so nothing here is limited. Expected: no warning.
  it('stays silent when the application limits no route', async () => {
    await boot({ enabled: false })

    expect(unread()).toHaveLength(0)
  })

  // Scenario: two applications of one process both qualify. Expected: one warning in all.
  it('writes the warning once per process, not once per application', async () => {
    await boot({})
    await boot({})

    expect(unread()).toHaveLength(1)
  })

  // Scenario: an application with a core limiter boots before one without. Expected: the first does
  // not consume the process-wide warning, so the second still warns.
  it('lets an application that needs the warning write it after a silent one', async () => {
    await boot({ core: true })
    await boot({})

    expect(unread()).toHaveLength(1)
  })

  // Scenario: no controller of the library or of the host declares a limit. Expected: no warning, since
  // nothing is counted twice.
  it('stays silent when the application declares no limit', async () => {
    await boot({ routes: false })

    expect(unread()).toHaveLength(0)
  })

  // Scenario: the key is spelled out here because core is an optional peer. Expected: it is the key core's
  // limiter module binds its options under.
  it('looks for core limiter options under the key core publishes', () => {
    expect(BYMAX_RATE_LIMIT_OPTIONS_TOKEN).toBe(
      Symbol.for('@bymax-one/nest-core:rate-limit-options')
    )
  })
})
