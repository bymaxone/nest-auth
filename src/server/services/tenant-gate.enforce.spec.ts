/**
 * @fileoverview What the gate does once `tenants.mode` is `enforce`: it refuses a tenant the registry
 * does not hold, one that is suspended, one that is pending deletion, and any lookup the registry
 * cannot answer, and it counts each refusal under its own reason.
 *
 * @layer Test
 */

import { Logger } from '@nestjs/common'

import { eventsReceived, expectEvent } from '../__tests__/log-events'
import { stubOf } from '../__tests__/stub-of'
import { createInMemoryTenantRegistry } from '../../testing/in-memory-tenant-registry'
import { resolveOptions, type ResolvedOptions } from '../config/resolved-options'
import { AUTH_ERROR_CODES } from '../errors/auth-error-codes'
import { AuthException } from '../errors/auth-exception'
import type { ITenantRegistry, TenantPatch } from '../interfaces/tenant-registry.interface'
import { AuthMetricsTally } from '../observability/auth-metrics-tally'
import type { RegisteredControllers } from '../openapi/auth-openapi-fragment'
import type { AuthRedisService } from '../redis/auth-redis.service'
import { TenantGateService } from './tenant-gate.service'

/** The options of a module in observe mode, with the mode raised to `enforce` after validation. */
function enforcing(cacheTtlSeconds = 0): ResolvedOptions {
  const given = {
    jwt: { secret: 'aB3$kL9#mN2@pQ7!rT5&vX8*zC4^wE6%yH1' },
    roles: { hierarchy: { ADMIN: ['MEMBER'], MEMBER: [] } },
    rateLimit: { clientIpSource: 'peer' as const },
    tenants: { mode: 'observe', cacheTtlSeconds }
  }
  const resolved = Reflect.apply(resolveOptions, undefined, [given]) as ResolvedOptions
  return { ...resolved, tenants: { ...resolved.tenants, mode: 'enforce' } }
}

