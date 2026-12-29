/**
 * @fileoverview Wiring of the tenant registry in BymaxAuthModule: the gate, the registry resolver,
 * the probe and the observe mode, across one module and across two.
 *
 * @layer Test
 */

import { Logger, Module } from '@nestjs/common'
import { Test } from '@nestjs/testing'

import { createInMemoryTenantRegistry } from '../testing/in-memory-tenant-registry'
import {
  BYMAX_AUTH_REDIS_CLIENT,
  BYMAX_AUTH_REGISTERED_CONTROLLERS,
  BYMAX_AUTH_TENANT_REGISTRY,
  BYMAX_AUTH_USER_REPOSITORY
} from './bymax-auth.constants'
import { BymaxAuthModule } from './bymax-auth.module'
import { TenantProbeController } from './controllers/tenant-probe.controller'
import type { ITenantRegistry } from './interfaces/tenant-registry.interface'
import { AuthMetricsTally } from './observability/auth-metrics-tally'
import { AccountDeletionCancelService } from './services/account-deletion-cancel.service'
import { AuthService } from './services/auth.service'
import { PasswordResetService } from './services/password-reset.service'
import { TenantGateService } from './services/tenant-gate.service'
import { registryTenantResolver } from './utils/registry-tenant-resolver'

const BASE = {
  jwt: { secret: 'xY9!kL2@mN5#pQ8$rS1%tU4^vW7&zA0B' },
  roles: { hierarchy: { ADMIN: ['MEMBER'], MEMBER: [] } },
  rateLimit: { clientIpSource: 'peer' as const }
}

function redisProvider(): object {
  const store = new Map<string, string>()
  return {
    provide: BYMAX_AUTH_REDIS_CLIENT,
    useValue: {
      ping: jest.fn().mockResolvedValue('PONG'),
      get: jest.fn((key: string) => Promise.resolve(store.get(key) ?? null)),
      set: jest.fn((key: string, value: string, ..._rest: unknown[]) => {
        if (_rest.includes('NX') && store.has(key)) return Promise.resolve(null)
        store.set(key, value)
        return Promise.resolve('OK')
      })
    }
  }
}

function moduleOf(
  options: object,
  registry: ITenantRegistry | null,
  controllers: object = {}
): ReturnType<typeof BymaxAuthModule.registerAsync> {
  return BymaxAuthModule.registerAsync({
    useFactory: () => options as never,
    controllers: controllers as never,
    extraProviders: [
      redisProvider(),
      { provide: BYMAX_AUTH_USER_REPOSITORY, useValue: {} },
      ...(registry === null ? [] : [{ provide: BYMAX_AUTH_TENANT_REGISTRY, useValue: registry }])
    ] as never
  })
}

/** Observe mode with the resolver the probe needs; each call holds a resolver of its own. */
function withResolver(): object {
  return {
    ...BASE,
    tenants: { mode: 'observe' },
    tenantIdResolver: registryTenantResolver({ baseDomain: 'app.example.com' })
  }
}

async function boot(...modules: ReturnType<typeof moduleOf>[]) {
  @Module({ imports: modules })
  class Host {}
  const app = await Test.createTestingModule({ imports: [Host] }).compile()
  await app.init()
  return app
}

async function registryWith(id: string, label: string): Promise<ITenantRegistry> {
  const { registry } = createInMemoryTenantRegistry()
  await registry.create({
    id,
    hostLabel: label,
    domains: [],
    displayName: label,
    status: 'active',
    createdAt: new Date('2026-01-01T00:00:00Z'),
    suspendedAt: null,
    deletionScheduledFor: null,
    metadata: {}
  })
  return registry
}

