/**
 * @fileoverview The external-limiter marker, the boot check for an unbound limit, and the description
 * of the limits, observed on a composed application.
 *
 * @layer Test
 */

import { Controller, Get, Logger, Module, Scope, UseGuards } from '@nestjs/common'
import { Test } from '@nestjs/testing'

import { BYMAX_AUTH_REDIS_CLIENT, BYMAX_AUTH_USER_REPOSITORY } from '../bymax-auth.constants'
import { BymaxAuthModule } from '../bymax-auth.module'
import { AuthRateLimit } from '../decorators/auth-rate-limit.decorator'
import { AuthRateLimitGuard } from '../guards/auth-rate-limit.guard'
import { AuthController } from '../controllers/auth.controller'
import {
  AUTH_RATE_LIMIT_METADATA,
  BYMAX_RATE_LIMIT_EXTERNAL_LIMITER_METADATA,
  isLimitedByAuthRateLimit
} from './auth-rate-limit-marker'
import { AuthRateLimitMarkerService } from './auth-rate-limit-marker.service'

const WINDOW = { default: { limit: 4, ttl: 90_000 } }

@Controller('bound')
@UseGuards(AuthRateLimitGuard)
class BoundByClass {
  @Get('a')
  @AuthRateLimit(WINDOW)
  limited(): string {
    return 'a'
  }

  @Get('b')
  plain(): string {
    return 'b'
  }
}

@Controller('bound-handler')
class BoundByHandler {
  @Get('a')
  @UseGuards(AuthRateLimitGuard)
  @AuthRateLimit(WINDOW)
  limited(): string {
    return 'a'
  }
}

// A class of its own: the marker is metadata on the handler, so a handler an earlier application marked
// would keep it.
@Controller('off')
class OffBound {
  @Get('a')
  @UseGuards(AuthRateLimitGuard)
  @AuthRateLimit(WINDOW)
  limited(): string {
    return 'a'
  }
}

// Request-scoped: it has no instance at startup, and its limit must still be marked and described.
@Controller({ path: 'scoped', scope: Scope.REQUEST })
@UseGuards(AuthRateLimitGuard)
class Scoped {
  @Get('a')
  @AuthRateLimit(WINDOW)
  limited(): string {
    return 'a'
  }
}

@Controller('unbound')
class Unbound {
  @Get('a')
  @AuthRateLimit(WINDOW)
  declared(): string {
    return 'a'
  }

  @Get('b')
  @AuthRateLimit(WINDOW)
  alsoDeclared(): string {
    return 'b'
  }
}

function twin(path: string): new () => object {
  @Controller(path)
  @UseGuards(AuthRateLimitGuard)
  class Twin {
    @Get('a')
    @AuthRateLimit(WINDOW)
    limited(): string {
      return path
    }
  }
  return Twin
}

const REDIS = {
  provide: BYMAX_AUTH_REDIS_CLIENT,
  useValue: { get: jest.fn(), set: jest.fn(), ping: jest.fn().mockResolvedValue('PONG') }
}
const USERS = { provide: BYMAX_AUTH_USER_REPOSITORY, useValue: {} }

function compile(
  enabled: boolean,
  controllers: Array<new () => object>,
  writeExternalMarker = true
) {
  @Module({
    imports: [
      BymaxAuthModule.registerAsync({
        useFactory: () =>
          ({
            jwt: { secret: 'xY9!kL2@mN5#pQ8$rS1%tU4^vW7&zA0B' },
            roles: { hierarchy: { ADMIN: ['MEMBER'], MEMBER: [] } },
            rateLimit: { enabled, clientIpSource: 'peer', writeExternalMarker }
          }) as never,
        extraProviders: [REDIS, USERS] as never
      })
    ],
    controllers
  })
  class Host {}
  return Test.createTestingModule({ imports: [Host] }).compile()
}

const marked = (target: object): unknown =>
  Reflect.getMetadata(BYMAX_RATE_LIMIT_EXTERNAL_LIMITER_METADATA, target)

