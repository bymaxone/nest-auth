/**
 * @fileoverview The guards a host feature module instantiates are given the tenant gate the auth
 * module builds: a guard declared in a module of the host, which only imports the auth module,
 * reaches the same gate, and a suspended tenant is counted through it.
 *
 * @layer Test
 */

import { Logger, Module } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import type { TestingModule } from '@nestjs/testing'

import { createInMemoryTenantRegistry } from '../../testing/in-memory-tenant-registry'
import {
  BYMAX_AUTH_API_KEY_REPOSITORY,
  BYMAX_AUTH_REDIS_CLIENT,
  BYMAX_AUTH_TENANT_REGISTRY,
  BYMAX_AUTH_USER_REPOSITORY
} from '../bymax-auth.constants'
import { BymaxAuthModule } from '../bymax-auth.module'
import { AuthMetricsTally } from '../observability/auth-metrics-tally'
import { TenantGateService } from '../services/tenant-gate.service'
import { registryTenantResolver } from '../utils/registry-tenant-resolver'
import { ApiKeyGuard } from './api-key.guard'
import { JwtAuthGuard } from './jwt-auth.guard'
import { OptionalAuthGuard } from './optional-auth.guard'

/** A registry holding one suspended tenant. */
async function suspendedRegistry() {
  const { registry } = createInMemoryTenantRegistry()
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
  return registry
}

async function boot(): Promise<TestingModule> {
  const registry = await suspendedRegistry()
  const options = {
    jwt: { secret: 'xY9!kL2@mN5#pQ8$rS1%tU4^vW7&zA0B' },
    roles: { hierarchy: { ADMIN: ['MEMBER'], MEMBER: [] } },
    rateLimit: { clientIpSource: 'peer' as const },
    tenants: { mode: 'observe' as const },
    enforceTenantBinding: true,
    tenantIdResolver: registryTenantResolver({ baseDomain: 'app.example.com' }),
    apiKeys: { enabled: true, scopes: ['reports:read'], pepper: 'Qw3#eR6$tY9&uI2*oP5!aS8@dF1%gH4^' }
  }
  const auth = BymaxAuthModule.registerAsync({
    useFactory: () => options as never,
    extraProviders: [
      {
        provide: BYMAX_AUTH_REDIS_CLIENT,
        useValue: {
          ping: jest.fn().mockResolvedValue('PONG'),
          get: jest.fn().mockResolvedValue(null),
          set: jest.fn().mockResolvedValue('OK'),
          eval: jest.fn().mockResolvedValue(1)
        }
      },
      {
        provide: BYMAX_AUTH_USER_REPOSITORY,
        useValue: { findById: jest.fn().mockResolvedValue(null) }
      },
      { provide: BYMAX_AUTH_API_KEY_REPOSITORY, useValue: {} },
      { provide: BYMAX_AUTH_TENANT_REGISTRY, useValue: registry }
    ] as never
  })

  @Module({ imports: [auth], providers: [JwtAuthGuard, OptionalAuthGuard, ApiKeyGuard] })
  class Feature {}
  @Module({ imports: [Feature] })
  class Host {}

  const app = await Test.createTestingModule({ imports: [Host] }).compile()
  await app.init()
  return app
}

describe('the guards of a host feature module', () => {
  beforeEach(() => {
    jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined)
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined)
  })

  it('hold the gate of the auth module, and count a suspended tenant through it', async () => {
    const app = await boot()
    const gate = app.get(TenantGateService, { strict: false })
    const tally = app.get(AuthMetricsTally, { strict: false })

    for (const Guard of [JwtAuthGuard, OptionalAuthGuard, ApiKeyGuard]) {
      const guard = app.get(Guard, { strict: false })
      expect(Reflect.get(guard, 'tenantGate')).toBe(gate)
    }
    await gate.assertUsable('acme-id')
    expect(tally.snapshot().tenantRefusals.suspended_observed).toBe(1)
  })
})
