/**
 * @fileoverview `GET tenants/probe` over real HTTP: a public answer that says whether a tenant owns a
 * host, and a 503 that is never cached when the registry cannot answer.
 *
 * @layer Test
 */

import type { INestApplication } from '@nestjs/common'
import request from 'supertest'

import { BYMAX_AUTH_TENANT_REGISTRY } from '../../src/server/bymax-auth.constants'
import { registryTenantResolver } from '../../src/server/utils/registry-tenant-resolver'
import type { ITenantRegistry } from '../../src/server/interfaces/tenant-registry.interface'
import { createInMemoryTenantRegistry } from '../../src/testing/in-memory-tenant-registry'
import type { BootstrappedTestApp } from './setup'
import { bootstrapTestApp } from './setup'

/** Boots the application with the probe mounted over the given registry. */
function bootWith(registry: ITenantRegistry): Promise<BootstrappedTestApp> {
  return bootstrapTestApp(
    {
      tenants: { mode: 'observe' },
      tenantIdResolver: registryTenantResolver({ baseDomain: 'app.example.com' })
    },
    {
      controllers: { auth: true, tenantProbe: true },
      extraModuleProviders: [{ provide: BYMAX_AUTH_TENANT_REGISTRY, useValue: registry }]
    }
  )
}

describe('tenant probe (E2E)', () => {
  let boot: BootstrappedTestApp | undefined

  afterEach(async () => {
    await boot?.app.close()
    boot = undefined
  })

  // Scenario: a host that a tenant owns and one that nobody owns. Expected: 200 with `exists` true and
  // false, both cacheable, because the answer is the same for every caller.
  it('answers whether a tenant owns the host, with a cacheable answer', async () => {
    const { registry } = createInMemoryTenantRegistry()
    await registry.create?.({
      id: 'shop-id',
      hostLabel: null,
      domains: ['shop.example.com'],
      displayName: 'Shop',
      status: 'active',
      createdAt: new Date('2026-01-02T00:00:00Z'),
      suspendedAt: null,
      deletionScheduledFor: null,
      metadata: {}
    })
    boot = await bootWith(registry)

    const owned = await request(boot.app.getHttpServer())
      .get('/tenants/probe')
      .query({ host: 'shop.example.com' })
      .expect(200)
    const free = await request(boot.app.getHttpServer())
      .get('/tenants/probe')
      .query({ host: 'free.example.com' })
      .expect(200)

    expect(owned.body).toEqual({ exists: true })
    expect(free.body).toEqual({ exists: false })
    expect(owned.headers['cache-control']).toBe('public, max-age=60')
  })

  // Scenario: the registry cannot answer. Expected: 503 `auth.tenant_registry_unavailable` with
  // `no-store`, so a shared cache never keeps the failure as an answer.
  it('answers 503 and never caches it when the registry fails', async () => {
    const { registry } = createInMemoryTenantRegistry()
    const down = async (): Promise<never> => {
      throw new Error('registry down')
    }
    boot = await bootWith({
      ...registry,
      findById: down,
      findByHostLabel: down,
      findByDomain: down
    })

    const res = await request(boot.app.getHttpServer())
      .get('/tenants/probe')
      .query({ host: 'shop.example.com' })
      .expect(503)

    expect(res.headers['cache-control']).toBe('no-store')
    expect(res.body).toMatchObject({ error: { code: 'auth.tenant_registry_unavailable' } })
  })

  // Scenario: the probe is sent with a session cookie and an Authorization header. Expected: the
  // answer is the same public one and sets no cookie, so a caller's credentials change nothing.
  it('sets no cookie and ignores the credentials of the caller', async () => {
    const { registry } = createInMemoryTenantRegistry()
    boot = await bootWith(registry)

    const res = await request(boot.app.getHttpServer())
      .get('/tenants/probe')
      .query({ host: 'free.example.com' })
      .set('Cookie', 'access_token=session-value; refresh_token=refresh-value')
      .set('Authorization', 'Bearer not-a-real-token')
      .expect(200)

    expect(res.body).toEqual({ exists: false })
    expect(res.headers['set-cookie']).toBeUndefined()
  })
})

describe('observe with a registry that throws (E2E)', () => {
  let app: INestApplication | undefined

  afterEach(async () => {
    await app?.close()
    app = undefined
  })

  // Scenario: `observe`, a host-supplied resolver and a registry that fails on every lookup.
  // Expected: the sign-in is answered by the route's own rules (401 for a wrong password), never by
  // a tenant code, because `observe` lets the flow go on.
  it('answers POST /login without a tenant code', async () => {
    const { registry } = createInMemoryTenantRegistry()
    const down = async (): Promise<never> => {
      throw new Error('registry down')
    }
    const boot = await bootstrapTestApp(
      { tenants: { mode: 'observe' }, tenantIdResolver: () => 'tenant-1' },
      {
        controllers: { auth: true },
        extraModuleProviders: [
          {
            provide: BYMAX_AUTH_TENANT_REGISTRY,
            useValue: { ...registry, findById: down, findByHostLabel: down, findByDomain: down }
          }
        ]
      }
    )
    app = boot.app

    const res = await request(app.getHttpServer())
      .post('/login')
      .send({ email: 'nobody@example.com', password: 'Wrong-Password-1' })

    expect(res.status).toBe(401)
    expect(res.body).toMatchObject({ error: { code: 'auth.invalid_credentials' } })
  })
})
