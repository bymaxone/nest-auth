/**
 * @fileoverview What a registry row with a status the library does not know does outside `enforce`:
 * the lookup is no answer, so `observe` counts and logs it and lets the request go on, and the host
 * resolver answers a 503 for it, by label and by domain.
 *
 * @layer Test
 */

import { Logger } from '@nestjs/common'

import { expectEvent } from '../__tests__/log-events'
import { stubOf } from '../__tests__/stub-of'
import { createInMemoryTenantRegistry } from '../../testing/in-memory-tenant-registry'
import { resolveOptions, type ResolvedOptions } from '../config/resolved-options'
import { AUTH_ERROR_CODES } from '../errors/auth-error-codes'
import { AuthException } from '../errors/auth-exception'
import type { ITenantRegistry } from '../interfaces/tenant-registry.interface'
import { AuthMetricsTally } from '../observability/auth-metrics-tally'
import type { RegisteredControllers } from '../openapi/auth-openapi-fragment'
import type { AuthRedisService } from '../redis/auth-redis.service'
import { TenantGateService } from './tenant-gate.service'

function observing(cacheTtlSeconds: number): ResolvedOptions {
  const given = {
    jwt: { secret: 'aB3$kL9#mN2@pQ7!rT5&vX8*zC4^wE6%yH1' },
    roles: { hierarchy: { ADMIN: ['MEMBER'], MEMBER: [] } },
    rateLimit: { clientIpSource: 'peer' as const },
    tenants: { mode: 'observe', cacheTtlSeconds }
  }
  return Reflect.apply(resolveOptions, undefined, [given]) as ResolvedOptions
}

function fakeRedis(): AuthRedisService {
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
    eval: jest.fn((_script: string, keys: string[], args: string[]) => {
      store.set(keys[0] ?? '', args[0] ?? '')
      return Promise.resolve(1)
    })
  })
}

/** A registry whose only tenant is stored with a status outside `active`, `suspended` and `pending_deletion`. */
async function archivedRegistry(): Promise<ITenantRegistry> {
  const { registry } = createInMemoryTenantRegistry()
  await registry.create({
    id: 'acme-id',
    hostLabel: 'acme',
    domains: ['shop.acme.example'],
    displayName: 'Acme',
    status: 'active',
    createdAt: new Date('2026-01-01T00:00:00Z'),
    suspendedAt: null,
    deletionScheduledFor: null,
    metadata: {}
  })
  const rows = async <T>(read: () => Promise<T | null>): Promise<T | null> => {
    const row = await read()
    return row === null ? null : Object.assign({}, row, { status: 'archived' })
  }
  return stubOf<ITenantRegistry>({
    ...registry,
    findById: jest.fn((id: string) => rows(() => registry.findById(id))),
    findByHostLabel: jest.fn((label: string) => rows(() => registry.findByHostLabel(label))),
    findByDomain: jest.fn((domain: string) => rows(() => registry.findByDomain(domain)))
  })
}

function gateOf(
  registry: ITenantRegistry,
  options: ResolvedOptions,
  tally?: AuthMetricsTally
): TenantGateService {
  const mounted = stubOf<RegisteredControllers>({ tenantProbe: false })
  return new TenantGateService(options, fakeRedis(), mounted, registry, tally)
}

/** The code and status of what `run` threw. */
async function refusal(run: () => Promise<unknown>): Promise<{ code: string; status: number }> {
  const error = await run().then(
    () => null,
    (e: unknown) => e
  )
  if (!(error instanceof AuthException)) throw new Error('expected an AuthException')
  const body = error.getResponse() as { error: { code: string } }
  return { code: body.error.code, status: error.getStatus() }
}

describe('a registry row with a status the library does not know, outside enforce', () => {
  let warn: jest.SpyInstance

  beforeEach(() => {
    warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined)
  })

  afterEach(() => {
    jest.restoreAllMocks()
  })

  it.each([0, 30])(
    'is counted as registry_unavailable and logged as degraded in observe, which lets the request go on, with the cache at %i seconds',
    async (ttl) => {
      const tally = new AuthMetricsTally()
      const gate = gateOf(await archivedRegistry(), observing(ttl), tally)

      await expect(gate.assertUsable('acme-id')).resolves.toBeUndefined()

      expect(tally.snapshot().tenantRefusals.registry_unavailable).toBe(1)
      expectEvent(warn, 'AUTH_STORE_DEGRADED', {
        operation: 'tenant_registry_observe',
        detail: '<error>'
      })
    }
  )

  it.each([
    ['a host label', 'acme.app.example.com', 'app.example.com'],
    ['a custom domain', 'shop.acme.example', null]
  ])('is a 503 for the host resolver when it is found by %s', async (_name, host, base) => {
    const gate = gateOf(await archivedRegistry(), observing(30))

    await expect(refusal(() => gate.resolveHost(host, base))).resolves.toEqual({
      code: AUTH_ERROR_CODES.TENANT_REGISTRY_UNAVAILABLE,
      status: 503
    })
  })
})
