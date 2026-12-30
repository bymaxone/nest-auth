/**
 * @fileoverview The gate's report of a deletion that has come due, and its forgetting of one.
 *
 * @layer Test
 */

import { Logger } from '@nestjs/common'
import type { ModuleRef } from '@nestjs/core'

import { stubOf } from '../__tests__/stub-of'
import { createInMemoryTenantRegistry } from '../../testing/in-memory-tenant-registry'
import { resolveOptions, type ResolvedOptions } from '../config/resolved-options'
import type { IAuthHooks } from '../interfaces/auth-hooks.interface'
import type { ITenantRegistry, TenantPatch } from '../interfaces/tenant-registry.interface'
import type { AuthRedisService } from '../redis/auth-redis.service'
import type { RegisteredControllers } from '../openapi/auth-openapi-fragment'
import { TenantGateService } from './tenant-gate.service'

const OBSERVE = { mode: 'observe', cacheTtlSeconds: 30 }

function optionsOf(tenants: Record<string, unknown>): ResolvedOptions {
  const given = {
    jwt: { secret: 'aB3$kL9#mN2@pQ7!rT5&vX8*zC4^wE6%yH1' },
    roles: { hierarchy: { ADMIN: ['MEMBER'], MEMBER: [] } },
    rateLimit: { clientIpSource: 'peer' as const },
    tenants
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
    del: jest.fn((key: string) => Promise.resolve(store.delete(key))),
    eval: jest.fn((_script: string, keys: string[], args: string[]) => {
      store.set(keys[0] ?? '', args[0] ?? '')
      return Promise.resolve(1)
    })
  })
}

async function seeded(status: 'active' | 'suspended' = 'suspended'): Promise<ITenantRegistry> {
  const { registry } = createInMemoryTenantRegistry()
  await registry.create({
    id: 'acme-id',
    hostLabel: 'acme',
    domains: ['shop.acme.example'],
    displayName: 'Acme',
    status,
    createdAt: new Date('2026-01-01T00:00:00Z'),
    suspendedAt: status === 'suspended' ? new Date('2026-02-01T00:00:00Z') : null,
    deletionScheduledFor: null,
    metadata: {}
  })
  return registry
}

function gateOf(
  options: ResolvedOptions,
  registry: ITenantRegistry | undefined,
  hooks?: IAuthHooks
): { gate: TenantGateService; redis: AuthRedisService } {
  const redis = fakeRedis()
  const mounted = stubOf<RegisteredControllers>({ tenantProbe: false })
  return {
    gate: new TenantGateService(
      options,
      redis,
      mounted,
      registry,
      undefined,
      stubOf<ModuleRef>({ get: jest.fn().mockReturnValue(hooks) })
    ),
    redis
  }
}

async function updated(registry: ITenantRegistry, id: string, patch: TenantPatch): Promise<void> {
  const row = await registry.findById(id)
  await registry.update?.(id, row?.version ?? 0, patch)
}

