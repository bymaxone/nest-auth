/**
 * @fileoverview The fixtures the tenant gate specs share: options, a fake Redis, a seeded registry and a gate over them.
 *
 * @layer Test
 */

import { createInMemoryTenantRegistry } from '../../../testing/in-memory-tenant-registry'
import { stubOf } from '../../__tests__/stub-of'
import type { ResolvedOptions } from '../../config/resolved-options'
import { resolveOptions } from '../../config/resolved-options'
import type { ITenantRegistry } from '../../interfaces/tenant-registry.interface'
import type { TenantResolverRequest } from '../../interfaces/tenant-resolver-request.interface'
import type { AuthMetricsTally } from '../../observability/auth-metrics-tally'
import type { RegisteredControllers } from '../../openapi/auth-openapi-fragment'
import type { AuthRedisService } from '../../redis/auth-redis.service'
import { TenantGateService } from '../tenant-gate.service'

export function optionsOf(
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

export function fakeRedis(): { redis: AuthRedisService; gets: string[] } {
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
    eval: jest.fn((_script: string, keys: string[], args: string[]) => {
      store.set(keys[0] ?? '', args[0] ?? '')
      return Promise.resolve(1)
    })
  })
  return { redis, gets }
}

export async function seeded(
  status: 'active' | 'suspended' | 'pending_deletion' = 'suspended'
): Promise<ITenantRegistry> {
  const { registry } = createInMemoryTenantRegistry()
  await registry.create({
    id: 'acme-id',
    hostLabel: 'acme',
    domains: ['shop.acme.example'],
    displayName: 'Acme',
    status,
    createdAt: new Date('2026-01-01T00:00:00Z'),
    suspendedAt: status === 'suspended' ? new Date('2026-02-01T00:00:00Z') : null,
    deletionScheduledFor: status === 'pending_deletion' ? new Date('2026-03-01T00:00:00Z') : null,
    metadata: {}
  })
  return registry
}

export function gateOf(
  options: ResolvedOptions,
  registry: ITenantRegistry | undefined,
  tally?: AuthMetricsTally,
  probe = false
): { gate: TenantGateService; gets: string[]; redis: AuthRedisService } {
  const { redis, gets } = fakeRedis()
  // The probe flag travels in the controllers record the module provides, never in the options.
  const mounted = stubOf<RegisteredControllers>({ tenantProbe: probe })
  return { gate: new TenantGateService(options, redis, mounted, registry, tally), gets, redis }
}

/** What a resolver reads from a request: the host, with the rest of the shape empty. */
export function requestFor(hostname: string): TenantResolverRequest {
  return { headers: {}, url: '/', hostname }
}

export const OBSERVE = { mode: 'observe', cacheTtlSeconds: 30 }
