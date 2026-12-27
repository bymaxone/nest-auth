/**
 * @fileoverview Behaviour of the gate that looks tenants up through the registry.
 *
 * @layer Test
 */

import { Logger } from '@nestjs/common'

import { stubOf } from '../__tests__/stub-of'
import { createInMemoryTenantRegistry } from '../../testing/in-memory-tenant-registry'
import { resolveOptions, type ResolvedOptions } from '../config/resolved-options'
import { AuthMetricsTally } from '../observability/auth-metrics-tally'
import type { IAuthHooks } from '../interfaces/auth-hooks.interface'
import type { AuthRedisService } from '../redis/auth-redis.service'
import type { ITenantRegistry, TenantPatch } from '../interfaces/tenant-registry.interface'
import type { TenantResolverRequest } from '../interfaces/tenant-resolver-request.interface'
import { TenantProbeController } from '../controllers/tenant-probe.controller'
import { AUTH_ERROR_CODES } from '../errors/auth-error-codes'
import { AuthException } from '../errors/auth-exception'
import { registryTenantResolver } from '../utils/registry-tenant-resolver'
import type { RegisteredControllers } from '../openapi/auth-openapi-fragment'
import { TenantGateService } from './tenant-gate.service'

function optionsOf(
  tenants: Record<string, unknown>,
  extra: Record<string, unknown> = {}
): ResolvedOptions {
  const given = {
    jwt: { secret: 'aB3$kL9#mN2@pQ7!rT5&vX8*zC4^wE6%yH1' },
    roles: { hierarchy: { ADMIN: ['MEMBER'], MEMBER: [] } },
    rateLimit: { clientIpSource: 'peer' as const },
    tenants,
    ...extra
  }
  // The groups are loose on purpose: some cases hand the option a value its type forbids.
  return Reflect.apply(resolveOptions, undefined, [given]) as ResolvedOptions
}

function fakeRedis(): { redis: AuthRedisService; gets: string[] } {
  const store = new Map<string, string>()
  const gets: string[] = []
  const redis = stubOf<AuthRedisService>({
    get: jest.fn((key: string) => {
      gets.push(key)
      return Promise.resolve(store.get(key) ?? null)
    }),
    setIfAbsent: jest.fn((key: string, value: string) => {
      if (store.has(key)) return Promise.resolve(false)
      store.set(key, value)
      return Promise.resolve(true)
    }),
    set: jest.fn((key: string, value: string) => {
      store.set(key, value)
      return Promise.resolve()
    }),
    del: jest.fn((key: string) => Promise.resolve(store.delete(key))),
    eval: jest.fn((_script: string, keys: string[], args: string[]) => {
      store.set(keys[0] ?? '', args[0] ?? '')
      return Promise.resolve(1)
    })
  })
  return { redis, gets }
}

async function seeded(status: 'active' | 'suspended' = 'suspended'): Promise<ITenantRegistry> {
  const { registry } = createInMemoryTenantRegistry()
  await registry.create({
    id: 'acme-id',
    hostLabel: 'acme',
    domains: ['shop.acme.example'],
    displayName: 'Acme',
    status,
    createdAt: new Date('2026-01-01T00:00:00Z'),
    suspendedAt: status === 'suspended' ? new Date('2026-02-01T00:00:00Z') : null,
    deletionScheduledFor: null,
    metadata: {}
  })
  return registry
}

/** The seeded registry plus a tenant that owns an internationalised domain, stored as its `xn--` form. */
async function seededWithIdn(): Promise<ITenantRegistry> {
  const registry = await seeded()
  await registry.create?.({
    id: 'buecher-id',
    hostLabel: null,
    domains: ['xn--bcher-kva.example'],
    displayName: 'Buecher',
    status: 'active',
    createdAt: new Date('2026-01-02T00:00:00Z'),
    suspendedAt: null,
    deletionScheduledFor: null,
    metadata: {}
  })
  return registry
}

function gateOf(
  options: ResolvedOptions,
  registry: ITenantRegistry | undefined,
  tally?: AuthMetricsTally,
  probe = false,
  hooks?: IAuthHooks
): { gate: TenantGateService; gets: string[]; redis: AuthRedisService } {
  const { redis, gets } = fakeRedis()
  // The probe flag travels in the controllers record the module provides, never in the options.
  const mounted = stubOf<RegisteredControllers>({ tenantProbe: probe })
  return {
    gate: new TenantGateService(options, redis, mounted, registry, tally, hooks),
    gets,
    redis
  }
}