describe('BymaxAuthModule — tenant registry', () => {
  let info: jest.SpyInstance

  beforeEach(() => {
    info = jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined)
  })

  afterEach(() => {
    info.mockRestore()
  })

  it('boots with the mode off and no registry', async () => {
    const app = await boot(moduleOf(BASE, null))

    expect(app.get(TenantGateService, { strict: false }).baseDomain).toBeNull()
    await app.close()
  })

  it('hands the gate to every service that resolves a tenant', async () => {
    const registry = await registryWith('acme-id', 'acme')
    const app = await boot(moduleOf({ ...BASE, tenants: { mode: 'observe' } }, registry))
    const gate = app.get(TenantGateService, { strict: false })

    for (const service of [AuthService, PasswordResetService]) {
      expect(Reflect.get(app.get(service, { strict: false }), 'tenantGate')).toBe(gate)
    }
    await app.close()
  })

  // The gate is injected optionally, so a provider that went missing would leave the service
  // without one and nothing would fail. Compiled only: the repository stub cannot delete.
  it('hands the gate to the account deletion cancel service', async () => {
    const registry = await registryWith('acme-id', 'acme')
    const app = await Test.createTestingModule({
      imports: [
        moduleOf({ ...BASE, tenants: { mode: 'observe' } }, registry, { accountDeletion: true })
      ]
    }).compile()

    const gate = app.get(TenantGateService, { strict: false })
    const cancel = app.get(AccountDeletionCancelService, { strict: false })

    expect(gate).toBeInstanceOf(TenantGateService)
    expect(Reflect.get(cancel, 'tenantGate')).toBe(gate)
    await app.close()
  })

  it('mounts the probe only when the flag is on', async () => {
    const registry = await registryWith('acme-id', 'acme')
    const on = await boot(moduleOf(withResolver(), registry, { tenantProbe: true }))

    expect(on.get(TenantProbeController, { strict: false })).toBeInstanceOf(TenantProbeController)
    await on.close()
  })

  it.each([
    ['on', { tenantProbe: true }, true],
    ['off', { tenantProbe: false }, false],
    ['omitted', {}, false]
  ])('records the probe as mounted when the flag is %s', async (_label, controllers, mounted) => {
    const registry = await registryWith('acme-id', 'acme')
    const app = await boot(moduleOf(withResolver(), registry, controllers))

    expect(app.get<{ tenantProbe: boolean }>(BYMAX_AUTH_REGISTERED_CONTROLLERS)).toEqual(
      expect.objectContaining({ tenantProbe: mounted })
    )
    await app.close()
  })

  it('refuses observe mode with no registry provided', async () => {
    await expect(boot(moduleOf({ ...BASE, tenants: { mode: 'observe' } }, null))).rejects.toThrow(
      /no BYMAX_AUTH_TENANT_REGISTRY provider/u
    )
  })

  it('refuses the probe with the mode off', async () => {
    const registry = await registryWith('acme-id', 'acme')

    await expect(boot(moduleOf(BASE, registry, { tenantProbe: true }))).rejects.toThrow(
      '[BymaxAuthModule] controllers.tenantProbe needs tenants.mode other than off.'
    )
  })

  it.each([
    ['no tenantIdResolver', {}],
    ['a resolver of the host own', { tenantIdResolver: () => 'acme-id' }]
  ])('refuses the probe in observe mode with %s', async (_name, resolver) => {
    const registry = await registryWith('acme-id', 'acme')

    await expect(
      boot(
        moduleOf({ ...BASE, tenants: { mode: 'observe' }, ...resolver }, registry, {
          tenantProbe: true
        })
      )
    ).rejects.toThrow(/controllers\.tenantProbe needs registryTenantResolver/u)
  })

  it('accepts the probe in observe mode with registryTenantResolver', async () => {
    const registry = await registryWith('acme-id', 'acme')
    const app = await boot(moduleOf(withResolver(), registry, { tenantProbe: true }))

    expect(app.get(TenantGateService, { strict: false }).baseDomain).toBe('app.example.com')
    await app.close()
  })

  it('refuses a registry resolver with the mode off', async () => {
    const resolver = registryTenantResolver({ baseDomain: 'app.example.com' })
    const registry = await registryWith('acme-id', 'acme')

    await expect(boot(moduleOf({ ...BASE, tenantIdResolver: resolver }, registry))).rejects.toThrow(
      /registryTenantResolver needs tenants\.mode/u
    )
  })

  it('serves two modules with two registries and two resolvers, each its own tenants', async () => {
    const first = registryTenantResolver({ baseDomain: 'one.example.com' })
    const second = registryTenantResolver({ baseDomain: 'two.example.com' })
    const app = await boot(
      moduleOf(
        { ...BASE, tenants: { mode: 'observe' }, tenantIdResolver: first },
        await registryWith('one-id', 'acme')
      ),
      moduleOf(
        { ...BASE, tenants: { mode: 'observe' }, tenantIdResolver: second },
        await registryWith('two-id', 'acme')
      )
    )

    await expect(first({ hostname: 'acme.one.example.com' } as never)).resolves.toBe('one-id')
    await expect(second({ hostname: 'acme.two.example.com' } as never)).resolves.toBe('two-id')
    await app.close()
  })

  it('fails the boot of a second module given a resolver another module serves', async () => {
    const shared = registryTenantResolver({ baseDomain: 'app.example.com' })
    const options = { ...BASE, tenants: { mode: 'observe' }, tenantIdResolver: shared }

    await expect(
      boot(
        moduleOf(options, await registryWith('one-id', 'acme')),
        moduleOf(options, await registryWith('two-id', 'acme'))
      )
    ).rejects.toThrow(/bound to another module/u)
  })

  it('lets a flow succeed for a tenant the registry does not hold, counting and logging it once', async () => {
    const registry = await registryWith('someone-else', 'other')
    const app = await boot(
      moduleOf({ ...BASE, tenants: { mode: 'observe' }, tenantIdResolver: () => 'ghost' }, registry)
    )
    const auth = app.get(AuthService, { strict: false })
    const resolve = Reflect.get(auth, 'resolveTenantId') as (
      id: undefined,
      req: object
    ) => Promise<string>

    await expect(resolve.call(auth, undefined, {})).resolves.toBe('ghost')
    await expect(resolve.call(auth, undefined, {})).resolves.toBe('ghost')

    expect(
      app.get(AuthMetricsTally, { strict: false }).snapshot().tenantRefusals.unregistered_observed
    ).toBe(2)
    const events = info.mock.calls.filter(
      ([line]) => (line as { event?: string } | undefined)?.event === 'AUTH_TENANT_UNREGISTERED'
    )
    expect(events).toHaveLength(1)
    await app.close()
  })

  it('binds a resolver again after the module is closed and started again', async () => {
    const resolver = registryTenantResolver({ baseDomain: 'app.example.com' })
    const registry = await registryWith('acme-id', 'acme')
    const options = { ...BASE, tenants: { mode: 'observe' }, tenantIdResolver: resolver }

    await (await boot(moduleOf(options, registry))).close()
    const again = await boot(moduleOf(options, registry))

    await expect(resolver({ hostname: 'acme.app.example.com' } as never)).resolves.toBe('acme-id')
    await again.close()
  })

  // Scenario: a registry is bound and `tenants` is not set. Expected: login, register and password
  // reset reach the tenant resolution, and nothing reads the registry or writes a `tn:` key.
  it('reads no registry and writes no tn: key in the mode off, across three flows', async () => {
    const registry = await registryWith('acme-id', 'acme')
    const calls = jest.fn()
    const spied = Object.assign(Object.create(registry as object) as ITenantRegistry, {
      findById: calls,
      findByHostLabel: calls,
      findByDomain: calls
    })
    const resolver = jest.fn().mockReturnValue('acme-id')
    const keys: string[] = []
    const app = await boot(
      BymaxAuthModule.registerAsync({
        useFactory: () => ({ ...BASE, tenantIdResolver: resolver }) as never,
        controllers: {} as never,
        extraProviders: [
          {
            provide: BYMAX_AUTH_REDIS_CLIENT,
            useValue: {
              ping: jest.fn().mockResolvedValue('PONG'),
              get: jest.fn((key: string) => (keys.push(key), Promise.resolve(null))),
              set: jest.fn((key: string) => (keys.push(key), Promise.resolve('OK'))),
              eval: jest.fn(
                (_s: string, _n: number, key: string) => (keys.push(key), Promise.resolve(0))
              )
            }
          },
          { provide: BYMAX_AUTH_USER_REPOSITORY, useValue: {} },
          { provide: BYMAX_AUTH_TENANT_REGISTRY, useValue: spied }
        ] as never
      })
    )
    const auth = app.get(AuthService, { strict: false })
    const reset = app.get(PasswordResetService, { strict: false })
    const req = { headers: {}, ip: '10.0.0.1', socket: { remoteAddress: '10.0.0.1' } } as never
    const dto = { email: 'a@example.com', password: 'Passw0rd!long-enough' }

    await auth.login(dto, req).catch(() => undefined)
    await auth.register({ ...dto, name: 'A' } as never, req).catch(() => undefined)
    await reset.initiateReset({ email: dto.email } as never, req).catch(() => undefined)

    expect(resolver).toHaveBeenCalledTimes(3)
    expect(calls).not.toHaveBeenCalled()
    expect(keys.filter((key) => key.startsWith('tn:'))).toEqual([])
    await app.close()
  })
})