describe('external-limiter marker', () => {
  // Scenario: the key `@AuthRateLimit` writes. Expected: it is the string the decorator and the guard share.
  it('names the key the decorator writes', () => {
    expect(AUTH_RATE_LIMIT_METADATA).toBe('bymax:auth:rate-limit')
    expect(BYMAX_RATE_LIMIT_EXTERNAL_LIMITER_METADATA).toBe('bymax-one:rate-limit:external')
  })

  // Scenario: the limiter is on and the guard is bound on the class or on the handler.
  // Expected: the declaring handler is marked with `true`, and a sibling without a limit is not.
  it('marks a limited handler when the limiter is on and the guard is bound', async () => {
    const module = await compile(true, [BoundByClass, BoundByHandler])
    await module.init()

    expect(marked(BoundByClass.prototype.limited)).toBe(true)
    expect(marked(BoundByClass.prototype.plain)).toBeUndefined()
    expect(marked(BoundByHandler.prototype.limited)).toBe(true)
    expect(marked(AuthController.prototype.login)).toBe(true)
  })

  // Scenario: a request-scoped controller declares a limit. Expected: it is marked all the same.
  it('marks a request-scoped controller', async () => {
    const module = await compile(true, [Scoped])
    await module.init()

    expect(marked(Scoped.prototype.limited)).toBe(true)
  })

  // Scenario: `rateLimit.enabled` is false. Expected: nothing is marked, so a global limiter
  // keeps counting those routes, and the table reports them as not enforced.
  it('marks nothing when the limiter is off', async () => {
    const module = await compile(false, [OffBound])
    await module.init()

    expect(marked(OffBound.prototype.limited)).not.toBe(true)
    const row = module
      .get(AuthRateLimitMarkerService, { strict: false })
      .routes()
      .find((r) => r.handler === 'OffBound.limited')
    expect(row).toMatchObject({ isEnforced: false, isSkippedByGlobalLimiter: false })
  })

  // Scenario: two controllers share a class name and a handler name. Expected: one row each.
  it('keeps one row for each of two same-named controllers', async () => {
    const module = await compile(true, [twin('one'), twin('two')])
    await module.init()

    const rows = module.get(AuthRateLimitMarkerService).routes()

    expect(rows.filter((row) => row.handler === 'Twin.limited')).toHaveLength(2)
  })

  // Scenario: an application controller declares a limit and binds no guard. Expected: boot
  // fails naming the controller and the handler.
  it('refuses to boot when a declared limit has no guard', async () => {
    const module = await compile(true, [Unbound])

    await expect(module.init()).rejects.toThrow(
      '@AuthRateLimit is declared without AuthRateLimitGuard bound on the handler or its controller, ' +
        'so the limit would never be enforced: Unbound.declared, Unbound.alsoDeclared.'
    )
  })

  // Scenario: the declaration is inert and the limiter is off. Expected: it still refuses, because the
  // mistake is in the code and would surface the day the limiter is turned on.
  it('refuses an unbound declaration even with the limiter off', async () => {
    const module = await compile(false, [Unbound])

    await expect(module.init()).rejects.toThrow(/Unbound\.declared/)
  })

  // Scenario: the predicate on handlers of the fixtures. Expected: true only for the full triple.
  it('answers per handler from the options and the bindings', () => {
    const on = { rateLimit: { enabled: true, clientIpSource: 'peer' as const } }
    const off = { rateLimit: { enabled: false, clientIpSource: 'peer' as const } }

    expect(isLimitedByAuthRateLimit(BoundByClass.prototype.limited, BoundByClass, on)).toBe(true)
    expect(isLimitedByAuthRateLimit(BoundByClass.prototype.limited, BoundByClass, off)).toBe(false)
    expect(isLimitedByAuthRateLimit(BoundByClass.prototype.plain, BoundByClass, on)).toBe(false)
    expect(isLimitedByAuthRateLimit(Unbound.prototype.declared, Unbound, on)).toBe(false)
  })
})