/** Changes a seeded row through the registry's own write, reading its version first. */
async function updated(registry: ITenantRegistry, id: string, patch: TenantPatch): Promise<void> {
  const row = await registry.findById(id)
  await registry.update?.(id, row?.version ?? 0, patch)
}

/** What a resolver reads from a request: the host, with the rest of the shape empty. */
function requestFor(hostname: string): TenantResolverRequest {
  return { headers: {}, url: '/', hostname }
}

/** The private binding a gate holds while it serves a resolver. */
function boundOf(gate: TenantGateService): unknown {
  return Reflect.get(gate, 'bound')
}

const OBSERVE = { mode: 'observe', cacheTtlSeconds: 30 }

const PROBE_NEEDS_RESOLVER =
  '[BymaxAuthModule] controllers.tenantProbe needs registryTenantResolver as the tenantIdResolver: ' +
  'the probe answers from the same base domain the resolver holds.'

describe('TenantGateService boot checks', () => {
  it('does not inspect a registry in mode off, even one that lacks a method', () => {
    const { gate } = gateOf(
      optionsOf({}),
      Reflect.apply(Object, undefined, [{}]) as ITenantRegistry
    )

    expect(() => gate.onModuleInit()).not.toThrow()
  })

  it('does nothing in mode off with no registry and no resolver slot', () => {
    const { gate } = gateOf(optionsOf({}), undefined)

    expect(() => gate.onModuleInit()).not.toThrow()
    expect(gate.baseDomain).toBeNull()
  })

  it('refuses a mode that needs a registry when none is provided', () => {
    const { gate } = gateOf(optionsOf(OBSERVE), undefined)

    expect(() => gate.onModuleInit()).toThrow(
      "[BymaxAuthModule] tenants.mode is 'observe' but no BYMAX_AUTH_TENANT_REGISTRY provider is registered. " +
        'Provide an ITenantRegistry in extraProviders, or set tenants.mode to off.'
    )
  })

  it.each(['findById', 'findByHostLabel', 'findByDomain'] as const)(
    'refuses a registry without %s, naming the method',
    async (method) => {
      const registry: Partial<ITenantRegistry> = { ...(await seeded()) }
      delete registry[method]
      const { gate } = gateOf(optionsOf(OBSERVE), registry as ITenantRegistry)

      expect(() => gate.onModuleInit()).toThrow(
        `[BymaxAuthModule] tenants.mode is 'observe' but the bound registry has no ITenantRegistry.${method}(). ` +
          'Implement it, or set tenants.mode to off.'
      )
    }
  )

  it('refuses the probe when the tenant id resolver is not registryTenantResolver', async () => {
    const options = optionsOf(OBSERVE, { tenantIdResolver: () => 'acme-id' })
    const { gate } = gateOf(options, await seeded(), undefined, true)

    expect(() => gate.onModuleInit()).toThrow(PROBE_NEEDS_RESOLVER)
  })

  it('refuses the probe with no tenant id resolver at all', async () => {
    const { gate } = gateOf(optionsOf(OBSERVE), await seeded(), undefined, true)

    expect(() => gate.onModuleInit()).toThrow(PROBE_NEEDS_RESOLVER)
  })

  it('accepts the probe in observe mode when registryTenantResolver is the resolver', async () => {
    const resolver = registryTenantResolver({ baseDomain: 'app.example.com' })
    const { gate } = gateOf(
      optionsOf(OBSERVE, { tenantIdResolver: resolver }),
      await seeded(),
      undefined,
      true
    )

    expect(() => gate.onModuleInit()).not.toThrow()
  })

  it('refuses the probe with the mode off', () => {
    const { gate } = gateOf(optionsOf({}), undefined, undefined, true)

    expect(() => gate.onModuleInit()).toThrow(
      '[BymaxAuthModule] controllers.tenantProbe needs tenants.mode other than off.'
    )
  })

  it('refuses a registry resolver with the mode off', () => {
    const resolver = registryTenantResolver({ baseDomain: 'app.example.com' })
    const { gate } = gateOf(optionsOf({}, { tenantIdResolver: resolver }), undefined)

    expect(() => gate.onModuleInit()).toThrow(
      '[BymaxAuthModule] registryTenantResolver needs tenants.mode other than off.'
    )
  })

  it('binds a resolver, releases it on close and binds it again on the next start', async () => {
    const registry = await seeded()
    const resolver = registryTenantResolver({ baseDomain: 'app.example.com' })
    const options = optionsOf(OBSERVE, { tenantIdResolver: resolver })
    const first = gateOf(options, registry).gate

    first.onModuleInit()
    expect(first.baseDomain).toBe('app.example.com')
    await expect(resolver(requestFor('acme.app.example.com'))).resolves.toBe('acme-id')
    first.onModuleDestroy()
    expect(first.baseDomain).toBeNull()
    await expect(resolver(requestFor('acme.app.example.com'))).rejects.toMatchObject({
      response: { error: { code: 'auth.feature_not_configured' } }
    })

    const second = gateOf(options, registry).gate
    second.onModuleInit()
    await expect(resolver(requestFor('acme.app.example.com'))).resolves.toBe('acme-id')
  })

  it('refuses a resolver that already serves another module', async () => {
    const registry = await seeded()
    const resolver = registryTenantResolver({ baseDomain: 'app.example.com' })
    const options = optionsOf(OBSERVE, { tenantIdResolver: resolver })
    gateOf(options, registry).gate.onModuleInit()

    expect(() => gateOf(options, registry).gate.onModuleInit()).toThrow(
      '[BymaxAuthModule] this registryTenantResolver is bound to another module; create one resolver per module.'
    )
  })

  it('does not release a resolver another gate holds', async () => {
    const registry = await seeded()
    const resolver = registryTenantResolver({ baseDomain: 'app.example.com' })
    const options = optionsOf(OBSERVE, { tenantIdResolver: resolver })
    const owner = gateOf(options, registry).gate
    owner.onModuleInit()
    const stale = gateOf(options, registry).gate
    Reflect.set(stale, 'bound', boundOf(owner))
    Reflect.set(boundOf(owner) as object, 'gate', {})

    stale.onModuleDestroy()

    expect(Reflect.get(boundOf(owner) as object, 'gate')).not.toBeNull()
  })
})

