/**
 * @fileoverview A tenant id that is not a string never reaches the cache or the registry.
 *
 * A host resolver that reads a header can hand back `undefined` behind a type assertion. A registry
 * that drops an undefined filter would answer some other row for it, so the id is refused before
 * any read.
 *
 * @layer Test
 */

import { Logger } from '@nestjs/common'

import { stubOf } from '../__tests__/stub-of'
import { resolveOptions, type ResolvedOptions } from '../config/resolved-options'
import { AUTH_ERROR_CODES } from '../errors/auth-error-codes'
import { AuthException } from '../errors/auth-exception'
import type { AuthTenant, ITenantRegistry } from '../interfaces/tenant-registry.interface'
import { AuthMetricsTally } from '../observability/auth-metrics-tally'
import type { RegisteredControllers } from '../openapi/auth-openapi-fragment'
import type { AuthRedisService } from '../redis/auth-redis.service'
import { TenantGateService } from './tenant-gate.service'
import { TenantRegistryCache } from './tenant-registry-cache'

const ROW: AuthTenant = {
  id: 'acme-id',
  hostLabel: 'acme',
  domains: [],
  displayName: 'Acme',
  status: 'active',
  createdAt: new Date('2026-01-01T00:00:00Z'),
  suspendedAt: null,
  deletionScheduledFor: null,
  metadata: {},
  version: 1
}

/** A registry that drops an undefined filter, so every lookup finds the one active row. */
function lenientRegistry(): jest.Mocked<ITenantRegistry> {
  return stubOf<jest.Mocked<ITenantRegistry>>({
    findById: jest.fn((_id: string) => Promise.resolve<AuthTenant | null>(ROW)),
    findByHostLabel: jest.fn((_label: string) => Promise.resolve<AuthTenant | null>(ROW)),
    findByDomain: jest.fn((_domain: string) => Promise.resolve<AuthTenant | null>(ROW))
  })
}

function fakeRedis(): AuthRedisService {
  return stubOf<AuthRedisService>({
    get: jest.fn(() => Promise.resolve(null)),
    setIfAbsent: jest.fn(() => Promise.resolve(true)),
    set: jest.fn(() => Promise.resolve()),
    eval: jest.fn(() => Promise.resolve(1))
  })
}

function optionsOf(mode: 'observe', cacheTtlSeconds: number): ResolvedOptions {
  const given = {
    jwt: { secret: 'aB3$kL9#mN2@pQ7!rT5&vX8*zC4^wE6%yH1' },
    roles: { hierarchy: { ADMIN: ['MEMBER'], MEMBER: [] } },
    rateLimit: { clientIpSource: 'peer' as const },
    tenants: { mode, cacheTtlSeconds }
  }
  return Reflect.apply(resolveOptions, undefined, [given]) as ResolvedOptions
}

describe.each([0, 30])('a tenant id that is not a string, with the cache at %i seconds', (ttl) => {
  it('is refused by the cache as an unavailable registry before any read', async () => {
    const registry = lenientRegistry()
    const redis = fakeRedis()
    const cache = new TenantRegistryCache(registry, redis, ttl)

    const error = await Reflect.apply(cache.findById, cache, [undefined]).then(
      () => null,
      (e: unknown) => e
    )

    expect(error).toBeInstanceOf(AuthException)
    expect((error as AuthException).getStatus()).toBe(503)
    expect(((error as AuthException).getResponse() as { error: { code: string } }).error.code).toBe(
      AUTH_ERROR_CODES.TENANT_REGISTRY_UNAVAILABLE
    )
    expect(registry.findById).not.toHaveBeenCalled()
    expect(redis.get).not.toHaveBeenCalled()
  })

  it('lets the request go on in observe and counts it as registry_unavailable', async () => {
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined)
    const registry = lenientRegistry()
    const tally = new AuthMetricsTally()
    const mounted = stubOf<RegisteredControllers>({ tenantProbe: false })
    const gate = new TenantGateService(
      optionsOf('observe', ttl),
      fakeRedis(),
      mounted,
      registry,
      tally
    )

    await expect(Reflect.apply(gate.assertUsable, gate, [undefined])).resolves.toBeUndefined()

    expect(tally.snapshot().tenantRefusals.registry_unavailable).toBe(1)
    expect(registry.findById).not.toHaveBeenCalled()
    jest.restoreAllMocks()
  })
})
