/**
 * @fileoverview The row a tenant write must see answered: the version, status and id the port promises, a
 * malformed row, a hole in a list, and an answer that misbehaves when it is read again.
 *
 * @layer Test
 */

import type { AuthTenant, ITenantRegistry } from '@bymax-one/nest-auth'

import { createInMemoryTenantRegistry } from '../testing/in-memory-tenant-registry'
import {
  NEW_TENANT,
  PLATFORM,
  harness,
  rejected,
  tenantRow
} from '../__tests__/tenant-admin.fixtures'

describe('TenantAdminActions — the answer to createTenant', () => {
  // Scenario: a registry that resolves a row the port does not promise for a create. Expected: 503, no
  // cache write, no succeeded; the trail says failed with registryAnswered.
  it.each([
    ['a row already at version 2', { version: 2 }],
    ['a row answered as suspended', { status: 'suspended' as const }]
  ])('refuses %s', async (_name, override) => {
    const { registry } = createInMemoryTenantRegistry()
    const h = harness({
      registry: {
        ...registry,
        create: async (row) => ({ ...(await registry.create(row)), ...override })
      }
    })

    await expect(h.service.createTenant(NEW_TENANT, PLATFORM)).rejects.toMatchObject(
      rejected('auth.tenant_registry_unavailable')
    )

    expect(h.order).toEqual(['event:requested', 'registry:create', 'event:failed'])
    expect(h.events[1]).toMatchObject({ outcome: 'failed', details: { registryAnswered: true } })
  })

  it('records a malformed answer as failed with registryAnswered', async () => {
    const { registry } = createInMemoryTenantRegistry()
    const h = harness({
      registry: { ...registry, create: () => Promise.resolve({} as AuthTenant) }
    })

    await expect(h.service.createTenant(NEW_TENANT, PLATFORM)).rejects.toMatchObject(
      rejected('auth.internal')
    )

    expect(h.order).toEqual(['event:requested', 'registry:create', 'event:failed'])
    expect(h.events[1]).toMatchObject({ details: { registryAnswered: true } })
  })

  // Scenario: a registry answers a correct row whose domains hold a hole. Expected: auth.internal, failed
  // with registryAnswered, and no cache write.
  it('refuses an answered row whose domains hold a hole', async () => {
    const { registry } = createInMemoryTenantRegistry()
    const h = harness({
      registry: {
        ...registry,
        create: async (row) => ({ ...(await registry.create(row)), domains: new Array<string>(1) })
      }
    })

    await expect(h.service.createTenant(NEW_TENANT, PLATFORM)).rejects.toMatchObject(
      rejected('auth.internal')
    )

    expect(h.order).toEqual(['event:requested', 'registry:create', 'event:failed'])
    expect(h.events[1]).toMatchObject({ details: { registryAnswered: true } })
  })

  // Scenario: an answer whose `then` getter throws from its third read on, the read an async return of the
  // bare answer would make outside the audited step. Expected: exactly one closing event and no host text.
  it('closes the record once when the answer throws on a later read of then', async () => {
    const { registry } = createInMemoryTenantRegistry()
    let reads = 0
    // Returned bare, not as a promise: a host may hand back a plain object, and each await reads `then`.
    const answer = { ...tenantRow('acme-id'), version: 1, hostLabel: 'acme', displayName: 'Acme' }
    Object.defineProperty(answer, 'then', {
      get() {
        reads += 1
        if (reads >= 3) throw new Error('HOST SECRET')
        return undefined
      }
    })
    const h = harness({
      registry: { ...registry, create: jest.fn().mockReturnValue(answer) }
    })

    const outcome: unknown = await h.service.createTenant(NEW_TENANT, PLATFORM).then(
      () => null,
      (error: unknown) => error
    )

    expect(String((outcome as Error | null)?.message ?? '')).not.toContain('HOST SECRET')
    const closing = h.order.filter(
      (entry) => entry.startsWith('event:') && entry !== 'event:requested'
    )
    expect(closing).toHaveLength(1)
  })
})

describe('TenantAdminActions — the answer to updateTenant', () => {
  // Scenario: the registry answers the row as it was before the write, or with a skipped version.
  // Expected: 503, no cache write, no succeeded.
  it.each([
    ['the pre-update row', 0],
    ['a version that skipped ahead', 2]
  ])('refuses %s', async (_name, offset) => {
    const { registry: base } = createInMemoryTenantRegistry()
    const wrapped: ITenantRegistry = {
      ...base,
      update: async (
        id: string,
        v: number,
        patch: Parameters<NonNullable<typeof base.update>>[2]
      ) => {
        const out = await base.update!(id, v, patch)
        return typeof out === 'string' ? out : { ...out, version: v + offset }
      }
    }
    const { service, order, events } = harness({ registry: wrapped })
    await service.createTenant(NEW_TENANT, PLATFORM)
    order.length = 0
    events.length = 0

    await expect(
      service.updateTenant('acme-id', 1, { displayName: 'Acme 2' }, PLATFORM)
    ).rejects.toMatchObject(rejected('auth.tenant_registry_unavailable'))

    expect(order).not.toContain('cache:acme-id')
    expect(order).not.toContain('event:succeeded')
    expect(events.at(-1)).toMatchObject({ outcome: 'failed', details: { registryAnswered: true } })
  })

  it('refuses an updated row whose domains hold a hole', async () => {
    const { registry: base } = createInMemoryTenantRegistry()
    const wrapped: ITenantRegistry = {
      ...base,
      update: async (id, v, patch) => {
        const out = await base.update!(id, v, patch)
        return typeof out === 'string' ? out : { ...out, domains: new Array<string>(1) }
      }
    }
    const { service, order, events } = harness({ registry: wrapped })
    await service.createTenant(NEW_TENANT, PLATFORM)
    order.length = 0
    events.length = 0

    await expect(
      service.updateTenant('acme-id', 1, { displayName: 'Acme 2' }, PLATFORM)
    ).rejects.toMatchObject(rejected('auth.internal'))

    expect(order).not.toContain('cache:acme-id')
    expect(events.at(-1)).toMatchObject({ outcome: 'failed', details: { registryAnswered: true } })
  })
})