describe('TenantGateService.resolveHost', () => {
  it('answers nothing when there is no cache', async () => {
    const { gate } = gateOf(optionsOf({}), undefined)

    await expect(gate.resolveHost('acme.app.example.com', 'app.example.com')).resolves.toBeNull()
  })

  it.each(['127.0.0.1', '10.20.30.40', '1.2.3.4', '[::1]'])(
    'answers no tenant for the IP host %s before any read',
    async (host) => {
      const registry = await seeded()
      const spy = jest.spyOn(registry, 'findByDomain')
      const { gate, gets } = gateOf(optionsOf(OBSERVE), registry)

      await expect(gate.resolveHost(host, 'app.example.com')).resolves.toBeNull()
      await expect(gate.resolveHost(host, null)).resolves.toBeNull()
      expect(gets).toEqual([])
      expect(spy).not.toHaveBeenCalled()
    }
  )

  it('resolves a single label under the base domain, whatever the tenant status', async () => {
    const { gate } = gateOf(optionsOf(OBSERVE), await seeded())

    await expect(
      gate.resolveHost('acme.app.example.com', 'app.example.com')
    ).resolves.toMatchObject({
      id: 'acme-id',
      status: 'suspended'
    })
  })

  it.each([
    ['the apex', 'app.example.com'],
    ['a nested label', 'a.acme.app.example.com'],
    ['a reserved label', 'www.app.example.com']
  ])('answers no tenant for %s', async (_name, host) => {
    const { gate, gets } = gateOf(optionsOf(OBSERVE), await seeded())

    await expect(gate.resolveHost(host, 'app.example.com')).resolves.toBeNull()
    expect(gets).toEqual([])
  })

  it('looks a custom domain up when it is outside the base domain or there is none', async () => {
    const { gate } = gateOf(optionsOf(OBSERVE), await seeded())

    await expect(gate.resolveHost('shop.acme.example', 'app.example.com')).resolves.toMatchObject({
      id: 'acme-id'
    })
    await expect(gate.resolveHost('shop.acme.example', null)).resolves.toMatchObject({
      id: 'acme-id'
    })
    await expect(gate.resolveHost('other.example', null)).resolves.toBeNull()
  })

  it.each(['x1.2.3.4', 'shop.1.2.3.4', '1.2.3.4.example', '1.2.3.45.6'])(
    'does not take %s for an IP address: it is a name a tenant may own',
    async (domain) => {
      const registry = await seeded()
      await registry.create?.({
        id: 'numeric-id',
        hostLabel: null,
        domains: [domain],
        displayName: 'Numeric',
        status: 'active',
        createdAt: new Date('2026-01-03T00:00:00Z'),
        suspendedAt: null,
        deletionScheduledFor: null,
        metadata: {}
      })
      const { gate } = gateOf(optionsOf(OBSERVE), registry)

      await expect(gate.resolveHost(domain, null)).resolves.toMatchObject({ id: 'numeric-id' })
    }
  )

  it('applies the host-supplied reserved labels', async () => {
    const { gate } = gateOf(optionsOf({ ...OBSERVE, reservedLabels: ['acme'] }), await seeded())

    await expect(gate.resolveHost('acme.app.example.com', 'app.example.com')).resolves.toBeNull()
  })
})

