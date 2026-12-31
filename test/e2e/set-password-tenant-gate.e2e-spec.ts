/**
 * @fileoverview `POST /password/set` meets the tenant gate where every authenticated route does: at
 * the access-token guard, through the real gate and a real registry. That holds with
 * `enforceTenantBinding` on, as this spec sets it; without that option the guard does not ask the gate.
 *
 * The registry holds the caller's tenant as suspended and the module runs in `observe`, so the
 * request goes on and the one thing that shows the gate was asked is the counted refusal. A route
 * whose guard did not ask the gate would leave the count where it was.
 */

import type { INestApplication } from '@nestjs/common'
import request from 'supertest'

import { BYMAX_AUTH_TENANT_REGISTRY } from '../../src/server/bymax-auth.constants'
import { AuthMetricsTally } from '../../src/server/observability/auth-metrics-tally'
import { createInMemoryTenantRegistry } from '../../src/testing/in-memory-tenant-registry'
import { bootstrapTestApp } from './setup'

const TENANT = 'tenant-1'

describe('set password and the tenant gate (E2E)', () => {
  let app: INestApplication
  let userRepo: Awaited<ReturnType<typeof bootstrapTestApp>>['repo']

  beforeEach(async () => {
    const { registry } = createInMemoryTenantRegistry()
    await registry.create({
      id: TENANT,
      hostLabel: 'acme',
      domains: [],
      displayName: 'Acme',
      status: 'suspended',
      createdAt: new Date('2026-01-01T00:00:00Z'),
      suspendedAt: new Date('2026-02-01T00:00:00Z'),
      deletionScheduledFor: null,
      metadata: {}
    })
    const boot = await bootstrapTestApp(
      { tenants: { mode: 'observe' }, enforceTenantBinding: true, tenantIdResolver: () => TENANT },
      {
        controllers: { auth: true, passwordReset: true },
        extraModuleProviders: [{ provide: BYMAX_AUTH_TENANT_REGISTRY, useValue: registry }]
      }
    )
    app = boot.app
    userRepo = boot.repo
  })

  afterEach(async () => {
    await app?.close()
  })

  // Scenario: a signed-in caller without a password sets one while the registry holds the tenant
  // as suspended. Expected: 204 in `observe`, and exactly one refusal counted for the call.
  it('asks the tenant gate once for the caller of the route', async () => {
    const registered = await request(app.getHttpServer()).post('/register').send({
      email: 'gate@example.com',
      password: 'Throwaway-Password-1',
      name: 'Gate'
    })
    const body = registered.body as {
      accessToken: string
      refreshToken: string
      user: { id: string }
    }
    const row = userRepo.users.get(body.user.id)!
    userRepo.users.set(body.user.id, { ...row, passwordHash: null })
    const tally = app.get(AuthMetricsTally, { strict: false })
    const before = tally.snapshot().tenantRefusals.suspended_observed

    const res = await request(app.getHttpServer())
      .post('/password/set')
      .set('Authorization', `Bearer ${body.accessToken}`)
      .send({ newPassword: 'Gate-Flow-Passphrase-1', refreshToken: body.refreshToken })

    expect(res.status).toBe(204)
    expect(tally.snapshot().tenantRefusals.suspended_observed - before).toBe(1)
  })
})
