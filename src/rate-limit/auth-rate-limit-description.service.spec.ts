/**
 * @fileoverview `AuthRateLimitDescriptionService` and `BymaxAuthRateLimitModule` on a booted application.
 *
 * @layer Test
 */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { Controller, Get, Module, UseGuards } from '@nestjs/common'
import type { DynamicModule } from '@nestjs/common'
import { Test } from '@nestjs/testing'

import {
  AuthRateLimit,
  AuthRateLimitGuard,
  AuthRateLimitIdentity,
  BYMAX_AUTH_RATE_LIMIT_PLANES,
  BYMAX_AUTH_REDIS_CLIENT,
  BYMAX_RATE_LIMIT_EXTERNAL_LIMITER_METADATA,
  BYMAX_AUTH_USER_REPOSITORY,
  BymaxAuthModule
} from '@bymax-one/nest-auth'

import { AuthRateLimitDescriptionService } from './auth-rate-limit-description.service'
import { BymaxAuthRateLimitModule } from './bymax-auth-rate-limit.module'

@Controller('zz')
@UseGuards(AuthRateLimitGuard)
class Zed {
  @Get()
  @AuthRateLimit({ default: { limit: 7, ttl: 1_500 } })
  one(): string {
    return 'z'
  }
}

const REDIS = {
  provide: BYMAX_AUTH_REDIS_CLIENT,
  useValue: { get: jest.fn(), set: jest.fn(), ping: jest.fn().mockResolvedValue('PONG') }
}
const USERS = { provide: BYMAX_AUTH_USER_REPOSITORY, useValue: {} }

function boot(enabled: boolean, isGlobal?: boolean) {
  const auth = BymaxAuthModule.registerAsync({
    useFactory: () =>
      ({
        jwt: { secret: 'xY9!kL2@mN5#pQ8$rS1%tU4^vW7&zA0B' },
        roles: { hierarchy: { ADMIN: ['MEMBER'], MEMBER: [] } },
        rateLimit: { enabled, clientIpSource: 'peer' }
      }) as never,
    extraProviders: [REDIS, USERS] as never
  })
  @Module({
    imports: [
      auth,
      BymaxAuthRateLimitModule.forRoot({ auth, ...(isGlobal === undefined ? {} : { isGlobal }) })
    ],
    controllers: [Zed]
  })
  class Host {}
  return Test.createTestingModule({ imports: [Host] }).compile()
}

const CORE_LIMITER_DECLARATION = join(
  __dirname,
  '../../node_modules/@bymax-one/nest-core/dist/rate-limit/index.d.ts'
)

// The limiter subpath of the core package first shipped in 1.9.0, above the declared peer floor. The
// comparison is skipped only on an install older than that, read from the package's own manifest; on
// 1.9.0 or later a missing declaration fails, so a broken install cannot hide the test.
const CORE_VERSION: string = (
  JSON.parse(
    readFileSync(join(__dirname, '../../node_modules/@bymax-one/nest-core/package.json'), 'utf8')
  ) as { version: string }
).version
const [CORE_MAJOR = 0, CORE_MINOR = 0] = CORE_VERSION.split('.').map(Number)
const itWhenCoreShipsLimiter =
  CORE_MAJOR > 1 || (CORE_MAJOR === 1 && CORE_MINOR >= 9) ? it : it.skip

describe('AuthRateLimitDescriptionService', () => {
  // Scenario: a global limiter from the core package reads the marker by its own constant. Expected: the
  // declaration the installed package publishes holds the exact string this library writes. It is read
  // from the declaration, not imported: no file in this repository imports another Bymax library.
  itWhenCoreShipsLimiter('writes the marker key the installed core limiter declares', () => {
    const declaration = readFileSync(CORE_LIMITER_DECLARATION, 'utf8')

    expect(declaration).toContain(
      `declare const BYMAX_RATE_LIMIT_EXTERNAL_LIMITER_METADATA = "${BYMAX_RATE_LIMIT_EXTERNAL_LIMITER_METADATA}";`
    )
  })

  // Scenario: the limiter is on. Expected: the settings, the fixed key, no identity port yet, and
  // every declaring handler sorted by name with its window rounded up to whole seconds.
  it('describes the limits of an enabled deployment', async () => {
    const module = await boot(true)
    await module.init()
    const described = module.get(AuthRateLimitDescriptionService).describe()

    expect(described).toMatchObject({
      isEnabled: true,
      clientIpSource: 'peer',
      key: 'address-per-route',
      identity: { isAvailable: false, planes: [] }
    })
    const names = described.routes.map((r) => r.handler)
    expect(names).toEqual([...names].sort())
    expect(described.routes.find((r) => r.handler === 'Zed.one')).toEqual({
      handler: 'Zed.one',
      limit: 7,
      windowSeconds: 2,
      isEnforced: true,
      isSkippedByGlobalLimiter: true
    })
    expect(described.routes.find((r) => r.handler === 'AuthController.login')).toMatchObject({
      limit: 5,
      windowSeconds: 60
    })
  })

  // Scenario: the limiter is off. Expected: every row is reported, none is enforced or skipped.
  it('reports every declared limit as not enforced when the limiter is off', async () => {
    const module = await boot(false)
    await module.init()
    const described = module.get(AuthRateLimitDescriptionService).describe()

    expect(described.isEnabled).toBe(false)
    expect(described.routes.length).toBeGreaterThan(0)
    expect(described.routes.every((r) => !r.isEnforced && !r.isSkippedByGlobalLimiter)).toBe(true)
  })

  // Scenario: two reads. Expected: the same frozen rows, so a screen cannot mutate the table.
  it('returns a frozen table that is the same on every call', async () => {
    const module = await boot(true)
    await module.init()
    const service = module.get(AuthRateLimitDescriptionService)

    expect(service.describe().routes).toBe(service.describe().routes)
    expect(Object.isFrozen(service.describe().routes)).toBe(true)
    expect(Object.isFrozen(service.describe().routes[0])).toBe(true)
  })

  // Scenario: the default and a global registration. Expected: global only when asked.
  it.each([
    [undefined, false],
    [true, true]
  ])('registers the description service (isGlobal %s)', (isGlobal, expected) => {
    const auth: DynamicModule = { module: class Fake {} }
    const registered = BymaxAuthRateLimitModule.forRoot({
      auth,
      ...(isGlobal === undefined ? {} : { isGlobal })
    })

    expect(registered).toEqual({
      module: BymaxAuthRateLimitModule,
      global: expected,
      imports: [auth],
      providers: [
        AuthRateLimitDescriptionService,
        AuthRateLimitIdentity,
        { provide: BYMAX_AUTH_RATE_LIMIT_PLANES, useValue: undefined }
      ],
      exports: [AuthRateLimitDescriptionService, AuthRateLimitIdentity]
    })
  })

  // Scenario: a plane list. Expected: handed to the identity under its token.
  it('hands the plane list to the identity', () => {
    const registered = BymaxAuthRateLimitModule.forRoot({
      auth: { module: class Fake {} },
      planes: ['dashboard']
    })

    expect(registered.providers).toContainEqual({
      provide: BYMAX_AUTH_RATE_LIMIT_PLANES,
      useValue: ['dashboard']
    })
  })
})
