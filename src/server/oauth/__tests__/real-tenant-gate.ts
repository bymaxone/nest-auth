/**
 * @fileoverview A real `TenantGateService` over an in-memory registry, for the OAuth specs that check
 * what the gate does at a site rather than that a call was made.
 *
 * @layer Test
 */

import type { TenantStatus as SharedTenantStatus } from '../../../shared/constants/tenant-statuses'
import { createInMemoryTenantRegistry } from '../../../testing/in-memory-tenant-registry'
import { stubOf } from '../../__tests__/stub-of'
import type { ResolvedOptions } from '../../config/resolved-options'
import type { ITenantRegistry } from '../../interfaces/tenant-registry.interface'
import { AuthMetricsTally } from '../../observability/auth-metrics-tally'
import type { RegisteredControllers } from '../../openapi/auth-openapi-fragment'
import type { AuthRedisService } from '../../redis/auth-redis.service'
import { TenantGateService } from '../../services/tenant-gate.service'
import { registryTenantResolver } from '../../utils/registry-tenant-resolver'

/** The domain tenant host labels live under in these specs. */
export const BASE_DOMAIN = 'app.example.com'

/** The tenant the registry holds. */
export const TENANT_ID = 'tenant-1'

/** What a spec can do to the tenant the registry holds. */
export type TenantStatus = SharedTenantStatus

/** The gate, the tally it counts into, and the registry behind it. */
export interface RealGate {
  readonly gate: TenantGateService
  readonly tally: AuthMetricsTally
  readonly registry: ITenantRegistry
}

/** A Redis double that holds what the gate writes in memory. */
export function memoryRedis(): AuthRedisService {
  const store = new Map<string, string>()
  return stubOf<AuthRedisService>({
    get: jest.fn((key: string) => Promise.resolve(store.get(key) ?? null)),
    setIfAbsent: jest.fn((key: string, value: string) => {
      if (store.has(key)) return Promise.resolve(false)
      store.set(key, value)
      return Promise.resolve(true)
    }),
    set: jest.fn((key: string, value: string) => {
      store.set(key, value)
      return Promise.resolve()
    }),
    eval: jest.fn(() => Promise.resolve(1))
  })
}

/** The options both the gate and the service under test read. */
export function gateOptions(
  mode: 'observe' | 'enforce',
  bound: boolean
): Pick<ResolvedOptions, 'tenants' | 'tenantIdResolver'> {
  return {
    tenants: stubOf<ResolvedOptions['tenants']>({
      mode,
      cacheTtlSeconds: 0,
      reservedLabels: ['www']
    }),
    ...(bound ? { tenantIdResolver: registryTenantResolver({ baseDomain: BASE_DOMAIN }) } : {})
  }
}

/**
 * Builds a gate that reads the registry `registry` (or one holding `acme` as {@link TENANT_ID}), and binds
 * the resolver the options carry, as module start-up does.
 *
 * @param options - The result of {@link gateOptions}, which the service under test also reads.
 * @param status - The status the seeded tenant holds.
 * @param registry - A registry to use instead of the seeded one.
 * @param redis - A Redis double to use instead of {@link memoryRedis}.
 */
export async function realGate(
  options: Pick<ResolvedOptions, 'tenants' | 'tenantIdResolver'>,
  status: TenantStatus = 'active',
  registry?: ITenantRegistry,
  redis: AuthRedisService = memoryRedis()
): Promise<RealGate> {
  const memory = createInMemoryTenantRegistry().registry
  const held = registry ?? memory
  if (registry === undefined) {
    await memory.create({
      id: TENANT_ID,
      hostLabel: 'acme',
      domains: ['login.customer.example'],
      displayName: 'Acme',
      status,
      createdAt: new Date('2026-01-01T00:00:00Z'),
      suspendedAt: status === 'suspended' ? new Date('2026-02-01T00:00:00Z') : null,
      deletionScheduledFor: status === 'pending_deletion' ? new Date('2099-01-01T00:00:00Z') : null,
      metadata: {}
    })
  }
  const tally = new AuthMetricsTally()
  const mounted = stubOf<RegisteredControllers>({ tenantProbe: false })
  const gate = new TenantGateService(stubOf<ResolvedOptions>(options), redis, mounted, held, tally)
  gate.onModuleInit()
  return { gate, tally, registry: held }
}

/** A registry whose every read fails, as an outage does. */
export async function brokenRegistry(): Promise<ITenantRegistry> {
  const { registry } = createInMemoryTenantRegistry()
  return stubOf<ITenantRegistry>({
    ...registry,
    findById: jest.fn(() => Promise.reject(new Error('db down'))),
    findByHostLabel: jest.fn(() => Promise.reject(new Error('db down'))),
    findByDomain: jest.fn(() => Promise.reject(new Error('db down')))
  })
}