function fakeRedis(failMarker = false): AuthRedisService {
  const store = new Map<string, string>()
  return stubOf<AuthRedisService>({
    get: jest.fn((key: string) => Promise.resolve(store.get(key) ?? null)),
    setIfAbsent: jest.fn((key: string, value: string) => {
      if (failMarker) return Promise.reject(new Error('redis down'))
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

async function seeded(status: 'active' | 'suspended' = 'active'): Promise<ITenantRegistry> {
  const { registry } = createInMemoryTenantRegistry()
  await registry.create({
    id: 'acme-id',
    hostLabel: 'acme',
    domains: [],
    displayName: 'Acme',
    status,
    createdAt: new Date('2026-01-01T00:00:00Z'),
    suspendedAt: status === 'suspended' ? new Date('2026-02-01T00:00:00Z') : null,
    deletionScheduledFor: null,
    metadata: {}
  })
  return registry
}

async function updated(registry: ITenantRegistry, patch: TenantPatch): Promise<void> {
  const row = await registry.findById('acme-id')
  await registry.update?.('acme-id', row?.version ?? 0, patch)
}

function gateOf(
  registry: ITenantRegistry,
  tally: AuthMetricsTally,
  options = enforcing(),
  failMarker = false
): TenantGateService {
  const mounted = stubOf<RegisteredControllers>({ tenantProbe: false })
  return new TenantGateService(options, fakeRedis(failMarker), mounted, registry, tally)
}

/** The code, status and details of what `run` threw. */
async function refusal(run: () => Promise<unknown>): Promise<{
  code: string | undefined
  status: number
  details: unknown
}> {
  const error = await run().then(
    () => null,
    (e: unknown) => e
  )
  if (!(error instanceof AuthException)) throw new Error('expected an AuthException')
  const body = error.getResponse() as { error: { code: string; details: unknown } }
  return { code: body.error.code, status: error.getStatus(), details: body.error.details }
}

describe('TenantGateService.assertUsable in enforce mode', () => {
  let warn: jest.SpyInstance
  let log: jest.SpyInstance
  let error: jest.SpyInstance

  beforeEach(() => {
    warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined)
    log = jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined)
    error = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined)
  })

  afterEach(() => {
    jest.restoreAllMocks()
  })

  it('lets an active tenant through and counts nothing', async () => {
    const tally = new AuthMetricsTally()
    const gate = gateOf(await seeded(), tally)

    await expect(gate.assertUsable('acme-id')).resolves.toBeUndefined()

    expect(Object.values(tally.snapshot().tenantRefusals).every((n) => n === 0)).toBe(true)
  })

  it('refuses a tenant the registry does not hold with a 404 and counts it as not_found', async () => {
    const tally = new AuthMetricsTally()
    const gate = gateOf(await seeded(), tally)

    await expect(refusal(() => gate.assertUsable('ghost'))).resolves.toEqual({
      code: AUTH_ERROR_CODES.TENANT_NOT_FOUND,
      status: 404,
      details: null
    })
    expect(tally.snapshot().tenantRefusals.not_found).toBe(1)
    expect(tally.snapshot().tenantRefusals.unregistered_observed).toBe(0)
  })

  it('refuses a suspended tenant with a 403 that names the status and counts it as suspended', async () => {
    const tally = new AuthMetricsTally()
    const gate = gateOf(await seeded('suspended'), tally)

    await expect(refusal(() => gate.assertUsable('acme-id'))).resolves.toEqual({
      code: AUTH_ERROR_CODES.TENANT_SUSPENDED,
      status: 403,
      details: { status: 'suspended' }
    })
    expect(tally.snapshot().tenantRefusals.suspended).toBe(1)
    expect(tally.snapshot().tenantRefusals.suspended_observed).toBe(0)
  })

  it('refuses a tenant pending deletion with a 403 that names the status', async () => {
    const tally = new AuthMetricsTally()
    const registry = await seeded()
    const gate = gateOf(registry, tally)
    await updated(registry, {
      status: 'pending_deletion',
      deletionScheduledFor: new Date('2026-03-01T00:00:00Z')
    })

    await expect(refusal(() => gate.assertUsable('acme-id'))).resolves.toEqual({
      code: AUTH_ERROR_CODES.TENANT_SUSPENDED,
      status: 403,
      details: { status: 'pending_deletion' }
    })
    expect(tally.snapshot().tenantRefusals.pending_deletion).toBe(1)
  })

  it('refuses with a 503 and counts registry_unavailable when the registry cannot answer', async () => {
    const tally = new AuthMetricsTally()
    const registry = await seeded()
    const broken = stubOf<ITenantRegistry>({
      ...registry,
      findById: jest.fn(() => Promise.reject(new Error('db down')))
    })
    const gate = gateOf(broken, tally)

    await expect(refusal(() => gate.assertUsable('acme-id'))).resolves.toMatchObject({
      code: AUTH_ERROR_CODES.TENANT_REGISTRY_UNAVAILABLE,
      status: 503
    })
    expect(tally.snapshot().tenantRefusals.registry_unavailable).toBe(1)
    // The caller is refused, so the lookup is an error and not a degraded step.
    expectEvent(error, 'AUTH_STORE_FAILED', {
      operation: 'tenant_registry_lookup',
      detail: '<error>'
    })
    expect(eventsReceived(warn)).toEqual([])
  })

  // The registry cache answers its own failure with a 503 and keeps nothing of the store's error, so the
  // cause the gate attaches is that answer.
  it('carries the registry-unavailable answer of the cache as the cause of the 503', async () => {
    const registry = await seeded()
    const broken = stubOf<ITenantRegistry>({
      ...registry,
      findById: jest.fn(() => Promise.reject(new Error('db down')))
    })
    const gate = gateOf(broken, new AuthMetricsTally())

    const caught = await gate.assertUsable('acme-id').then(
      () => undefined,
      (e: unknown) => e
    )

    expect(caught).toBeInstanceOf(AuthException)
    const cause = (caught as AuthException).cause
    expect(cause).toBeInstanceOf(AuthException)
    expect(((cause as AuthException).getResponse() as { error: { code: string } }).error.code).toBe(
      AUTH_ERROR_CODES.TENANT_REGISTRY_UNAVAILABLE
    )
  })

  // A row whose status the library does not know cannot be judged usable; only `active` passes.
  it.each([0, 30])(
    'refuses with a 503 a row of an unknown status, with the cache at %i seconds',
    async (ttl) => {
      const tally = new AuthMetricsTally()
      const registry = await seeded()
      const unknown = stubOf<ITenantRegistry>({
        ...registry,
        findById: jest.fn(async (id: string) => {
          const row = await registry.findById(id)
          return row === null ? null : Object.assign({}, row, { status: 'archived' })
        })
      })
      const gate = gateOf(unknown, tally, enforcing(ttl))

      for (let i = 0; i < 2; i++)
        await expect(refusal(() => gate.assertUsable('acme-id'))).resolves.toMatchObject({
          code: AUTH_ERROR_CODES.TENANT_REGISTRY_UNAVAILABLE,
          status: 503
        })
      expect(tally.snapshot().tenantRefusals.registry_unavailable).toBe(2)
      expectEvent(error, 'AUTH_STORE_FAILED', {
        operation: 'tenant_registry_lookup',
        detail: '<error>'
      })
    }
  )

  it('logs an unregistered tenant once per window, cut to 128 characters', async () => {
    const gate = gateOf(await seeded(), new AuthMetricsTally(), enforcing(30))
    const long = 'x'.repeat(200)

    await gate.assertUsable(long).catch(() => undefined)
    await gate.assertUsable(long).catch(() => undefined)

    expect(eventsReceived(log)).toEqual(['AUTH_TENANT_UNREGISTERED'])
    expectEvent(log, 'AUTH_TENANT_UNREGISTERED', { tenantId: 'x'.repeat(128) })
  })

  it.each(['suspended', 'pending_deletion'] as const)(
    'logs a %s tenant once per window with its reason',
    async (status) => {
      const registry = await seeded()
      await updated(registry, { status, suspendedAt: new Date() })
      const gate = gateOf(registry, new AuthMetricsTally(), enforcing(30))

      await gate.assertUsable('acme-id').catch(() => undefined)
      await gate.assertUsable('acme-id').catch(() => undefined)

      expect(eventsReceived(log)).toEqual(['AUTH_TENANT_UNUSABLE'])
      expectEvent(log, 'AUTH_TENANT_UNUSABLE', { tenantId: 'acme-id', reason: status })
    }
  )

  // The log is a side effect of the refusal: when its marker cannot be written the caller still gets the same answer.
  it.each([
    ['unregistered', 'missing-id', AUTH_ERROR_CODES.TENANT_NOT_FOUND, 404],
    ['suspended', 'acme-id', AUTH_ERROR_CODES.TENANT_SUSPENDED, 403]
  ] as const)(
    'refuses a %s tenant unchanged when Redis fails writing the log marker',
    async (_name, id, code, status) => {
      const tally = new AuthMetricsTally()
      const gate = gateOf(await seeded('suspended'), tally, enforcing(), true)

      await expect(refusal(() => gate.assertUsable(id))).resolves.toMatchObject({ code, status })
      expect(eventsReceived(log)).toEqual([])
      expectEvent(warn, 'AUTH_STORE_DEGRADED', {
        operation: 'tenant_registry_observe',
        detail: '<error>'
      })
    }
  )

  it('stops refusing a tenant that is resumed, with the cache off', async () => {
    const tally = new AuthMetricsTally()
    const registry = await seeded('suspended')
    const gate = gateOf(registry, tally)
    await expect(gate.assertUsable('acme-id')).rejects.toBeInstanceOf(AuthException)

    await updated(registry, { status: 'active', suspendedAt: null })

    await expect(gate.assertUsable('acme-id')).resolves.toBeUndefined()
  })

  it('counts every refused lookup, not one per window', async () => {
    const tally = new AuthMetricsTally()
    const gate = gateOf(await seeded('suspended'), tally)

    await gate.assertUsable('acme-id').catch(() => undefined)
    await gate.assertUsable('acme-id').catch(() => undefined)

    expect(tally.snapshot().tenantRefusals.suspended).toBe(2)
  })

  it('keeps a suspended tenant refused after the writing instance suspends it, whatever the cache holds', async () => {
    const tally = new AuthMetricsTally()
    const registry = await seeded()
    const gate = gateOf(registry, tally, enforcing(30))
    await expect(gate.assertUsable('acme-id')).resolves.toBeUndefined()

    const row = await registry.findById('acme-id')
    await registry.update?.('acme-id', row?.version ?? 0, {
      status: 'suspended',
      suspendedAt: new Date()
    })
    const next = await registry.findById('acme-id')
    if (next === null) throw new Error('row missing')
    await gate.remember(next)

    await expect(refusal(() => gate.assertUsable('acme-id'))).resolves.toMatchObject({
      code: AUTH_ERROR_CODES.TENANT_SUSPENDED
    })
  })
})