describe('TenantGateService.probe', () => {
  it.each([
    ['a tenant label', 'acme.app.example.com', true],
    ['a custom domain', 'shop.acme.example', true],
    ['an unknown host', 'nobody.example', false],
    ['a host with a port', 'shop.acme.example:8080', false],
    ['an unparsable host', 'a b', false]
  ])('answers %s', async (_name, input, expected) => {
    const resolver = registryTenantResolver({ baseDomain: 'app.example.com' })
    const options = optionsOf(OBSERVE, { tenantIdResolver: resolver })
    const { gate } = gateOf(options, await seeded())
    gate.onModuleInit()

    await expect(gate.probe(input)).resolves.toBe(expected)
  })
})

/** A gate whose lookup is the given mock, so a case reads only the probe's answer and cache headers. */
function probeSetup(probe: jest.Mock): {
  gate: TenantGateService
  res: { setHeader: jest.Mock }
} {
  const { gate } = gateOf(optionsOf(OBSERVE), undefined, undefined, true)
  jest.spyOn(gate, 'probe').mockImplementation(probe as never)
  return { gate, res: { setHeader: jest.fn() } }
}

describe('TenantGateService.respondToProbe', () => {
  it('answers {exists} and a 60 second public cache for a host the registry knows', async () => {
    const probe = jest.fn().mockResolvedValue(true)
    const { gate, res } = probeSetup(probe)

    await expect(gate.respondToProbe('acme.app.example.com', res)).resolves.toEqual({
      exists: true
    })
    expect(probe).toHaveBeenCalledWith('acme.app.example.com')
    expect(res.setHeader).toHaveBeenCalledWith('Cache-Control', 'public, max-age=60')
  })

  it('hands a host in any letter case to the gate, which lowers it', async () => {
    const probe = jest.fn().mockResolvedValue(true)
    const { gate, res } = probeSetup(probe)

    await expect(gate.respondToProbe('Acme.Example.com', res)).resolves.toEqual({ exists: true })
    expect(probe).toHaveBeenCalledWith('Acme.Example.com')
  })

  it('hands a host of exactly 253 characters to the gate', async () => {
    const probe = jest.fn().mockResolvedValue(true)
    const { gate, res } = probeSetup(probe)
    const host = 'a'.repeat(253)

    await expect(gate.respondToProbe(host, res)).resolves.toEqual({ exists: true })
    expect(probe).toHaveBeenCalledWith(host)
  })

  it('answers false for a host nobody owns', async () => {
    const { gate, res } = probeSetup(jest.fn().mockResolvedValue(false))

    await expect(gate.respondToProbe('nobody.example', res)).resolves.toEqual({ exists: false })
  })

  it.each([
    ['a missing value', undefined],
    ['an array', ['a.com', 'b.com']],
    ['an object', { a: 1 }],
    ['a host over 253 characters', `${'a'.repeat(254)}`]
  ])('answers false with no registry call for %s', async (_name, value) => {
    const probe = jest.fn()
    const { gate, res } = probeSetup(probe)

    await expect(gate.respondToProbe(value, res)).resolves.toEqual({ exists: false })
    expect(probe).not.toHaveBeenCalled()
    expect(res.setHeader).toHaveBeenCalledWith('Cache-Control', 'public, max-age=60')
  })

  it.each([
    ['an empty string', ''],
    ['a host with a path', 'a.com/x'],
    ['a host with a port', 'a.com:80']
  ])('leaves %s to the gate, which answers false', async (_name, value) => {
    const probe = jest.fn().mockResolvedValue(false)
    const { gate, res } = probeSetup(probe)

    await expect(gate.respondToProbe(value, res)).resolves.toEqual({ exists: false })
    expect(probe).toHaveBeenCalledWith(value)
    expect(res.setHeader).toHaveBeenCalledWith('Cache-Control', 'public, max-age=60')
  })

  it('refuses to be cached when the registry is unavailable', async () => {
    const failure = new AuthException(AUTH_ERROR_CODES.TENANT_REGISTRY_UNAVAILABLE)
    const { gate, res } = probeSetup(jest.fn().mockRejectedValue(failure))

    await expect(gate.respondToProbe('acme.example.com', res)).rejects.toBe(failure)
    expect(res.setHeader).toHaveBeenCalledWith('Cache-Control', 'no-store')
    expect(res.setHeader).not.toHaveBeenCalledWith('Cache-Control', 'public, max-age=60')
  })

  it('rethrows any other failure without a cache header', async () => {
    const failure = new Error('boom')
    const { gate, res } = probeSetup(jest.fn().mockRejectedValue(failure))

    await expect(gate.respondToProbe('acme.example.com', res)).rejects.toBe(failure)
    expect(res.setHeader).not.toHaveBeenCalled()
  })
})

