/**
 * @fileoverview The per-application external-limiter port: two applications built from the same controller
 * classes in one process each answer for themselves, and the registry key and the shape are those the
 * published `@bymax-one/nest-core` declarations name. Nothing here imports another Bymax library.
 *
 * @layer Test
 */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { Controller, Get, Module, UseGuards } from '@nestjs/common'
import type { INestApplication } from '@nestjs/common'
import { Test } from '@nestjs/testing'

import { BYMAX_AUTH_REDIS_CLIENT, BYMAX_AUTH_USER_REPOSITORY } from '../bymax-auth.constants'
import { BymaxAuthModule } from '../bymax-auth.module'
import { AuthRateLimit } from '../decorators/auth-rate-limit.decorator'
import { AuthRateLimitGuard } from '../guards/auth-rate-limit.guard'
import {
  AuthRateLimitExternalLimiter,
  BYMAX_RATE_LIMIT_EXTERNAL_LIMITER_TOKEN
} from './auth-rate-limit-external-limiter'
import { BYMAX_RATE_LIMIT_EXTERNAL_LIMITER_METADATA } from './auth-rate-limit-marker'
import { AuthRateLimitMarkerService } from './auth-rate-limit-marker.service'

const WINDOW = { default: { limit: 4, ttl: 90_000 } }
const REDIS = {
  provide: BYMAX_AUTH_REDIS_CLIENT,
  useValue: { get: jest.fn(), set: jest.fn(), ping: jest.fn().mockResolvedValue('PONG') }
}
const USERS = { provide: BYMAX_AUTH_USER_REPOSITORY, useValue: {} }

/** A controller class of its own, so a test never reads what another test wrote on a handler. */
function fresh(): new () => object {
  @Controller('shared')
  @UseGuards(AuthRateLimitGuard)
  class Shared {
    @Get('limited')
    @AuthRateLimit(WINDOW)
    limited(): string {
      return 'limited'
    }

    @Get('plain')
    plain(): string {
      return 'plain'
    }
  }
  return Shared
}

const apps: INestApplication[] = []

/** An application over `controller`, with this library's limiter on or off. */
async function boot(
  enabled: boolean,
  controller: new () => object,
  writeExternalMarker?: boolean
): Promise<INestApplication> {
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
    controllers: [controller]
  })
  class Host {}
  const testing = await Test.createTestingModule({ imports: [Host] })
    .overrideGuard(AuthRateLimitGuard)
    .useValue({ canActivate: () => true })
    .compile()
  const app = testing.createNestApplication({ logger: false })
  await app.init()
  apps.push(app)
  return app
}

/** What core asks of the port of one application: does something else limit this handler? */
function asked(app: INestApplication, controller: new () => object, handler: string): boolean {
  const port = app.get<AuthRateLimitExternalLimiter>(BYMAX_RATE_LIMIT_EXTERNAL_LIMITER_TOKEN, {
    strict: false
  })
  const target = (controller.prototype as Record<string, (...args: never[]) => unknown>)[handler]
  return port.limitsElsewhere(controller, target as Function)
}

const marked = (target: object): unknown =>
  Reflect.getMetadata(BYMAX_RATE_LIMIT_EXTERNAL_LIMITER_METADATA, target)

/** The published declarations and bundle of the contract package. */
function published(file: string): string {
  return readFileSync(
    join(__dirname, '../../../node_modules/@bymax-one/nest-core/dist', file),
    'utf8'
  )
}

afterEach(async () => {
  await Promise.all(apps.splice(0).map((app) => app.close()))
})

