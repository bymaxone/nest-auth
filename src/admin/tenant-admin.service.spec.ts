/**
 * @fileoverview The tenant administration reads: who may call, what is validated, what is projected.
 *
 * @layer Test
 */

import { AuthException } from '@bymax-one/nest-auth'
import type { ITenantRegistry } from '@bymax-one/nest-auth'

import type { ResolvedOptions } from '../server/config/resolved-options'
import { createInMemoryTenantRegistry } from '../testing/in-memory-tenant-registry'
import { AdminAuditRunner } from './admin-audit-runner'
import type { TenantsMode } from '../server/interfaces/tenants-options.interface'
import { TenantAdminActions } from './tenant-admin.actions'
import { TenantStatusActions } from './tenant-status.actions'
import { TenantAdminService } from './tenant-admin.service'

const PLATFORM = { plane: 'platform', userId: 'staff-1', role: 'SUPER' } as const
const SYSTEM = { system: true, name: 'bootstrap' } as const
const DASHBOARD = { plane: 'dashboard', userId: 'u1', role: 'ADMIN', tenantId: 'acme' } as const

async function seeded(): Promise<ITenantRegistry> {
  const { registry } = createInMemoryTenantRegistry()
  const base = {
    domains: [],
    suspendedAt: null,
    deletionScheduledFor: null,
    metadata: { plan: 'free' }
  }
  await registry.create({
    ...base,
    id: 'acme-id',
    hostLabel: 'acme',
    displayName: 'Acme',
    status: 'active',
    createdAt: new Date('2026-01-01T00:00:00Z')
  })
  await registry.create({
    ...base,
    id: 'beta-id',
    hostLabel: 'beta',
    displayName: 'Beta',
    status: 'suspended',
    suspendedAt: new Date('2026-02-01T00:00:00Z'),
    createdAt: new Date('2026-01-02T00:00:00Z')
  })
  return registry
}

function serviceOf(
  registry: ITenantRegistry | undefined,
  mode: TenantsMode = 'observe'
): TenantAdminService {
  return new TenantAdminService(
    optionsOf(mode),
    registry,
    new TenantAdminActions(optionsOf(mode), new AdminAuditRunner({}), undefined, registry),
    new TenantStatusActions(optionsOf(mode), new AdminAuditRunner({}), undefined, registry)
  )
}

/** A service whose writes run on the same registry, with no audit hook and no cache. */
function build(
  options: Pick<ResolvedOptions, 'tenants'>,
  registry: ITenantRegistry | null | undefined
): TenantAdminService {
  const actions = new TenantAdminActions(options, new AdminAuditRunner({}), undefined, registry)
  const statuses = new TenantStatusActions(options, new AdminAuditRunner({}), undefined, registry)
  return new TenantAdminService(options, registry, actions, statuses)
}

/** The tenants group a service reads, with the mode given. */
function optionsOf(mode: TenantsMode): Pick<ResolvedOptions, 'tenants'> {
  return { tenants: { mode, reservedLabels: [], cacheTtlSeconds: 0, minDeletionDelayDays: 0 } }
}

/** Calls a read with arguments its types forbid, the way a host that skips the compiler would. */
function callWith(
  service: TenantAdminService,
  method: 'listTenants' | 'getTenant' | 'countTenants',
  args: unknown[]
): Promise<unknown> {
  return Reflect.apply(service[method], service, args) as Promise<unknown>
}

function code(error: unknown): unknown {
  return (error as AuthException).getResponse()
}