describe('probe and registryTenantResolver agree', () => {
  // Scenario: the same raw hosts go to the probe controller and to the resolver. Expected: the probe
  // says a tenant exists exactly when the resolver finds one, whatever the letter case.
  it.each([
    'acme.app.example.com',
    'Acme.App.Example.com',
    'ACME.APP.EXAMPLE.COM',
    'shop.acme.example',
    'SHOP.Acme.Example',
    'nobody.example',
    'Nobody.App.Example.com',
    'under_score.app.example.com',
    'under_score.example',
    'bücher.example',
    'BÜCHER.Example',
    'xn--bcher-kva.example'
  ])('answers the same for %s', async (host) => {
    const resolver = registryTenantResolver({ baseDomain: 'app.example.com' })
    const { gate } = gateOf(
      optionsOf(OBSERVE, { tenantIdResolver: resolver }),
      await seededWithIdn(),
      undefined,
      true
    )
    gate.onModuleInit()
    const controller = new TenantProbeController(gate)
    const res = { setHeader: jest.fn() }

    const resolved = await Promise.resolve(resolver(requestFor(host))).then(
      () => true,
      () => false
    )

    await expect(controller.probe(host, res)).resolves.toEqual({ exists: resolved })
  })
})

describe('what registryTenantResolver answers a guard', () => {
  const REQ = requestFor

  async function bound(
    registry: ITenantRegistry
  ): Promise<{ resolver: ReturnType<typeof registryTenantResolver>; redis: AuthRedisService }> {
    const resolver = registryTenantResolver({ baseDomain: 'app.example.com' })
    const { gate, redis } = gateOf(optionsOf(OBSERVE, { tenantIdResolver: resolver }), registry)
    gate.onModuleInit()
    return { resolver, redis }
  }

  it('answers the tenant id for a known host', async () => {
    const { resolver } = await bound(await seeded())

    await expect(resolver(REQ('acme.app.example.com'))).resolves.toBe('acme-id')
  })

  it('answers auth.tenant_not_found for an unknown host', async () => {
    const { resolver } = await bound(await seeded())

    await expect(resolver(REQ('ghost.app.example.com'))).rejects.toMatchObject({
      response: { error: { code: 'auth.tenant_not_found' } }
    })
  })

  it('answers auth.tenant_registry_unavailable (503) when the registry fails', async () => {
    const registry = await seeded()
    jest.spyOn(registry, 'findByHostLabel').mockRejectedValue(new Error('db down'))
    const { resolver } = await bound(registry)

    const failure = await resolver(REQ('acme.app.example.com')).catch((e: unknown) => e)

    expect(failure).toMatchObject({
      response: { error: { code: 'auth.tenant_registry_unavailable' } }
    })
    expect((failure as AuthException).getStatus()).toBe(503)
  })

  // Scenario: the registry is healthy and Redis is down. Measured: what the caller gets.
  it('answers auth.tenant_registry_unavailable (503) when Redis fails, not a raw error', async () => {
    const { resolver, redis } = await bound(await seeded())
    Object.assign(redis, { get: jest.fn().mockRejectedValue(new Error('redis down')) })

    await expect(resolver(REQ('acme.app.example.com'))).rejects.toMatchObject({
      response: { error: { code: 'auth.tenant_registry_unavailable' } }
    })
  })
})