describe('the external-limiter port of two applications in one process', () => {
  // Scenario: one application enforces the limit and the other turned its limiter off, booted in each
  // order over the same controller class. Expected: each port answers for its own application, so the
  // route is skipped by core only where this library counts it; a route that declares no limit is
  // skipped in neither.
  it.each([
    { order: 'enforcing application first', enabledFirst: true },
    { order: 'disabled application first', enabledFirst: false }
  ])('answers for each application on its own: $order', async ({ enabledFirst }) => {
    const controller = fresh()
    const first = await boot(enabledFirst, controller)
    const second = await boot(!enabledFirst, controller)
    const [enforcing, disabled] = enabledFirst ? [first, second] : [second, first]

    expect(asked(enforcing, controller, 'limited')).toBe(true)
    expect(asked(disabled, controller, 'limited')).toBe(false)
    expect(asked(enforcing, controller, 'plain')).toBe(false)
    expect(asked(disabled, controller, 'plain')).toBe(false)
  })

  // Scenario: the table of each application. Expected: each row reports its own application's answer.
  it('reports a row for each application from its own answer', async () => {
    const controller = fresh()
    const enforcing = await boot(true, controller)
    const disabled = await boot(false, controller)
    const rowOf = (app: INestApplication) =>
      app
        .get(AuthRateLimitMarkerService)
        .routes()
        .find((row) => row.handler === 'Shared.limited')

    expect(rowOf(enforcing)).toMatchObject({ isEnforced: true, isSkippedByGlobalLimiter: true })
    expect(rowOf(disabled)).toMatchObject({ isEnforced: false, isSkippedByGlobalLimiter: false })
  })
})

describe('the metadata beside the port', () => {
  // Scenario: no option is set, then the option is `false`. Expected: the handler carries no metadata,
  // so nothing one application does can decide the other's route.
  it.each([
    { option: 'unset', value: undefined },
    { option: 'false', value: false }
  ])('is not written when the option is $option', async ({ value }) => {
    const controller = fresh()
    await boot(true, controller, value)

    expect(marked(controller.prototype.limited)).toBeUndefined()
  })

  // Scenario: the option is `true`. Expected: the handler is marked, for a limiter that reads it.
  it('is written when the option is true', async () => {
    const controller = fresh()
    await boot(true, controller, true)

    expect(marked(controller.prototype.limited)).toBe(true)
  })
})

describe('the port against the published contract', () => {
  // Scenario: core reads the provider under a registry key and calls one method. Expected: the key and the
  // method are those the published declarations and bundle name, and the provider is bound under that key.
  it('binds the provider under the key and with the shape core publishes', async () => {
    const bundle = published('rate-limit/index.mjs')
    const types = published('rate-limit/index.d.ts')

    expect(Symbol.keyFor(BYMAX_RATE_LIMIT_EXTERNAL_LIMITER_TOKEN)).toBe(
      '@bymax-one/nest-core:rate-limit-external-limiter'
    )
    expect(bundle).toContain(`"${Symbol.keyFor(BYMAX_RATE_LIMIT_EXTERNAL_LIMITER_TOKEN)}"`)
    expect(types).toContain(
      'readonly limitsElsewhere: (controller: Function, handler: Function) => boolean;'
    )
    expect(types).toContain(`"${BYMAX_RATE_LIMIT_EXTERNAL_LIMITER_METADATA}"`)
    const app = await boot(true, fresh())

    expect(app.get(BYMAX_RATE_LIMIT_EXTERNAL_LIMITER_TOKEN, { strict: false })).toBeInstanceOf(
      AuthRateLimitExternalLimiter
    )
  })
})

describe('AuthRateLimitExternalLimiter', () => {
  const on = new AuthRateLimitExternalLimiter({ rateLimit: { enabled: true } } as never)
  const off = new AuthRateLimitExternalLimiter({ rateLimit: { enabled: false } } as never)

  @Controller('unbound')
  class Unbound {
    @Get('a')
    @AuthRateLimit(WINDOW)
    declared(): string {
      return 'a'
    }
  }
  const Bound = fresh()

  // Scenario: each condition of the triple removed in turn. Expected: `true` only for the whole triple.
  it.each([
    {
      name: 'limiter on, declared and guarded',
      limiter: on,
      controller: Bound,
      handler: 'limited',
      answer: true
    },
    { name: 'limiter off', limiter: off, controller: Bound, handler: 'limited', answer: false },
    { name: 'no declaration', limiter: on, controller: Bound, handler: 'plain', answer: false },
    { name: 'no guard bound', limiter: on, controller: Unbound, handler: 'declared', answer: false }
  ])('answers $answer for: $name', ({ limiter, controller, handler, answer }) => {
    const target = (controller.prototype as Record<string, (...args: never[]) => unknown>)[handler]

    expect(limiter.limitsElsewhere(controller, target as Function)).toBe(answer)
  })
})
