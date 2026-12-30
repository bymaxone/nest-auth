/**
 * @fileoverview The module hands the OAuth service the tenant gate it builds: a handoff for a suspended tenant
 * reaches that gate and is counted in the module's own tally, so a gate passed as `null` by mistake cannot go
 * unnoticed.
 *
 * @layer Test
 */

import { Logger, Module } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import type { Request } from 'express'

import { partial } from './__tests__/partial'
import { OAuthService } from './oauth.service'
import { AuthException } from '../errors/auth-exception'
import { sha256 } from '../crypto/secure-token'
import { createInMemoryTenantRegistry } from '../../testing/in-memory-tenant-registry'
import {
  BYMAX_AUTH_REDIS_CLIENT,
  BYMAX_AUTH_TENANT_REGISTRY,
  BYMAX_AUTH_USER_REPOSITORY
} from '../bymax-auth.constants'
import { BymaxAuthModule } from '../bymax-auth.module'
import { AuthMetricsTally } from '../observability/auth-metrics-tally'
import { TenantGateService } from '../services/tenant-gate.service'
import { registryTenantResolver } from '../utils/registry-tenant-resolver'

const STATE = 's'.repeat(64)
const ORIGIN = 'https://acme.app.example.com'

const RECORD = JSON.stringify({
  v: 1,
  userId: 'user-1',
  tenantId: 'acme-id',
  provider: 'google',
  originHost: ORIGIN,
  stateHash: sha256(STATE),
  epoch: 3,
  created: false,
  oauthLogin: { linkedBySubject: true, emailClaimed: true }
})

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

/** A Redis client that answers the state script with a stored record and everything else with success. */
function redisProvider() {
  return {
    provide: BYMAX_AUTH_REDIS_CLIENT,
    useValue: {
      ping: jest.fn().mockResolvedValue('PONG'),
      get: jest.fn().mockResolvedValue(null),
      set: jest.fn().mockResolvedValue('OK'),
      eval: jest.fn((script: string) =>
        Promise.resolve(script.includes("redis.call('GET'") ? RECORD : 1)
      )
    }
  }
}

async function boot() {
  const registry = await suspendedRegistry()
  const redis = redisProvider()
  const options = {
    jwt: { secret: 'xY9!kL2@mN5#pQ8$rS1%tU4^vW7&zA0B' },
    roles: { hierarchy: { ADMIN: ['MEMBER'], MEMBER: [] } },
    rateLimit: { clientIpSource: 'peer' as const },
    tenants: { mode: 'observe' as const },
    tenantIdResolver: registryTenantResolver({ baseDomain: 'app.example.com' }),
    oauth: {
      google: {
        clientId: 'id',
        clientSecret: 'secret',
        callbackUrl: 'https://auth.example.com/auth/oauth/google/callback'
      },
      centralCallback: { enabled: true }
    }
  }
  @Module({
    imports: [
      BymaxAuthModule.registerAsync({
        useFactory: () => options as never,
        controllers: { oauth: true } as never,
        extraProviders: [
          redis,
          {
            provide: BYMAX_AUTH_USER_REPOSITORY,
            useValue: { findById: jest.fn().mockResolvedValue(null) }
          },
          { provide: BYMAX_AUTH_TENANT_REGISTRY, useValue: registry }
        ] as never
      })
    ]
  })
  class Host {}
  const app = await Test.createTestingModule({ imports: [Host] }).compile()
  await app.init()
  return app
}

describe('BymaxAuthModule — the tenant gate of the OAuth service', () => {
  beforeEach(() => {
    jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined)
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined)
  })

  it('holds the module gate, and a handoff for a suspended tenant is counted through it', async () => {
    const app = await boot()
    const service = app.get(OAuthService, { strict: false })
    const gate = app.get(TenantGateService, { strict: false })
    const tally = app.get(AuthMetricsTally, { strict: false })
    const asked = jest.spyOn(gate, 'assertUsable')
    const req = partial<Request>({
      protocol: 'https',
      host: 'acme.app.example.com',
      hostname: 'acme.app.example.com',
      headers: {},
      cookies: { oauth_state: STATE }
    })

    expect(Reflect.get(service, 'tenantGate')).toBe(gate)
    const answer = await service
      .redeemHandoff('c'.repeat(64), req, STATE, { ip: '1.1.1.1', userAgent: 'jest' })
      .then(
        () => 'signed in',
        (error: unknown) => (error as AuthException).getResponse() as { error: { code: string } }
      )

    // Observe never refuses: the handoff goes on past the gate and ends at the user lookup, which finds nobody.
    expect(answer).toEqual({ error: expect.objectContaining({ code: 'auth.oauth_failed' }) })
    expect(asked).toHaveBeenCalledTimes(1)
    expect(asked).toHaveBeenCalledWith('acme-id')
    expect(tally.snapshot().tenantRefusals.suspended_observed).toBe(1)
    await app.close()
  })
})