/** A controller class of its own, so the decision a test records is not one another test recorded. */
function fresh(): new () => object {
  @Controller('shared')
  @UseGuards(AuthRateLimitGuard)
  class Shared {
    @Get('a')
    @AuthRateLimit(WINDOW)
    limited(): string {
      return 'a'
    }
  }
  return Shared
}

const rowOf = (module: Awaited<ReturnType<typeof compile>>) =>
  module
    .get(AuthRateLimitMarkerService, { strict: false })
    .routes()
    .find((row) => row.handler === 'Shared.limited')

/** Boots two applications, in the order given, from one controller class. */
async function bootBoth(
  first: boolean,
  second: boolean,
  controller: new () => object
): Promise<[Awaited<ReturnType<typeof compile>>, Awaited<ReturnType<typeof compile>>]> {
  const one = await compile(first, [controller])
  await one.init()
  const two = await compile(second, [controller])
  await two.init()
  return [one, two]
}

describe('external-limiter marker shared by the applications of one process', () => {
  let warn: jest.SpyInstance
  beforeEach(() => {
    warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined)
  })
  // The library's own controllers are shared by every application of the file, so count this handler's only.
  const mixedWarnings = (): number =>
    warn.mock.calls.filter(
      ([entry]) => (entry as { handler?: string }).handler === 'Shared.limited'
    ).length

  // Scenario: one application enforces the limit and none disables it. Expected: the marker is true.
  it('reads true while every application enforces the limit', async () => {
    const controller = fresh()
    await bootBoth(true, true, controller)

    expect(marked(controller.prototype.limited)).toBe(true)
    expect(mixedWarnings()).toBe(0)
  })

  // Scenario: the only application has the limiter off. Expected: the marker is the value false.
  it('writes false when the only application has the limiter off', async () => {
    const controller = fresh()
    const module = await compile(false, [controller])
    await module.init()

    expect(marked(controller.prototype.limited)).toBe(false)
    expect(mixedWarnings()).toBe(0)
  })

  // Scenario: an enforcing application boots, then one with the limiter off. Expected: false, and the
  // enforcing application's table row, built before the second boot, reports the final value too.
  it('ends false when the enforcing application boots first', async () => {
    const controller = fresh()
    const [one, two] = await bootBoth(true, false, controller)

    expect(marked(controller.prototype.limited)).toBe(false)
    expect(rowOf(one)).toMatchObject({ isEnforced: true, isSkippedByGlobalLimiter: false })
    expect(rowOf(two)).toMatchObject({ isEnforced: false, isSkippedByGlobalLimiter: false })
  })

  // Scenario: the application with the limiter off boots first. Expected: false, and the enforcing
  // application that follows does not turn it back to true.
  it('ends false when the application with the limiter off boots first', async () => {
    const controller = fresh()
    const [one, two] = await bootBoth(false, true, controller)

    expect(marked(controller.prototype.limited)).toBe(false)
    expect(rowOf(one)).toMatchObject({ isEnforced: false, isSkippedByGlobalLimiter: false })
    expect(rowOf(two)).toMatchObject({ isEnforced: true, isSkippedByGlobalLimiter: false })
  })

  // Scenario: opposite settings meet on one handler, then a third application repeats one of them.
  // Expected: one warning, raised when the settings meet, naming the handler, and not a second.
  it('warns once when opposite settings meet on a handler', async () => {
    const controller = fresh()
    await bootBoth(true, false, controller)
    expect(mixedWarnings()).toBe(1)

    const third = await compile(true, [controller])
    await third.init()

    expect(mixedWarnings()).toBe(1)
    expect(warn).toHaveBeenCalledWith(
      expect.objectContaining({ event: 'AUTH_RATE_LIMIT_MARKER_MIXED', handler: 'Shared.limited' })
    )
  })
})