describe('TenantGateService.assertUsable', () => {
  let warn: jest.SpyInstance
  let info: jest.SpyInstance

  beforeEach(() => {
    warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined)
    info = jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined)
  })

  afterEach(() => {
    warn.mockRestore()
    info.mockRestore()
  })

  it('does nothing in mode off', async () => {
    const tally = new AuthMetricsTally()
    const { gate } = gateOf(optionsOf({}), undefined, tally)

    await gate.assertUsable('ghost')

    expect(tally.snapshot().tenantRefusals.unregistered_observed).toBe(0)
    expect(info).not.toHaveBeenCalled()
  })

  it('lets an active tenant through silently', async () => {
    const tally = new AuthMetricsTally()
    const { gate } = gateOf(optionsOf(OBSERVE), await seeded('active'), tally)

    await gate.assertUsable('acme-id')

    expect(tally.snapshot().tenantRefusals).toEqual({
      unregistered_observed: 0,
      suspended_observed: 0,
      pending_deletion_observed: 0,
      registry_unavailable: 0
    })
    expect(info).not.toHaveBeenCalled()
  })

  it('counts a suspended tenant on every lookup and logs it once per window, still letting it through', async () => {
    const tally = new AuthMetricsTally()
    const { gate } = gateOf(optionsOf(OBSERVE), await seeded('suspended'), tally)

    await expect(gate.assertUsable('acme-id')).resolves.toBeUndefined()
    await gate.assertUsable('acme-id')

    expect(tally.snapshot().tenantRefusals.suspended_observed).toBe(2)
    expect(tally.snapshot().tenantRefusals.unregistered_observed).toBe(0)
    expect(info).toHaveBeenCalledTimes(1)
    expect(info.mock.calls[0]?.[0]).toMatchObject({
      event: 'AUTH_TENANT_UNUSABLE',
      tenantId: 'acme-id',
      reason: 'suspended_observed'
    })
  })

  it('counts a tenant that is pending deletion under its own reason', async () => {
    const tally = new AuthMetricsTally()
    const registry = await seeded('active')
    const { gate } = gateOf(optionsOf(OBSERVE), registry, tally)
    await updated(registry, 'acme-id', {
      status: 'pending_deletion',
      deletionScheduledFor: new Date('2026-03-01T00:00:00Z')
    })

    await gate.assertUsable('acme-id')

    expect(tally.snapshot().tenantRefusals.pending_deletion_observed).toBe(1)
    expect(info.mock.calls[0]?.[0]).toMatchObject({
      event: 'AUTH_TENANT_UNUSABLE',
      reason: 'pending_deletion_observed'
    })
  })

  it('logs again inside one window when the reason a tenant is unusable changes', async () => {
    const registry = await seeded('active')
    const { gate } = gateOf(optionsOf({ mode: 'observe', cacheTtlSeconds: 0 }), registry)
    const events = (): string[] =>
      info.mock.calls.map(([line]) => {
        const { event, reason } = line as { event: string; reason?: string }
        return `${event}:${reason ?? ''}`
      })

    await gate.assertUsable('acme-id')
    await updated(registry, 'acme-id', { status: 'suspended', suspendedAt: new Date() })
    await gate.assertUsable('acme-id')
    await gate.assertUsable('acme-id')
    await updated(registry, 'acme-id', {
      status: 'pending_deletion',
      deletionScheduledFor: new Date('2026-03-01T00:00:00Z')
    })
    await gate.assertUsable('acme-id')

    expect(events()).toEqual([
      'AUTH_TENANT_UNUSABLE:suspended_observed',
      'AUTH_TENANT_UNUSABLE:pending_deletion_observed'
    ])
  })

  it('logs a tenant that goes from unregistered to suspended inside one window', async () => {
    const { registry } = createInMemoryTenantRegistry()
    const { gate } = gateOf(optionsOf({ mode: 'observe', cacheTtlSeconds: 0 }), registry)

    await gate.assertUsable('acme-id')
    await registry.create({
      id: 'acme-id',
      hostLabel: 'acme',
      domains: [],
      displayName: 'Acme',
      status: 'suspended',
      createdAt: new Date('2026-01-01T00:00:00Z'),
      suspendedAt: new Date('2026-02-01T00:00:00Z'),
      deletionScheduledFor: null,
      metadata: {}
    })
    await gate.assertUsable('acme-id')

    expect(info.mock.calls.map(([line]) => (line as { event: string }).event)).toEqual([
      'AUTH_TENANT_UNREGISTERED',
      'AUTH_TENANT_UNUSABLE'
    ])
  })

  it('counts a lookup once when only the once-per-window write fails', async () => {
    const tally = new AuthMetricsTally()
    const { gate, redis } = gateOf(optionsOf(OBSERVE), await seeded(), tally)
    const fill = redis.setIfAbsent.bind(redis)
    // Only the once-per-window marker fails; the cache fill that reads the registry still works.
    Object.assign(redis, {
      setIfAbsent: jest.fn((key: string, value: string, ttl: number) =>
        /^tn:(unreg|suspended_observed|pending_deletion_observed):/u.test(key)
          ? Promise.reject(new Error('redis down'))
          : fill(key, value, ttl)
      )
    })

    await expect(gate.assertUsable('ghost')).resolves.toBeUndefined()
    await expect(gate.assertUsable('acme-id')).resolves.toBeUndefined()

    const counts = tally.snapshot().tenantRefusals
    expect(counts.unregistered_observed).toBe(1)
    expect(counts.suspended_observed).toBe(1)
    expect(counts.registry_unavailable).toBe(0)
    expect(warn.mock.calls.map(([line]) => (line as { operation: string }).operation)).toEqual([
      'tenant_registry_observe',
      'tenant_registry_observe'
    ])
  })

  it('counts every unregistered lookup and logs once per window', async () => {
    const tally = new AuthMetricsTally()
    const { gate } = gateOf(optionsOf(OBSERVE), await seeded(), tally)

    await gate.assertUsable('ghost'.repeat(60))
    await gate.assertUsable('ghost'.repeat(60))

    expect(tally.snapshot().tenantRefusals.unregistered_observed).toBe(2)
    expect(info).toHaveBeenCalledTimes(1)
    const logged = info.mock.calls[0]?.[0] as { event: string; tenantId: string }
    expect(logged.event).toBe('AUTH_TENANT_UNREGISTERED')
    expect(logged.tenantId).toHaveLength(128)
  })

  it.each([
    [30, 30],
    [0, 1]
  ])('opens the once-per-window mark for %s ttl seconds as %s', async (ttl, expected) => {
    const { gate, redis } = gateOf(
      optionsOf({ mode: 'observe', cacheTtlSeconds: ttl }),
      await seeded()
    )

    await gate.assertUsable('ghost')

    expect(redis.setIfAbsent).toHaveBeenCalledWith(
      expect.stringMatching(/^tn:unreg:/u),
      '1',
      expected
    )
  })

  it('works without a tally and with a cache ttl of 0', async () => {
    const { gate } = gateOf(optionsOf({ mode: 'observe', cacheTtlSeconds: 0 }), await seeded())

    await expect(gate.assertUsable('ghost')).resolves.toBeUndefined()
    expect(info).toHaveBeenCalledTimes(1)
  })

  it('logs a registry failure and lets the flow go on', async () => {
    const registry = await seeded()
    jest.spyOn(registry, 'findById').mockRejectedValue(new Error('db down'))
    const { gate } = gateOf(optionsOf(OBSERVE), registry)

    await expect(gate.assertUsable('acme-id')).resolves.toBeUndefined()

    const logged = warn.mock.calls[0]?.[0] as { event: string; operation: string }
    expect(logged).toMatchObject({
      event: 'AUTH_STORE_DEGRADED',
      operation: 'tenant_registry_observe'
    })
  })
})

