/**
 * @fileoverview `TenantAdminService` writes booted through the two real modules: with the registry off the
 * write touches no cache, and in observe mode a created tenant replaces a cached "absent" so the gate finds it.
 *
 * @layer Test
 */

/// <reference path="../../test/e2e/ioredis-mock.d.ts" />

import RedisMock from 'ioredis-mock'
import { Test, type TestingModule } from '@nestjs/testing'

import {
  BYMAX_AUTH_EMAIL_PROVIDER,
  BYMAX_AUTH_HOOKS,
  BYMAX_AUTH_REDIS_CLIENT,
  BYMAX_AUTH_TENANT_REGISTRY,
  BYMAX_AUTH_USER_REPOSITORY,
  BymaxAuthModule,
  TenantGateService
} from '@bymax-one/nest-auth'
import { createInMemoryTenantRegistry } from '@bymax-one/nest-auth/testing'

import type { TenantsMode } from '../server/interfaces/tenants-options.interface'
import { completeEmailProvider } from '../server/__tests__/complete-email-provider'

import { BymaxAuthAdminModule } from './bymax-auth-admin.module'
import { TenantAdminService } from './tenant-admin.service'

const PLATFORM = { plane: 'platform', userId: 'p1', role: 'SUPER' } as const
const NEW_TENANT = { id: 'acme-id', displayName: 'Acme', hostLabel: 'acme' }
const BASE_DOMAIN = 'app.example.com'
const HOST = `acme.${BASE_DOMAIN}`

/** Boots the real main module and the admin module over one in-memory registry and one Redis mock. */
async function boot(
  mode: TenantsMode,
  redis: InstanceType<typeof RedisMock>
): Promise<{ module: TestingModule; service: TenantAdminService }> {
  const { registry } = createInMemoryTenantRegistry()
  const auth = BymaxAuthModule.registerAsync({
    useFactory: () => ({
      jwt: { secret: 'xY9!kL2@mN5#pQ8$rS1%tU4^vW7&zA0B' },
      roles: { hierarchy: { ADMIN: ['MEMBER'], MEMBER: [] } },
      rateLimit: { enabled: false },
      ...(mode === 'observe' ? { tenants: { mode: 'observe' } } : {})
    }),
    extraProviders: [
      { provide: BYMAX_AUTH_REDIS_CLIENT, useValue: redis },
      { provide: BYMAX_AUTH_USER_REPOSITORY, useValue: {} },
      { provide: BYMAX_AUTH_EMAIL_PROVIDER, useValue: completeEmailProvider() },
      { provide: BYMAX_AUTH_TENANT_REGISTRY, useValue: registry },
      { provide: BYMAX_AUTH_HOOKS, useValue: { onAdminAction: () => undefined } }
    ]
  })
  const module = await Test.createTestingModule({
    imports: [auth, BymaxAuthAdminModule.forRoot({ auth })]
  }).compile()
  return { module, service: module.get(TenantAdminService) }
}

describe('TenantAdminService writes — booted through the real modules', () => {
  // Scenario: tenants.mode is off. Expected: a create succeeds and nothing is written to Redis.
  it('writes in mode off and touches no cache', async () => {
    const redis = new RedisMock()
    const { module, service } = await boot('off', redis)

    await expect(service.createTenant(NEW_TENANT, PLATFORM)).resolves.toMatchObject({ version: 1 })

    await expect(redis.keys('*')).resolves.toEqual([])
    await module.close()
  })

  // Scenario: observe mode, the host was looked up before the tenant existed, so "absent" is cached.
  // Expected: after the create the next gate lookup finds the tenant.
  it('replaces a cached "absent" in observe mode so the next lookup finds the tenant', async () => {
    const redis = new RedisMock()
    const { module, service } = await boot('observe', redis)
    const gate = module.get(TenantGateService)

    await expect(gate.resolveHost(HOST, BASE_DOMAIN)).resolves.toBeNull()
    await expect(redis.keys('*')).resolves.not.toEqual([])

    await service.createTenant(NEW_TENANT, PLATFORM)

    await expect(gate.resolveHost(HOST, BASE_DOMAIN)).resolves.toMatchObject({ id: 'acme-id' })
    await module.close()
  })
})
