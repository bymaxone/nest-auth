/**
 * @fileoverview Every route the library mounts is listed with the way it meets the tenant gate,
 * and every route that decides its tenant from the request is proven to refuse before it acts.
 *
 * Rule 1 is the list: a mounted route missing from it, a listed route that is not mounted, or an
 * exemption without a reason fails the build, so a new route cannot arrive without someone saying
 * what the gate does there. Rule 2 drives the `A` rows, whose tenant the request names, through
 * the real module with the registry holding a suspended tenant, a tenant pending deletion, an
 * unknown tenant and a registry that cannot answer, and asserts that nothing past the gate ran.
 * The `B` rows, whose tenant is read from a record or a token, are driven by
 * `test/e2e/tenant-gate-record-bound.e2e-spec.ts`; this file requires them to be exactly the
 * routes that spec lists, so a `B` row cannot exist without a scenario behind it.
 *
 * @layer Test
 */

import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

/// <reference path="../../../test/e2e/ioredis-mock.d.ts" />

import { Controller, Get, Post, RequestMethod } from '@nestjs/common'
import type { INestApplication } from '@nestjs/common'
import { METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants'
import { Test } from '@nestjs/testing'
import RedisMock from 'ioredis-mock'
import request from 'supertest'
import type { Response as SuperResponse } from 'supertest'

import { createInMemoryTenantRegistry } from '../../testing/in-memory-tenant-registry'
import { completeEmailProvider } from '../__tests__/complete-email-provider'
import {
  BYMAX_AUTH_EMAIL_PROVIDER,
  BYMAX_AUTH_OPTIONS,
  BYMAX_AUTH_REDIS_CLIENT,
  BYMAX_AUTH_TENANT_REGISTRY,
  BYMAX_AUTH_USER_REPOSITORY
} from '../bymax-auth.constants'
import { BymaxAuthModule } from '../bymax-auth.module'
import type { ResolvedOptions } from '../config/resolved-options'
import { AuthExceptionFilter } from '../filters/auth-exception.filter'
import type { AuthTenant, NewAuthTenant } from '../interfaces/tenant-registry.interface'
import type { ITenantRegistry } from '../interfaces/tenant-registry.interface'
import { sha256 } from '../crypto/secure-token'
import { RECORD_BOUND_ROUTES } from '../__tests__/record-bound-routes'
import { exempt, TENANT_GATE_INVENTORY } from '../__tests__/tenant-gate-inventory'
import type { Row } from '../__tests__/tenant-gate-inventory'
import { registryTenantResolver } from '../utils/registry-tenant-resolver'
import { OPERATION_ERRORS } from '../openapi/operation-errors'
import { AuthRedisService } from '../redis/auth-redis.service'
import { TenantGateService } from '../services/tenant-gate.service'

type Constructor = new (...args: never[]) => object

/**
 * The routes whose tenant is read from a record or a token and that do not refuse an unusable
 * tenant. A route cannot join this list without this file changing.
 */
const UNWIRED: readonly string[] = []

const METHODS: Readonly<Record<number, string>> = {
  [RequestMethod.GET]: 'GET',
  [RequestMethod.POST]: 'POST',
  [RequestMethod.PUT]: 'PUT',
  [RequestMethod.DELETE]: 'DELETE',
  [RequestMethod.PATCH]: 'PATCH'
}

/** A Nest path value as one string; `@Get()` stores `'/'`, a list stores its first entry. */
function segment(value: unknown): string {
  const text = Array.isArray(value)
    ? String(value[0] ?? '')
    : typeof value === 'string'
      ? value
      : ''
  return text.replace(/^\/+|\/+$/g, '')
}

/**
 * The routes a controller mounts.
 *
 * @param controller - A controller class.
 * @returns `<METHOD> /<prefix>/<path>` for each handler.
 */
function routesOf(controller: Constructor): string[] {
  const prefix = segment(Reflect.getMetadata(PATH_METADATA, controller))
  const prototype = controller.prototype as Record<string, unknown>
  const routes: string[] = []
  for (const name of Object.getOwnPropertyNames(prototype)) {
    const handler = prototype[name]
    if (name === 'constructor' || typeof handler !== 'function') continue
    const method: unknown = Reflect.getMetadata(METHOD_METADATA, handler)
    if (typeof method !== 'number') continue
    const path = [prefix, segment(Reflect.getMetadata(PATH_METADATA, handler))]
      .filter((part) => part !== '')
      .join('/')
    routes.push(`${METHODS[method] ?? String(method)} /${path}`)
  }
  return routes
}

/**
 * The handler each route of a controller runs.
 *
 * @param controller - A controller class.
 * @returns `<METHOD> /<path>` mapped to `<Controller>.<method>`, the key of the error table.
 */
function handlersOf(controller: Constructor): Record<string, string> {
  const prototype = controller.prototype as Record<string, unknown>
  const found: Record<string, string> = {}
  const routes = routesOf(controller)
  const names = Object.getOwnPropertyNames(prototype).filter(
    (name) =>
      name !== 'constructor' &&
      typeof prototype[name] === 'function' &&
      typeof Reflect.getMetadata(METHOD_METADATA, prototype[name]) === 'number'
  )
  names.forEach((name, index) => {
    const route = routes[index]
    if (route !== undefined) found[route] = `${controller.name}.${name}`
  })
  return found
}

/**
 * The source files under a directory, at any depth, that declare a controller.
 *
 * @param root - The directory to read.
 * @returns The absolute paths of the non-spec TypeScript files that contain `@Controller(`.
 */
function controllerFilesUnder(root: string): string[] {
  return readdirSync(root, { recursive: true, encoding: 'utf8' })
    .filter((name) => name.endsWith('.ts') && !name.endsWith('.spec.ts') && !name.endsWith('.d.ts'))
    .map((name) => join(root, name))
    .filter((file) => readFileSync(file, 'utf8').includes('@Controller('))
}

/** Every controller class the library ships. */
async function shippedControllers(): Promise<Constructor[]> {
  const files = controllerFilesUnder(join(__dirname, '..'))
  const found: Constructor[] = []
  for (const file of files) {
    const loaded = (await import(file)) as Record<string, unknown>
    for (const exported of Object.values(loaded)) {
      if (typeof exported === 'function' && Reflect.hasMetadata(PATH_METADATA, exported))
        found.push(exported as Constructor)
    }
  }
  return found
}

/**
 * The faults of an inventory against the routes mounted.
 *
 * @param inventory - The table.
 * @param mounted - The routes found on the controllers.
 * @returns One line for each route missing from the table, each listed route that is not mounted,
 *   and each exemption without a reason.
 */
function faultsOf(inventory: Readonly<Record<string, Row>>, mounted: readonly string[]): string[] {
  return [
    ...mounted.filter((route) => inventory[route] === undefined).map((r) => `not listed: ${r}`),
    ...Object.keys(inventory)
      .filter((route) => !mounted.includes(route))
      .map((route) => `listed but not mounted: ${route}`),
    ...Object.entries(inventory)
      .filter(([, row]) => row.bucket === 'D' && row.reason.trim() === '')
      .map(([route]) => `exempt without a reason: ${route}`)
  ].sort()
}

describe('tenant gate inventory', () => {
  describe('the rule itself', () => {
    @Controller('fixture')
    class Fixture {
      @Get('one')
      one(): void {}

      @Post()
      two(): void {}
    }

    // A controller outside `controllers/` and `oauth/` must still be found.
    it('finds a controller declared at any depth', () => {
      const root = mkdtempSync(join(tmpdir(), 'gate-inventory-'))
      try {
        mkdirSync(join(root, 'a', 'b'), { recursive: true })
        writeFileSync(join(root, 'a', 'b', 'x.ts'), "@Controller('x') export class X {}")
        writeFileSync(join(root, 'a', 'b', 'x.spec.ts'), "@Controller('x') export class Y {}")
        writeFileSync(join(root, 'a', 'plain.ts'), 'export const z = 1')

        expect(controllerFilesUnder(root)).toEqual([join(root, 'a', 'b', 'x.ts')])
      } finally {
        rmSync(root, { recursive: true, force: true })
      }
    })

    // The check has to be able to fail, or the sweep over the shipped controllers proves nothing.
    it('reads the mounted routes of a controller', () => {
      expect(routesOf(Fixture).sort()).toEqual(['GET /fixture/one', 'POST /fixture'])
    })

    it('names a mounted route that is not listed', () => {
      expect(faultsOf({ 'GET /fixture/one': exempt('a reason') }, routesOf(Fixture))).toEqual([
        'not listed: POST /fixture'
      ])
    })

    it('names a listed route that is not mounted', () => {
      const listed = {
        'GET /fixture/one': exempt('a reason'),
        'POST /fixture': exempt('a reason'),
        'GET /gone': exempt('a reason')
      }
      expect(faultsOf(listed, routesOf(Fixture))).toEqual(['listed but not mounted: GET /gone'])
    })

    it('names an exemption without a reason', () => {
      const listed = { 'GET /fixture/one': exempt('  '), 'POST /fixture': exempt('a reason') }
      expect(faultsOf(listed, routesOf(Fixture))).toEqual([
        'exempt without a reason: GET /fixture/one'
      ])
    })
  })

  it('lists exactly the routes the shipped controllers mount', async () => {
    const mounted = (await shippedControllers()).flatMap(routesOf)

    expect(mounted.length).toBeGreaterThan(0)
    expect(faultsOf(TENANT_GATE_INVENTORY, mounted)).toEqual([])
  })

  it('files as record-bound exactly the routes the end-to-end scenarios drive', () => {
    const filed = Object.entries(TENANT_GATE_INVENTORY)
      .filter(([, row]) => row.bucket === 'B')
      .map(([route]) => route)

    expect(filed.sort()).toEqual([...RECORD_BOUND_ROUTES].sort())
  })

  it('pins the routes that do not refuse an unusable tenant', () => {
    const unwired = Object.entries(TENANT_GATE_INVENTORY)
      .filter(([, row]) => row.bucket !== 'D' && !row.wired)
      .map(([route]) => route)

    expect(unwired.sort()).toEqual([...UNWIRED].sort())
  })
})

// ---------------------------------------------------------------------------------------------
// Rule 2: the routes whose tenant the request names refuse before they act
// ---------------------------------------------------------------------------------------------

const ACTIVE = 'tenant-active'
const SUSPENDED = 'tenant-suspended'
const PENDING = 'tenant-pending'
const UNKNOWN = 'tenant-unknown'

const tenantRow = (id: string, status: AuthTenant['status']): NewAuthTenant => ({
  id,
  hostLabel: id,
  domains: [],
  displayName: id,
  status,
  createdAt: new Date('2026-01-02T00:00:00Z'),
  suspendedAt: status === 'suspended' ? new Date('2026-02-01T00:00:00Z') : null,
  deletionScheduledFor: status === 'pending_deletion' ? new Date('2027-01-01T00:00:00Z') : null,
  metadata: {}
})

/** A registry holding an active, a suspended and a pending-deletion tenant. */
async function seededRegistry(): Promise<ITenantRegistry> {
  const { registry } = createInMemoryTenantRegistry()
  await registry.create?.(tenantRow(ACTIVE, 'active'))
  await registry.create?.(tenantRow(SUSPENDED, 'suspended'))
  await registry.create?.(tenantRow(PENDING, 'pending_deletion'))
  return registry
}

/** A registry whose every read fails, as an unreachable store does. */
function failingRegistry(): ITenantRegistry {
  const { registry } = createInMemoryTenantRegistry()
  const down = async (): Promise<never> => {
    throw new Error('registry down')
  }
  return { ...registry, findById: down, findByHostLabel: down, findByDomain: down }
}

const GOOGLE_AUDIENCE = 'ios-client.apps.googleusercontent.com'

/** The module booted over a registry, with the doubles whose calls prove what ran. */
interface Booted {
  readonly app: INestApplication
  readonly redis: InstanceType<typeof RedisMock>
  /** Every method of the user repository and of the mailer; none may be called past a refusal. */
  readonly calls: jest.Mock[]
}

/** A user repository that finds nothing, every method watched. */
function watchedUsers(): { repo: Record<string, jest.Mock>; calls: jest.Mock[] } {
  const names = [
    'findByEmail',
    'findById',
    'create',
    'updatePassword',
    'updateMfa',
    'updateLastLogin',
    'updateStatus',
    'updateEmailVerified',
    'findByOAuthId',
    'linkOAuth',
    'createWithOAuth',
    'updateEmail',
    'updateName',
    'delete'
  ]
  const repo = Object.fromEntries(names.map((name) => [name, jest.fn().mockResolvedValue(null)]))
  return { repo, calls: Object.values(repo) }
}

/** Stands in for the host's cookie parsing. */
function cookieParsing(
  req: { headers: { cookie?: string }; cookies?: Record<string, string> },
  _res: unknown,
  next: () => void
): void {
  req.cookies = Object.fromEntries(
    (req.headers.cookie ?? '')
      .split(';')
      .map((pair) => pair.trim().split('='))
      .filter((pair): pair is [string, string] => pair[0] !== '' && pair[1] !== undefined)
  )
  next()
}

/** Boots the module over a registry, then sets the resolved mode to `enforce`. */
async function bootEnforcing(registry: ITenantRegistry, cacheTtlSeconds = 0): Promise<Booted> {
  return await bootOver(registry, { cacheTtlSeconds, enforce: true })
}

/** How the module is booted: the gate's cache, whether it enforces, and the tenant resolver. */
interface BootOptions {
  readonly cacheTtlSeconds: number
  readonly enforce: boolean
  readonly resolver?: ReturnType<typeof registryTenantResolver>
}

/** Boots the module over a registry; `enforce` sets the resolved mode after the option check. */
async function bootOver(registry: ITenantRegistry, boot: BootOptions): Promise<Booted> {
  const { cacheTtlSeconds } = boot
  const redis = new RedisMock()
  await redis.flushall()
  const { repo, calls } = watchedUsers()
  const mailer = completeEmailProvider()
  const auth = BymaxAuthModule.registerAsync({
    useFactory: () => ({
      jwt: { secret: 'xY9!kL2@mN5#pQ8$rS1%tU4^vW7&zA0B' },
      roles: { hierarchy: { ADMIN: ['MEMBER'], MEMBER: [] } },
      rateLimit: { enabled: false },
      environment: 'test' as const,
      secureCookies: false,
      tenants: { mode: 'observe' as const, cacheTtlSeconds },
      ...(boot.resolver === undefined ? {} : { tenantIdResolver: boot.resolver }),
      oauth: {
        google: {
          clientId: 'web-client',
          clientSecret: 'web-secret',
          callbackUrl: 'https://app.example.com/oauth/google/callback',
          idTokenAudiences: [GOOGLE_AUDIENCE]
        },
        centralCallback: { enabled: true, isAllowedHost: () => true, handoffPath: '/oauth/handoff' }
      }
    }),
    controllers: { auth: true, passwordReset: true, oauth: true, accountDeletion: true },
    extraProviders: [
      { provide: BYMAX_AUTH_REDIS_CLIENT, useValue: redis },
      { provide: BYMAX_AUTH_USER_REPOSITORY, useValue: repo },
      { provide: BYMAX_AUTH_EMAIL_PROVIDER, useValue: mailer },
      { provide: BYMAX_AUTH_TENANT_REGISTRY, useValue: registry }
    ]
  })
  const module = await Test.createTestingModule({ imports: [auth] }).compile()
  const app = module.createNestApplication({ logger: false })
  app.useGlobalFilters(new AuthExceptionFilter())
  app.use(cookieParsing)
  await app.init()
  // The option validator refuses `enforce`, so it is set on the resolved options, which the gate
  // reads on every call.
  const options = app.get<ResolvedOptions>(BYMAX_AUTH_OPTIONS)
  if (boot.enforce)
    Object.defineProperty(options, 'tenants', {
      value: { ...options.tenants, mode: 'enforce' },
      configurable: true
    })
  const mails = Object.values(mailer).filter((member): member is jest.Mock =>
    jest.isMockFunction(member)
  )
  return { app, redis, calls: [...calls, ...mails] }
}

/** A request for each route whose tenant the request names, naming `tenantId`. */
const REQUESTS: Readonly<
  Record<string, (app: INestApplication, tenantId: string) => PromiseLike<SuperResponse>>
> = {
  'POST /register': (app, tenantId) =>
    request(app.getHttpServer())
      .post('/register')
      .send({ email: 'a@example.com', password: 'Passw0rd!long', name: 'Ada', tenantId }),
  'POST /login': (app, tenantId) =>
    request(app.getHttpServer())
      .post('/login')
      .send({ email: 'a@example.com', password: 'Passw0rd!long', tenantId }),
  'POST /verify-email': (app, tenantId) =>
    request(app.getHttpServer())
      .post('/verify-email')
      .send({ email: 'a@example.com', otp: '123456', tenantId }),
  'POST /resend-verification': (app, tenantId) =>
    request(app.getHttpServer())
      .post('/resend-verification')
      .send({ email: 'a@example.com', tenantId }),
  'POST /password/forgot-password': (app, tenantId) =>
    request(app.getHttpServer())
      .post('/password/forgot-password')
      .send({ email: 'a@example.com', tenantId }),
  'POST /password/reset-password': (app, tenantId) =>
    request(app.getHttpServer())
      .post('/password/reset-password')
      .send({ email: 'a@example.com', newPassword: 'Passw0rd!long', otp: '123456', tenantId }),
  'POST /password/verify-otp': (app, tenantId) =>
    request(app.getHttpServer())
      .post('/password/verify-otp')
      .send({ email: 'a@example.com', otp: '123456', tenantId }),
  'POST /password/resend-otp': (app, tenantId) =>
    request(app.getHttpServer())
      .post('/password/resend-otp')
      .send({ email: 'a@example.com', tenantId }),
  'GET /oauth/:provider': (app, tenantId) =>
    request(app.getHttpServer()).get('/oauth/google').query({ tenantId }),
  'POST /oauth/:provider/nonce': (app, tenantId) =>
    request(app.getHttpServer()).post('/oauth/google/nonce').send({ tenantId }),
  'POST /oauth/:provider/token': (app, tenantId) =>
    request(app.getHttpServer())
      .post('/oauth/google/token')
      .send({ idToken: 'not-a-token', nonce: 'a'.repeat(32), tenantId }),
  'GET /oauth/:provider/callback': (app, tenantId) => callbackFor(app, tenantId),
  'GET /oauth/handoff': (app, tenantId) => handoffFor(app, tenantId),
  'POST /account/delete/cancel': (app, tenantId) =>
    request(app.getHttpServer())
      .post('/account/delete/cancel')
      .send({ email: 'a@example.com', password: 'Passw0rd!long', tenantId })
}

const BROWSER_STATE = 's'.repeat(64)
const BROWSER_HOST = 'app.example.com'

/** Seeds the record a started flow left for the callback, then asks the callback to finish it. */
async function callbackFor(app: INestApplication, tenantId: string): Promise<SuperResponse> {
  const state = BROWSER_STATE
  await app.get(AuthRedisService).set(
    `os:${sha256(state)}`,
    JSON.stringify({
      provider: 'google',
      tenantId,
      codeVerifier: 'v'.repeat(43),
      originHost: `http://${BROWSER_HOST}`
    }),
    600
  )
  return await request(app.getHttpServer())
    .get('/oauth/google/callback')
    .query({ code: 'provider-code', state })
    .set('Cookie', `oauth_state=${state}`)
}

/** Seeds the record the central callback left for the browser's own host, then redeems it there. */
async function handoffFor(app: INestApplication, tenantId: string): Promise<SuperResponse> {
  const code = 'a'.repeat(64)
  const record = {
    v: 1,
    userId: 'user-1',
    tenantId,
    provider: 'google',
    originHost: `http://${BROWSER_HOST}`,
    stateHash: sha256(BROWSER_STATE),
    epoch: 0,
    created: false,
    oauthLogin: { linkedBySubject: true, emailClaimed: true }
  }
  await app.get(AuthRedisService).setIfAbsent(`oh:${sha256(code)}`, JSON.stringify(record), 45)
  return await request(app.getHttpServer())
    .get('/oauth/handoff')
    .query({ code })
    .set('Host', BROWSER_HOST)
    .set('Cookie', `oauth_state=${BROWSER_STATE}`)
}

const WIRED = Object.entries(TENANT_GATE_INVENTORY)
  .filter(([, row]) => row.bucket === 'A' && row.wired)
  .map(([route]) => route)

/** Asserts nothing past the gate ran: no repository call, no mail, no counter or record. */
async function expectNothingRan(boot: Booted): Promise<void> {
  expect(boot.calls.flatMap((call) => call.mock.calls)).toEqual([])
  const keys = await boot.redis.keys('*')
  expect(keys.filter((key) => !key.includes('tn:'))).toEqual([])
}

describe('tenant gate in enforce mode, through the module', () => {
  let boot: Booted | undefined

  afterEach(async () => {
    await boot?.app.close()
    boot = undefined
  })

  it('lists the routes it drives', () => {
    expect(WIRED.sort()).toEqual(Object.keys(REQUESTS).sort())
  })

  // Scenario: a tenant that is suspended or pending deletion. Expected: 403 naming the status, with
  // nothing run behind the gate.
  describe.each([
    [SUSPENDED, 'suspended'],
    [PENDING, 'pending_deletion']
  ])('tenant %s', (tenantId, status) => {
    it.each(WIRED)('%s answers 403 auth.tenant_suspended and runs nothing', async (route) => {
      boot = await bootEnforcing(await seededRegistry())
      const build = REQUESTS[route]
      if (build === undefined) throw new Error(`no request for ${route}`)

      const res = await build(boot.app, tenantId)

      expect(res.status).toBe(403)
      expect(res.body).toMatchObject({
        error: { code: 'auth.tenant_suspended', details: { status } }
      })
      expect(res.headers['cache-control']).toBe('no-store')
      await expectNothingRan(boot)
    })
  })

  // Scenario: a tenant the registry does not hold. Expected: 404, nothing run.
  it.each(WIRED)('%s answers 404 auth.tenant_not_found for an unknown tenant', async (route) => {
    boot = await bootEnforcing(await seededRegistry())
    const build = REQUESTS[route]
    if (build === undefined) throw new Error(`no request for ${route}`)

    const res = await build(boot.app, UNKNOWN)

    expect(res.status).toBe(404)
    expect(res.body).toMatchObject({ error: { code: 'auth.tenant_not_found' } })
    expect(res.headers['cache-control']).toBe('no-store')
    await expectNothingRan(boot)
  })

  // Scenario: the registry cannot answer. Expected: the gate fails closed, 503 that is never cached.
  it.each(WIRED)(
    '%s answers 503 auth.tenant_registry_unavailable when the registry fails',
    async (route) => {
      boot = await bootEnforcing(failingRegistry())
      const build = REQUESTS[route]
      if (build === undefined) throw new Error(`no request for ${route}`)

      const res = await build(boot.app, ACTIVE)

      expect(res.status).toBe(503)
      expect(res.body).toMatchObject({ error: { code: 'auth.tenant_registry_unavailable' } })
      expect(res.headers['cache-control']).toBe('no-store')
      await expectNothingRan(boot)
    }
  )

  // Scenario: an active tenant. Expected: the request goes past the gate and is answered by the
  // route itself (here a refusal of the credentials), so the gate is not what answered.
  it('lets an active tenant through to the route', async () => {
    boot = await bootEnforcing(await seededRegistry())

    const res = await REQUESTS['POST /login']?.(boot.app, ACTIVE)

    expect(res?.status).toBe(401)
    expect(res?.body).toMatchObject({ error: { code: 'auth.invalid_credentials' } })
  })

  // Scenario: a tenant that was active and is suspended through the instance that writes. Expected:
  // that instance refuses at once, although the lookup is cached for half a minute.
  it('refuses a tenant right after the writing instance suspends it', async () => {
    const registry = await seededRegistry()
    boot = await bootEnforcing(registry, 30)
    const before = await REQUESTS['POST /login']?.(boot.app, ACTIVE)
    expect(before?.status).toBe(401)

    const current = await registry.findById(ACTIVE)
    if (current === null || registry.update === undefined) throw new Error('no tenant to update')
    const next = await registry.update(current.id, current.version, { status: 'suspended' })
    if (typeof next === 'string') throw new Error(`update failed: ${next}`)
    await boot.app.get(TenantGateService).remember(next)

    const after = await REQUESTS['POST /login']?.(boot.app, ACTIVE)
    expect(after?.status).toBe(403)
    expect(after?.body).toMatchObject({ error: { details: { status: 'suspended' } } })
  })

  // Scenario: the tenant is resumed after a refusal. Expected: the refusal is not remembered
  // beyond the cache window, so the next request is answered by the route.
  it('stops refusing a tenant once it is active again', async () => {
    const registry = await seededRegistry()
    boot = await bootEnforcing(registry)
    expect((await REQUESTS['POST /login']?.(boot.app, SUSPENDED))?.status).toBe(403)

    const current = await registry.findById(SUSPENDED)
    if (current === null || registry.update === undefined) throw new Error('no tenant to update')
    await registry.update(current.id, current.version, { status: 'active', suspendedAt: null })

    expect((await REQUESTS['POST /login']?.(boot.app, SUSPENDED))?.status).toBe(401)
  })
})

// ---------------------------------------------------------------------------------------------
// Rule 3: in `observe` the registry resolver refuses an unknown host on the routes that read it
// ---------------------------------------------------------------------------------------------

const KNOWN_HOST = 'acme.app.example.com'
const UNKNOWN_HOST = 'nope.app.example.com'
const CREDENTIALS = { email: 'a@example.com', password: 'Passw0rd!long' }

/** A request for each route whose tenant the request names, naming no tenant but its host. */
const HOST_REQUESTS: Readonly<
  Record<string, (app: INestApplication, host: string) => PromiseLike<SuperResponse>>
> = {
  'POST /register': (app, host) =>
    request(app.getHttpServer())
      .post('/register')
      .set('Host', host)
      .send({ ...CREDENTIALS, name: 'Ada Lovelace' }),
  'POST /login': (app, host) =>
    request(app.getHttpServer()).post('/login').set('Host', host).send(CREDENTIALS),
  'POST /verify-email': (app, host) =>
    request(app.getHttpServer())
      .post('/verify-email')
      .set('Host', host)
      .send({ email: CREDENTIALS.email, otp: '123456' }),
  'POST /resend-verification': (app, host) =>
    request(app.getHttpServer())
      .post('/resend-verification')
      .set('Host', host)
      .send({ email: CREDENTIALS.email }),
  'POST /password/forgot-password': (app, host) =>
    request(app.getHttpServer())
      .post('/password/forgot-password')
      .set('Host', host)
      .send({ email: CREDENTIALS.email }),
  'POST /password/reset-password': (app, host) =>
    request(app.getHttpServer())
      .post('/password/reset-password')
      .set('Host', host)
      .send({ email: CREDENTIALS.email, newPassword: CREDENTIALS.password, otp: '123456' }),
  'POST /password/verify-otp': (app, host) =>
    request(app.getHttpServer())
      .post('/password/verify-otp')
      .set('Host', host)
      .send({ email: CREDENTIALS.email, otp: '123456' }),
  'POST /password/resend-otp': (app, host) =>
    request(app.getHttpServer())
      .post('/password/resend-otp')
      .set('Host', host)
      .send({ email: CREDENTIALS.email }),
  'GET /oauth/:provider': (app, host) =>
    request(app.getHttpServer()).get('/oauth/google').set('Host', host),
  'POST /oauth/:provider/nonce': (app, host) =>
    request(app.getHttpServer()).post('/oauth/google/nonce').set('Host', host).send({}),
  'POST /oauth/:provider/token': (app, host) =>
    request(app.getHttpServer())
      .post('/oauth/google/token')
      .set('Host', host)
      .send({ idToken: 'not-a-token', nonce: 'a'.repeat(32) }),
  // The callback's tenant comes from the stored state, so the host does not decide it.
  'GET /oauth/:provider/callback': async (app, host) => {
    await app.get(AuthRedisService).set(
      `os:${sha256(BROWSER_STATE)}`,
      JSON.stringify({
        provider: 'google',
        tenantId: ACTIVE,
        codeVerifier: 'v'.repeat(43),
        originHost: `http://${host}`
      }),
      600
    )
    return await request(app.getHttpServer())
      .get('/oauth/google/callback')
      .query({ code: 'provider-code', state: BROWSER_STATE })
      .set('Host', host)
      .set('Cookie', `oauth_state=${BROWSER_STATE}`)
  },
  'GET /oauth/handoff': async (app, host) => {
    const code = 'a'.repeat(64)
    await app.get(AuthRedisService).setIfAbsent(
      `oh:${sha256(code)}`,
      JSON.stringify({
        v: 1,
        userId: 'user-1',
        tenantId: ACTIVE,
        provider: 'google',
        originHost: `http://${host}`,
        stateHash: sha256(BROWSER_STATE),
        epoch: 0,
        created: false,
        oauthLogin: { linkedBySubject: true, emailClaimed: true }
      }),
      45
    )
    return await request(app.getHttpServer())
      .get('/oauth/handoff')
      .query({ code })
      .set('Host', host)
      .set('Cookie', `oauth_state=${BROWSER_STATE}`)
  },
  'POST /account/delete/cancel': (app, host) =>
    request(app.getHttpServer()).post('/account/delete/cancel').set('Host', host).send(CREDENTIALS)
}

/** A registry holding one tenant, owned by `KNOWN_HOST`. */
async function hostRegistry(): Promise<ITenantRegistry> {
  const { registry } = createInMemoryTenantRegistry()
  await registry.create?.({ ...tenantRow(ACTIVE, 'active'), hostLabel: 'acme' })
  return registry
}

/** The `tenantHost` marker of every route in the error table, by route. */
async function markedRoutes(): Promise<ReadonlySet<string>> {
  const rows = new Map<string, readonly string[]>(
    Object.values(OPERATION_ERRORS).flatMap((handlers) => Object.entries(handlers))
  )
  const marked = new Set<string>()
  for (const controller of await shippedControllers()) {
    for (const [route, key] of Object.entries(handlersOf(controller))) {
      if (rows.get(key)?.includes('tenantHost') === true) marked.add(route)
    }
  }
  return marked
}

describe('tenant gate in observe mode, with the registry resolver', () => {
  let boot: Booted | undefined
  let marked: ReadonlySet<string>

  beforeAll(async () => {
    marked = await markedRoutes()
  })

  afterEach(async () => {
    await boot?.app.close()
    boot = undefined
  })

  async function boots(): Promise<Booted> {
    return await bootOver(await hostRegistry(), {
      cacheTtlSeconds: 0,
      enforce: false,
      resolver: registryTenantResolver({ baseDomain: 'app.example.com' })
    })
  }

  // Scenario: a host no tenant owns. Expected: the route answers 404 `auth.tenant_not_found` when
  // the error table marks it as reading the tenant from the request, and does not when it does not.
  it.each(WIRED)('%s answers the unknown host as the error table says', async (route) => {
    boot = await boots()
    const build = HOST_REQUESTS[route]
    if (build === undefined) throw new Error(`no request for ${route}`)

    const res = await build(boot.app, UNKNOWN_HOST)

    const body = res.body as { error?: { code?: string } }
    if (marked.has(route)) {
      expect(res.status).toBe(404)
      expect(body.error?.code).toBe('auth.tenant_not_found')
    } else {
      expect(body.error?.code).not.toBe('auth.tenant_not_found')
    }
  })

  // Scenario: the host a tenant owns. Expected: no route answers a tenant code.
  it.each(WIRED)('%s does not answer a tenant code for the host a tenant owns', async (route) => {
    boot = await boots()
    const build = HOST_REQUESTS[route]
    if (build === undefined) throw new Error(`no request for ${route}`)

    const res = await build(boot.app, KNOWN_HOST)

    const body = res.body as { error?: { code?: string } }
    expect(body.error?.code).not.toBe('auth.tenant_not_found')
    expect(body.error?.code).not.toBe('auth.tenant_suspended')
  })

  it('marks the routes that read the tenant from the request', () => {
    expect([...marked].sort()).toEqual(
      WIRED.filter((route) => route !== 'GET /oauth/:provider/callback').sort()
    )
  })
})