describe('TenantGateService.remember', () => {
  it('writes the id entry first and then the label and the domain of the tenant it is given', async () => {
    const registry = await seeded('active')
    const { gate, redis } = gateOf(optionsOf(OBSERVE), registry)
    const row = await registry.findById('acme-id')

    await gate.remember(row!)

    expect(jest.mocked(redis.eval)).toHaveBeenCalledTimes(1)
    expect(jest.mocked(redis.eval).mock.calls[0]?.[2]?.[2]).toBe('30')
    expect(jest.mocked(redis.set)).toHaveBeenCalledTimes(2)
    expect(jest.mocked(redis.set).mock.calls.map((call) => call[2])).toEqual([30, 30])
  })

  it('overwrites the id entry whatever it holds when the tenant was just created', async () => {
    const registry = await seeded('active')
    const { gate, redis } = gateOf(optionsOf(OBSERVE), registry)
    const row = await registry.findById('acme-id')

    await gate.remember(row!, true)

    expect(redis.eval).not.toHaveBeenCalled()
    expect(jest.mocked(redis.set)).toHaveBeenCalledTimes(3)
  })

  it('does nothing in mode off, where no cache is kept', async () => {
    const { gate, redis } = gateOf(optionsOf({}), undefined)
    const row = await (await seeded('active')).findById('acme-id')

    await expect(gate.remember(row!)).resolves.toBeUndefined()
    expect(redis.set).not.toHaveBeenCalled()
    expect(redis.eval).not.toHaveBeenCalled()
  })
})