describe('TenantAdminService', () => {
  describe('callers', () => {
    it.each([
      ['a platform administrator', PLATFORM],
      ['a system caller', SYSTEM]
    ])('lets %s read', async (_name, actor) => {
      const service = serviceOf(await seeded())

      await expect(service.countTenants(actor)).resolves.toEqual({
        active: 1,
        suspended: 1,
        pending_deletion: 0
      })
    })

    it.each([
      ['a dashboard administrator', DASHBOARD, 'auth.forbidden'],
      ['a value that is no actor', 'root', 'auth.validation'],
      ['an actor with no plane', { userId: 'u', role: 'r' }, 'auth.validation']
    ])('refuses %s on every read, before the registry is read', async (_name, actor, expected) => {
      const registry = await seeded()
      const spy = jest.spyOn(registry, 'findById')
      const service = serviceOf(registry)

      for (const call of [
        () => callWith(service, 'listTenants', [{}, actor]),
        () => callWith(service, 'getTenant', [{ tenantId: 'acme-id' }, actor]),
        () => callWith(service, 'countTenants', [actor])
      ]) {
        await expect(call()).rejects.toMatchObject({
          response: { error: { code: expected } }
        })
      }
      expect(spy).not.toHaveBeenCalled()
    })
    // Scenario: a `tenantId` planted on Object.prototype equal to the dashboard administrator's own tenant.
    // Expected: still `auth.forbidden` on every read, since the scope itself says platform only; the registry
    // is not read and the key is removed afterwards.
    it('refuses a dashboard administrator when the tenant id is planted on Object.prototype', async () => {
      const registry = await seeded()
      const spy = jest.spyOn(registry, 'findById')
      const service = serviceOf(registry)
      Object.assign(Object.prototype, { tenantId: DASHBOARD.tenantId })
      try {
        for (const call of [
          () => callWith(service, 'listTenants', [{}, DASHBOARD]),
          () => callWith(service, 'getTenant', [{ tenantId: 'acme-id' }, DASHBOARD]),
          () => callWith(service, 'countTenants', [DASHBOARD])
        ]) {
          await expect(call()).rejects.toMatchObject({
            response: { error: { code: 'auth.forbidden' } }
          })
        }
        expect(spy).not.toHaveBeenCalled()
      } finally {
        Reflect.deleteProperty(Object.prototype, 'tenantId')
      }
    })
  })

  describe('describeConfig', () => {
    it('reports a registry with every optional method', async () => {
      expect(serviceOf(await seeded()).describeConfig()).toEqual({
        isRegistryConfigured: true,
        canList: true,
        canCount: true,
        canCreate: true,
        canUpdate: true,
        mode: 'observe',
        maxPageSize: 100,
        defaultPageSize: 25
      })
    })

    it('reports a registry without the optional methods', async () => {
      const { registry } = createInMemoryTenantRegistry()
      const bare: ITenantRegistry = {
        findById: registry.findById,
        findByHostLabel: registry.findByHostLabel,
        findByDomain: registry.findByDomain
      }

      expect(serviceOf(bare).describeConfig()).toMatchObject({
        isRegistryConfigured: true,
        canList: false,
        canCount: false,
        canCreate: false,
        canUpdate: false
      })
    })

    it('treats a registry bound as null like no registry', async () => {
      const service = build(optionsOf('observe'), null)

      expect(service.describeConfig()).toMatchObject({ isRegistryConfigured: false })
      await expect(service.listTenants({}, PLATFORM)).rejects.toMatchObject({
        response: { error: { code: 'auth.feature_not_configured' } }
      })
    })

    it('reports no registry', () => {
      expect(serviceOf(undefined, 'off').describeConfig()).toMatchObject({
        isRegistryConfigured: false,
        canList: false,
        canCount: false,
        canCreate: false,
        canUpdate: false,
        mode: 'off'
      })
    })
  })

  describe('listTenants', () => {
    it('lists newest first with the default page size', async () => {
      const page = await serviceOf(await seeded()).listTenants(undefined, PLATFORM)

      expect(page.items.map((tenant) => tenant.id)).toEqual(['beta-id', 'acme-id'])
      expect(page.nextCursor).toBeNull()
      expect(page.items[0]?.suspendedAt).toEqual(new Date('2026-02-01T00:00:00Z'))
    })

    it('applies the status filter, the search and the page size across pages', async () => {
      const service = serviceOf(await seeded())

      const first = await service.listTenants({ limit: 1 }, PLATFORM)
      const second = await service.listTenants(
        { limit: 1, cursor: first.nextCursor ?? '' },
        PLATFORM
      )
      const active = await service.listTenants({ status: 'active' }, PLATFORM)
      const found = await service.listTenants({ search: 'BE' }, PLATFORM)

      expect(first.items.map((t) => t.id)).toEqual(['beta-id'])
      expect(second.items.map((t) => t.id)).toEqual(['acme-id'])
      expect(active.items.map((t) => t.id)).toEqual(['acme-id'])
      expect(found.items.map((t) => t.id)).toEqual(['beta-id'])
    })

    it.each([
      ['a non-object', 'x'],
      ['an array', []],
      ['an unknown status', { status: 'gone' }],
      ['a status of the wrong type', { status: 1 }],
      ['an empty search', { search: '' }],
      ['a search above 63 characters', { search: 'a'.repeat(64) }],
      ['a search of the wrong type', { search: 5 }],
      ['a cursor above 4096 characters', { cursor: 'a'.repeat(4097) }],
      ['a cursor of the wrong type', { cursor: 5 }],
      ['a zero limit', { limit: 0 }],
      ['a limit above 100', { limit: 101 }],
      ['a fractional limit', { limit: 1.5 }],
      ['a limit of the wrong type', { limit: '5' }]
    ])('refuses %s with auth.validation', async (_name, params) => {
      await expect(
        callWith(serviceOf(await seeded()), 'listTenants', [params, PLATFORM])
      ).rejects.toMatchObject({ response: { error: { code: 'auth.validation' } } })
    })

    it('refuses a filter planted on the prototype instead of widening the page', async () => {
      const params = Object.create({ status: 'gone' }) as object

      await expect(serviceOf(await seeded()).listTenants(params, PLATFORM)).rejects.toMatchObject({
        response: { error: { code: 'auth.validation' } }
      })
    })

    it('answers feature_not_configured with no registry and with no list method', async () => {
      const bare: ITenantRegistry = {
        findById: jest.fn(),
        findByHostLabel: jest.fn(),
        findByDomain: jest.fn()
      }

      for (const [registry, missing] of [
        [undefined, ['registry']],
        [bare, ['list']]
      ] as const) {
        await expect(serviceOf(registry).listTenants({}, PLATFORM)).rejects.toMatchObject({
          response: { error: { code: 'auth.feature_not_configured', details: { missing } } }
        })
      }
    })

    it("answers registry_unavailable, without the registry's message, when the registry fails", async () => {
      const registry = await seeded()
      Object.assign(registry, { list: jest.fn().mockRejectedValue(new Error('secret dsn')) })

      const failure = serviceOf(registry).listTenants({}, PLATFORM)

      await expect(failure).rejects.toMatchObject({
        response: { error: { code: 'auth.tenant_registry_unavailable' } },
        cause: expect.objectContaining({ message: 'secret dsn' })
      })
      await expect(
        failure.catch((error: unknown) => JSON.stringify(code(error)))
      ).resolves.not.toContain('secret dsn')
    })

    it.each([
      ['a non-object page', null],
      ['a page of the wrong shape', { items: 'x', nextCursor: null }],
      ['a page above the limit', { items: [1, 2], nextCursor: null }],
      ['a cursor of the wrong type', { items: [], nextCursor: 5 }]
    ])('answers auth.internal for %s', async (_name, answer) => {
      const registry = await seeded()
      Object.assign(registry, { list: jest.fn().mockResolvedValue(answer) })

      await expect(serviceOf(registry).listTenants({ limit: 1 }, PLATFORM)).rejects.toMatchObject({
        response: { error: { code: 'auth.internal' } }
      })
    })

    it.each([
      ['a null page', null],
      ['an undefined page', undefined],
      ['a page holding a null row', { items: [null], nextCursor: null }],
      ['a page whose items are not a list', { items: { length: 0 }, nextCursor: null }]
    ])('answers auth.internal with no cause for %s', async (_name, answer) => {
      const registry = await seeded()
      Object.assign(registry, { list: jest.fn().mockResolvedValue(answer) })

      const failure = await serviceOf(registry)
        .listTenants({ limit: 1 }, PLATFORM)
        .catch((error: unknown) => error)

      expect(code(failure)).toMatchObject({ error: { code: 'auth.internal' } })
      expect((failure as Error).cause).toBeUndefined()
    })

    // `map` skips a hole, so a sparse page or a sparse domain list must be copied before it is read.
    it.each([
      ['a hole in the items', (row: unknown) => ({ items: new Array<unknown>(1), row })],
      [
        'a hole in the domains of a row',
        (row: unknown) => ({ items: [{ ...(row as object), domains: new Array<string>(1) }] })
      ]
    ])('answers auth.internal for %s', async (_name, page) => {
      const registry = await seeded()
      const row = await registry.findById('acme-id')
      Object.assign(registry, {
        list: jest.fn().mockResolvedValue({ ...page(row), nextCursor: null })
      })

      await expect(serviceOf(registry).listTenants({ limit: 5 }, PLATFORM)).rejects.toMatchObject({
        response: { error: { code: 'auth.internal' } }
      })
    })

    it('answers auth.internal for a page of valid rows above the limit', async () => {
      const registry = await seeded()
      const rows = [await registry.findById('acme-id'), await registry.findById('beta-id')]
      Object.assign(registry, {
        list: jest.fn().mockResolvedValue({ items: rows, nextCursor: null })
      })

      await expect(serviceOf(registry).listTenants({ limit: 1 }, PLATFORM)).rejects.toMatchObject({
        response: { error: { code: 'auth.internal' } }
      })
    })

    it('accepts a search, a cursor and a limit at exactly their ceilings', async () => {
      const registry = await seeded()
      const list = jest.fn().mockResolvedValue({ items: [], nextCursor: null })
      Object.assign(registry, { list })
      const search = 'a'.repeat(63)
      const cursor = 'c'.repeat(4096)

      await expect(
        serviceOf(registry).listTenants({ search, cursor, limit: 100 }, PLATFORM)
      ).resolves.toEqual({ items: [], nextCursor: null })
      expect(list).toHaveBeenCalledWith(expect.objectContaining({ search, cursor, limit: 100 }))
    })

    it('wraps a page whose accessor throws as auth.internal', async () => {
      const registry = await seeded()
      const hostile = {}
      Object.defineProperty(hostile, 'items', {
        get() {
          throw new Error('boom')
        }
      })
      Object.assign(registry, { list: jest.fn().mockResolvedValue(hostile) })

      await expect(serviceOf(registry).listTenants({}, PLATFORM)).rejects.toMatchObject({
        response: { error: { code: 'auth.internal' } }
      })
    })

    it('treats a page with an undefined cursor as the last page', async () => {
      const registry = await seeded()
      Object.assign(registry, { list: jest.fn().mockResolvedValue({ items: [] }) })

      await expect(serviceOf(registry).listTenants({}, PLATFORM)).resolves.toEqual({
        items: [],
        nextCursor: null
      })
    })
  })

  describe('getTenant', () => {
    it('returns a copy that shares nothing with the registry row', async () => {
      const registry = await seeded()
      const stored = (await registry.findById('acme-id'))!
      const tenant = await serviceOf(registry).getTenant({ tenantId: 'acme-id' }, PLATFORM)

      expect(tenant).toEqual(stored)
      expect(tenant.createdAt).not.toBe(stored.createdAt)
      expect(tenant.domains).not.toBe(stored.domains)
      expect(tenant.metadata).not.toBe(stored.metadata)
    })

    it('keeps a metadata entry whose key is __proto__ as an own entry', async () => {
      const registry = await seeded()
      const metadata = JSON.parse('{"__proto__":"kept","plan":"free"}') as Record<string, string>
      const row = { ...(await registry.findById('acme-id'))!, metadata }
      Object.assign(registry, { findById: jest.fn().mockResolvedValue(row) })

      const tenant = await serviceOf(registry).getTenant({ tenantId: 'acme-id' }, PLATFORM)

      expect(Object.keys(tenant.metadata).sort()).toEqual(['__proto__', 'plan'])
      expect(Object.getPrototypeOf(tenant.metadata)).toBe(Object.prototype)
    })

    it('returns a tenant that has no host label', async () => {
      const registry = await seeded()
      const row = { ...(await registry.findById('acme-id'))!, hostLabel: null }
      Object.assign(registry, { findById: jest.fn().mockResolvedValue(row) })

      await expect(
        serviceOf(registry).getTenant({ tenantId: 'acme-id' }, PLATFORM)
      ).resolves.toMatchObject({ hostLabel: null })
    })

    it('answers tenant_not_found whatever the status', async () => {
      await expect(
        serviceOf(await seeded()).getTenant({ tenantId: 'nobody' }, PLATFORM)
      ).rejects.toMatchObject({ response: { error: { code: 'auth.tenant_not_found' } } })
    })

    it.each([
      ['a non-object', 'x'],
      ['a missing id', {}],
      ['an empty id', { tenantId: '' }],
      ['an id above 128 characters', { tenantId: 'a'.repeat(129) }],
      ['an id with a control character', { tenantId: 'a\u0000b' }]
    ])('refuses %s with auth.validation', async (_name, input) => {
      await expect(
        callWith(serviceOf(await seeded()), 'getTenant', [input, PLATFORM])
      ).rejects.toMatchObject({ response: { error: { code: 'auth.validation' } } })
    })

    it('answers feature_not_configured with no registry', async () => {
      await expect(
        serviceOf(undefined).getTenant({ tenantId: 'x' }, PLATFORM)
      ).rejects.toMatchObject({ response: { error: { code: 'auth.feature_not_configured' } } })
    })

    it('answers registry_unavailable when the registry fails', async () => {
      const registry = await seeded()
      jest.spyOn(registry, 'findById').mockRejectedValue(new Error('down'))

      await expect(
        serviceOf(registry).getTenant({ tenantId: 'acme-id' }, PLATFORM)
      ).rejects.toMatchObject({
        response: { error: { code: 'auth.tenant_registry_unavailable' } },
        cause: expect.objectContaining({ message: 'down' })
      })
    })

    const GOOD = {
      id: 'acme-id',
      hostLabel: 'acme',
      domains: ['a.example'],
      displayName: 'Acme',
      status: 'active',
      createdAt: new Date('2026-01-01T00:00:00Z'),
      suspendedAt: null,
      deletionScheduledFor: null,
      metadata: {},
      version: 1
    }

    it.each([
      ['a row that is not an object', 'x'],
      ['an empty id', { ...GOOD, id: '' }],
      ['a label of the wrong type', { ...GOOD, hostLabel: 5 }],
      ['an empty label', { ...GOOD, hostLabel: '' }],
      ['domains that are not a list', { ...GOOD, domains: 'a' }],
      ['a domain that is not text', { ...GOOD, domains: [1] }],
      ['an unknown status', { ...GOOD, status: 'zombie' }],
      ['a status of the wrong type', { ...GOOD, status: 1 }],
      ['a created date that is not a date', { ...GOOD, createdAt: '2026-01-01' }],
      ['an invalid created date', { ...GOOD, createdAt: new Date('x') }],
      ['a suspension date that is not a date', { ...GOOD, suspendedAt: 'x' }],
      ['metadata that is not an object', { ...GOOD, metadata: [] }],
      ['null metadata', { ...GOOD, metadata: null }],
      ['a metadata value that is not text', { ...GOOD, metadata: { a: 1 } }],
      ['a version of zero', { ...GOOD, version: 0 }],
      ['a fractional version', { ...GOOD, version: 1.5 }],
      ['a version of the wrong type', { ...GOOD, version: '1' }]
    ])('answers auth.internal for %s', async (_name, row) => {
      const registry = await seeded()
      Object.assign(registry, { findById: jest.fn().mockResolvedValue(row) })

      await expect(
        serviceOf(registry).getTenant({ tenantId: 'acme-id' }, PLATFORM)
      ).rejects.toMatchObject({ response: { error: { code: 'auth.internal' } } })
    })

    it.each([
      ['a text row', 'x'],
      ['a numeric row', 7]
    ])('answers auth.internal with no cause for %s', async (_name, row) => {
      const registry = await seeded()
      Object.assign(registry, { findById: jest.fn().mockResolvedValue(row) })

      const failure = await serviceOf(registry)
        .getTenant({ tenantId: 'acme-id' }, PLATFORM)
        .catch((error: unknown) => error)

      expect(code(failure)).toMatchObject({ error: { code: 'auth.internal' } })
      expect((failure as Error).cause).toBeUndefined()
    })

    it('keeps the domains of a row as a copy', async () => {
      const registry = await seeded()
      const row = { ...GOOD, domains: ['a.example', 'b.example'] }
      Object.assign(registry, { findById: jest.fn().mockResolvedValue(row) })

      const tenant = await serviceOf(registry).getTenant({ tenantId: 'acme-id' }, PLATFORM)

      expect(tenant.domains).toEqual(['a.example', 'b.example'])
      expect(tenant.domains).not.toBe(row.domains)
    })

    it('wraps a thrown accessor as auth.internal, keeping the cause', async () => {
      const registry = await seeded()
      const hostile = { ...GOOD }
      Object.defineProperty(hostile, 'displayName', {
        get() {
          throw new Error('boom')
        }
      })
      Object.assign(registry, { findById: jest.fn().mockResolvedValue(hostile) })

      await expect(
        serviceOf(registry).getTenant({ tenantId: 'acme-id' }, PLATFORM)
      ).rejects.toMatchObject({
        response: { error: { code: 'auth.internal' } },
        cause: expect.objectContaining({ message: 'boom' })
      })
    })
  })

  describe('countTenants', () => {
    it('answers feature_not_configured with no registry and with no countByStatus method', async () => {
      const bare: ITenantRegistry = {
        findById: jest.fn(),
        findByHostLabel: jest.fn(),
        findByDomain: jest.fn()
      }

      for (const [registry, missing] of [
        [undefined, ['registry']],
        [bare, ['countByStatus']]
      ] as const) {
        await expect(serviceOf(registry).countTenants(PLATFORM)).rejects.toMatchObject({
          response: { error: { code: 'auth.feature_not_configured', details: { missing } } }
        })
      }
    })

    it('answers registry_unavailable when the registry fails', async () => {
      const registry = await seeded()
      Object.assign(registry, { countByStatus: jest.fn().mockRejectedValue(new Error('down')) })

      await expect(serviceOf(registry).countTenants(PLATFORM)).rejects.toMatchObject({
        response: { error: { code: 'auth.tenant_registry_unavailable' } }
      })
    })

    it('wraps a tally whose accessor throws as auth.internal', async () => {
      const registry = await seeded()
      const hostile = {}
      Object.defineProperty(hostile, 'active', {
        get() {
          throw new Error('boom')
        }
      })
      Object.assign(registry, { countByStatus: jest.fn().mockResolvedValue(hostile) })

      await expect(serviceOf(registry).countTenants(PLATFORM)).rejects.toMatchObject({
        response: { error: { code: 'auth.internal' } }
      })
    })

    it.each([
      ['a non-object', null],
      ['a missing status', { active: 1, suspended: 0 }],
      ['a negative count', { active: -1, suspended: 0, pending_deletion: 0 }],
      ['a fractional count', { active: 1.5, suspended: 0, pending_deletion: 0 }],
      ['a count of the wrong type', { active: '1', suspended: 0, pending_deletion: 0 }]
    ])('answers auth.internal for %s', async (_name, answer) => {
      const registry = await seeded()
      Object.assign(registry, { countByStatus: jest.fn().mockResolvedValue(answer) })

      await expect(serviceOf(registry).countTenants(PLATFORM)).rejects.toMatchObject({
        response: { error: { code: 'auth.internal' } }
      })
    })
  })
  // Scenario: each status write is called through the service. Expected: it reaches the status actions and
  // answers the stored row, so the service is a thin delegate with no rule of its own.
  describe('the status writes', () => {
    it('suspends, resumes, schedules and cancels through the status actions', async () => {
      const registry = await seeded()
      const hooks = { onAdminAction: (): Promise<void> => Promise.resolve() }
      const options = optionsOf('observe')
      const service = new TenantAdminService(
        options,
        registry,
        new TenantAdminActions(options, new AdminAuditRunner(hooks), undefined, registry),
        new TenantStatusActions(options, new AdminAuditRunner(hooks), undefined, registry)
      )
      const id = { tenantId: 'acme-id' }

      await expect(service.suspendTenant(id, PLATFORM)).resolves.toMatchObject({
        status: 'suspended'
      })
      await expect(service.resumeTenant(id, PLATFORM)).resolves.toMatchObject({ status: 'active' })
      await expect(
        service.scheduleTenantDeletion(
          { ...id, deleteAfter: new Date(Date.now() + 86_400_000) },
          PLATFORM
        )
      ).resolves.toMatchObject({ status: 'pending_deletion' })
      await expect(service.cancelTenantDeletion(id, PLATFORM)).resolves.toMatchObject({
        status: 'active'
      })
    })
  })
})