describe('TenantGateService — deletion due', () => {
  async function pending(at: Date): Promise<ITenantRegistry> {
    const registry = await seeded('active')
    await updated(registry, 'acme-id', { status: 'pending_deletion', deletionScheduledFor: at })
    return registry
  }

  const reports = (): { hooks: IAuthHooks; actions: string[] } => {
    const actions: string[] = []
    return {
      actions,
      hooks: { onAdminAction: (event) => void actions.push(event.action) }
    }
  }

  // Scenario: both lookups see a pending row whose instant has passed. Expected: one report between
  // them, from either path.
  it('reports from assertUsable and from resolveHost, once in all', async () => {
    const { hooks, actions } = reports()
    const { gate } = gateOf(optionsOf(OBSERVE), await pending(new Date(Date.now() - 1000)), hooks)

    await gate.assertUsable('acme-id')
    await gate.resolveHost('acme.app.example.com', 'app.example.com')
    await gate.assertUsable('acme-id')

    expect(actions).toEqual(['auth.tenant.deletion_due'])
  })

  it('has nobody to report to when it is built without the container', async () => {
    const registry = await pending(new Date(Date.now() - 1000))
    const gate = new TenantGateService(
      optionsOf(OBSERVE),
      fakeRedis(),
      stubOf<RegisteredControllers>({ tenantProbe: false }),
      registry
    )

    await expect(gate.assertUsable('acme-id')).resolves.toBeUndefined()
  })

  it('reports from resolveHost alone', async () => {
    const { hooks, actions } = reports()
    const { gate } = gateOf(optionsOf(OBSERVE), await pending(new Date(Date.now() - 1000)), hooks)

    await gate.resolveHost('acme.app.example.com', 'app.example.com')

    expect(actions).toEqual(['auth.tenant.deletion_due'])
  })

  // Scenario: the cache holds the pending row; the registry then stores a cancel the cache never saw.
  // Expected: the instant passes, the lookup still answers, and nothing is reported.
  it('does not report a deletion the registry no longer holds', async () => {
    const { hooks, actions } = reports()
    const registry = await pending(new Date(Date.now() + 200))
    const { gate } = gateOf(optionsOf(OBSERVE), registry, hooks)
    await gate.assertUsable('acme-id')
    await updated(registry, 'acme-id', { status: 'active', deletionScheduledFor: null })
    jest.useFakeTimers({ now: Date.now() + 1000, doNotFake: ['nextTick', 'setImmediate'] })
    try {
      await expect(gate.assertUsable('acme-id')).resolves.toBeUndefined()
    } finally {
      jest.useRealTimers()
    }

    expect(actions).toEqual([])
  })

  it('does not report an instant still ahead', async () => {
    const { hooks, actions } = reports()
    const { gate } = gateOf(
      optionsOf(OBSERVE),
      await pending(new Date(Date.now() + 86_400_000)),
      hooks
    )

    await gate.assertUsable('acme-id')

    expect(actions).toEqual([])
  })

  // Scenario: with `cacheTtlSeconds` 0 a row is never encoded, so a registry row whose instant is a string reaches the
  // report as the host wrote it. Expected: each lookup still answers as it would for any row, the hook is not called and
  // the fault is logged once as a degraded `tenant_deletion_due`.
  it.each([
    ['assertUsable', (gate: TenantGateService) => gate.assertUsable('acme-id'), undefined],
    [
      'resolveHost',
      (gate: TenantGateService) => gate.resolveHost('acme.app.example.com', 'app.example.com'),
      expect.objectContaining({ id: 'acme-id', status: 'pending_deletion' }) as unknown
    ]
  ])(
    '%s answers for a row with a malformed instant when nothing is cached',
    async (_n, lookup, answer) => {
      const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined)
      jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined)
      const { hooks, actions } = reports()
      const registry = await pending(new Date(Date.now() - 1000))
      const row = await registry.findById('acme-id')
      if (row === null) throw new Error('seed failed')
      const bad = Object.assign({}, row, { deletionScheduledFor: '2026-01-01T00:00:00Z' })
      const raw: ITenantRegistry = {
        findById: () => Promise.resolve(bad),
        findByHostLabel: () => Promise.resolve(bad),
        findByDomain: () => Promise.resolve(bad)
      }
      const { gate } = gateOf(optionsOf({ mode: 'observe', cacheTtlSeconds: 0 }), raw, hooks)

      await expect(lookup(gate)).resolves.toEqual(answer)

      expect(actions).toEqual([])
      const reported = warn.mock.calls.filter((call) =>
        JSON.stringify(call).includes('tenant_deletion_due')
      )
      expect(reported).toHaveLength(1)
    }
  )

  it('forgets a reported instant, so the same instant reports again', async () => {
    const { hooks, actions } = reports()
    const at = new Date(Date.now() - 1000)
    const { gate } = gateOf(optionsOf(OBSERVE), await pending(at), hooks)
    await gate.assertUsable('acme-id')

    await gate.forgetDeletionDue('acme-id', at)
    await gate.assertUsable('acme-id')

    expect(actions).toHaveLength(2)
  })

  it('forgets nothing when no registry is bound', async () => {
    const { gate, redis } = gateOf(optionsOf({}), undefined)

    await expect(gate.forgetDeletionDue('acme-id', new Date())).resolves.toBeUndefined()

    expect(redis.del).not.toHaveBeenCalled()
  })

  it('turns a store failure while forgetting into auth.tenant_registry_unavailable', async () => {
    const { gate, redis } = gateOf(optionsOf(OBSERVE), await seeded())
    const failure = new Error('redis down')
    jest.mocked(redis.del).mockRejectedValueOnce(failure)

    await expect(gate.forgetDeletionDue('acme-id', new Date())).rejects.toMatchObject({
      response: { error: { code: 'auth.tenant_registry_unavailable' } },
      cause: failure
    })
  })
})