describe('TenantGateService — deletion due', () => {
  async function pending(at: Date): Promise<ITenantRegistry> {
    const registry = await seeded('active')
    await updated(registry, 'acme-id', { status: 'pending_deletion', deletionScheduledFor: at })
    return registry
  }

  const reports = (): { hooks: IAuthHooks; actions: string[] } => {
    const actions: string[] = []
    return {
      actions,
      hooks: { onAdminAction: (event) => void actions.push(event.action) }
    }
  }

  // Scenario: both lookups see a pending row whose instant has passed. Expected: one report between
  // them, from either path.
  it('reports from assertUsable and from resolveHost, once in all', async () => {
    const { hooks, actions } = reports()
    const { gate } = gateOf(
      optionsOf(OBSERVE),
      await pending(new Date(Date.now() - 1000)),
      undefined,
      false,
      hooks
    )

    await gate.assertUsable('acme-id')
    await gate.resolveHost('acme.app.example.com', 'app.example.com')
    await gate.assertUsable('acme-id')

    expect(actions).toEqual(['auth.tenant.deletion_due'])
  })

  it('reports from resolveHost alone', async () => {
    const { hooks, actions } = reports()
    const { gate } = gateOf(
      optionsOf(OBSERVE),
      await pending(new Date(Date.now() - 1000)),
      undefined,
      false,
      hooks
    )

    await gate.resolveHost('acme.app.example.com', 'app.example.com')

    expect(actions).toEqual(['auth.tenant.deletion_due'])
  })

  it('does not report an instant still ahead', async () => {
    const { hooks, actions } = reports()
    const { gate } = gateOf(
      optionsOf(OBSERVE),
      await pending(new Date(Date.now() + 86_400_000)),
      undefined,
      false,
      hooks
    )

    await gate.assertUsable('acme-id')

    expect(actions).toEqual([])
  })

  it('forgets a reported instant, so the same instant reports again', async () => {
    const { hooks, actions } = reports()
    const at = new Date(Date.now() - 1000)
    const { gate } = gateOf(optionsOf(OBSERVE), await pending(at), undefined, false, hooks)
    await gate.assertUsable('acme-id')

    await gate.forgetDeletionDue('acme-id', at)
    await gate.assertUsable('acme-id')

    expect(actions).toHaveLength(2)
  })

  it('forgets nothing when no registry is bound', async () => {
    const { gate, redis } = gateOf(optionsOf({}), undefined)

    await expect(gate.forgetDeletionDue('acme-id', new Date())).resolves.toBeUndefined()

    expect(redis.del).not.toHaveBeenCalled()
  })

  it('turns a store failure while forgetting into auth.tenant_registry_unavailable', async () => {
    const { gate, redis } = gateOf(optionsOf(OBSERVE), await seeded())
    jest.mocked(redis.del).mockRejectedValueOnce(new Error('redis down'))

    await expect(gate.forgetDeletionDue('acme-id', new Date())).rejects.toMatchObject({
      response: { error: { code: 'auth.tenant_registry_unavailable' } }
    })
  })
})
