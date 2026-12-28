/**
 * @fileoverview The tenant writes: who may call, what is validated, the order of the steps, the audit
 * trail and what happens when the registry or the cache fails.
 *
 * @layer Test
 */

import { AUTH_ERROR_CODES, AuthException } from '@bymax-one/nest-auth'
import type {
  AdminAuditEvent,
  AuthTenant,
  IAuthHooks,
  ITenantRegistry,
  TenantGateService
} from '@bymax-one/nest-auth'

import type { ResolvedOptions } from '../server/config/resolved-options'
import { stubOf } from '../server/__tests__/stub-of'
import { createInMemoryTenantRegistry } from '../testing/in-memory-tenant-registry'
import { AdminAuditRunner } from './admin-audit-runner'
import { TenantAdminActions } from './tenant-admin.actions'
import type { CreateTenantInput } from './tenant-admin.actions'
import { TenantAdminService } from './tenant-admin.service'

const PLATFORM = { plane: 'platform', userId: 'staff-1', role: 'SUPER' } as const
const SYSTEM = { system: true, name: 'bootstrap' } as const
const OWNER_OF_ACME = {
  plane: 'dashboard',
  userId: 'u1',
  role: 'owner',
  tenantId: 'acme-id'
} as const

const NEW_TENANT: CreateTenantInput = { id: 'acme-id', displayName: 'Acme', hostLabel: 'acme' }

interface Setup {
  /** `none` leaves `onAdminAction` unset; `throws` makes it reject; `ok` records. */
  hook?: 'ok' | 'none' | 'throws'
  registry?: ITenantRegistry | null
  /** Makes `gate.remember` reject. */
  cacheFails?: boolean
  baseDomain?: string | null
  reservedLabels?: string[]
}

interface Harness {
  readonly service: TenantAdminService
  readonly registry: ITenantRegistry
  /** Everything that happened, in order: `event:<outcome>`, `registry:<method>`, `cache:<id>`. */
  readonly order: string[]
  readonly events: AdminAuditEvent[]
  /** Flip `fails` to make the next cache writes reject. */
  readonly cache: { fails: boolean }
}

/** Wraps a registry so each write and the id read is appended to `order`; `null` stays `null`. */
function recordingRegistry(base: ITenantRegistry | null, order: string[]): ITenantRegistry | null {
  if (base === null) return null
  return {
    findById: (id) => (order.push('registry:findById'), base.findById(id)),
    findByHostLabel: (l) => base.findByHostLabel(l),
    findByDomain: (d) => base.findByDomain(d),
    ...(base.create === undefined
      ? {}
      : { create: (row) => (order.push('registry:create'), base.create!(row)) }),
    ...(base.update === undefined
      ? {}
      : {
          update: (id, v, patch) => (order.push('registry:update'), base.update!(id, v, patch))
        })
  }
}

/** The audit hook of a setup: absent, rejecting, or recording each outcome into `order` and `events`. */
function recordingHooks(setup: Setup, order: string[], events: AdminAuditEvent[]): IAuthHooks {
  if (setup.hook === 'none') return {}
  return {
    onAdminAction: (event: AdminAuditEvent): Promise<void> => {
      order.push(`event:${event.outcome}`)
      events.push(event)
      return setup.hook === 'throws' ? Promise.reject(new Error('audit down')) : Promise.resolve()
    }
  }
}

/** A gate whose `remember` appends `cache:<id>` to `order` and rejects while `cache.fails` is set. */
function recordingGate(
  setup: Setup,
  order: string[],
  cache: { fails: boolean }
): TenantGateService {
  return stubOf<TenantGateService>({
    baseDomain: setup.baseDomain ?? null,
    remember: jest.fn((row: AuthTenant) => {
      order.push(`cache:${row.id}`)
      return cache.fails
        ? Promise.reject(new AuthException(AUTH_ERROR_CODES.TENANT_REGISTRY_UNAVAILABLE))
        : Promise.resolve()
    })
  })
}

/** A service over the in-memory registry, recording audit events, registry calls and cache writes in one list. */
function harness(setup: Setup = {}): Harness {
  const order: string[] = []
  const events: AdminAuditEvent[] = []
  const { registry: memory } = createInMemoryTenantRegistry()
  const base = setup.registry === undefined ? memory : setup.registry
  const registry = recordingRegistry(base, order)
  const cache = { fails: setup.cacheFails === true }
  const options: Pick<ResolvedOptions, 'tenants'> = {
    tenants: {
      mode: 'observe',
      reservedLabels: setup.reservedLabels ?? ['www'],
      cacheTtlSeconds: 30,
      minDeletionDelayDays: 0
    }
  }
  const actions = new TenantAdminActions(
    options,
    new AdminAuditRunner(recordingHooks(setup, order, events)),
    recordingGate(setup, order, cache),
    registry
  )
  return {
    service: new TenantAdminService(options, registry, actions),
    registry: base ?? memory,
    order,
    events,
    cache
  }
}

function code(error: unknown): unknown {
  return (error as AuthException).getResponse()
}

async function failure(promise: Promise<unknown>): Promise<AuthException> {
  try {
    await promise
  } catch (error) {
    return error as AuthException
  }
  throw new Error('expected the call to fail')
}

const rejected = (code: string): { response: { error: { code: string } } } => ({
  response: { error: { code } }
})

describe('TenantAdminActions — who may write', () => {
  // Scenario: an actor that is not on the platform plane, table-driven over the S3a writes. Expected:
  // `auth.forbidden`, the registry and the audit hook untouched.
  it.each([
    ['createTenant', (h: Harness) => h.service.createTenant(NEW_TENANT, OWNER_OF_ACME)],
    [
      'updateTenant',
      (h: Harness) => h.service.updateTenant('acme-id', 1, { displayName: 'New' }, OWNER_OF_ACME)
    ]
  ])('%s refuses a dashboard owner of the same tenant', async (_name, call) => {
    const h = harness()

    await expect(call(h)).rejects.toMatchObject(rejected('auth.forbidden'))

    expect(h.order).toEqual([])
  })

  it.each([
    ['a platform administrator', PLATFORM],
    ['a system caller', SYSTEM]
  ])('lets %s create', async (_name, actor) => {
    const h = harness()

    await expect(h.service.createTenant(NEW_TENANT, actor)).resolves.toMatchObject({
      id: 'acme-id'
    })
  })
})

describe('TenantAdminActions — input', () => {
  const LONG = 'x'.repeat(129)
  const many = (n: number): Record<string, string> =>
    Object.fromEntries(Array.from({ length: n }, (_v, i) => [`k${i}`, 'v']))

  // Scenario: each malformed field. Expected: `auth.validation`, nothing written, no event.
  it.each<[string, unknown]>([
    ['an empty id', { ...NEW_TENANT, id: '' }],
    ['an id that starts with a tilde', { ...NEW_TENANT, id: '~acme' }],
    ['an id of 129 characters', { ...NEW_TENANT, id: LONG }],
    ['an id with a control character', { ...NEW_TENANT, id: 'a\nb' }],
    ['a blank display name', { ...NEW_TENANT, displayName: '   ' }],
    ['a display name of 129 characters', { ...NEW_TENANT, displayName: LONG }],
    ['a display name with a control character', { ...NEW_TENANT, displayName: 'a\u0007' }],
    ['a missing display name', { id: 'acme-id' }],
    ['an upper case label', { ...NEW_TENANT, hostLabel: 'Acme' }],
    ['a label of two characters', { ...NEW_TENANT, hostLabel: 'ab' }],
    ['a label with an underscore', { ...NEW_TENANT, hostLabel: 'a_b' }],
    ['a reserved label', { ...NEW_TENANT, hostLabel: 'www' }],
    ['a label that is not a string', { ...NEW_TENANT, hostLabel: 7 }],
    ['an unknown field', { ...NEW_TENANT, status: 'suspended' }],
    ['a non-object input', 'acme'],
    ['an array input', []],
    ['an object with a foreign prototype', Object.create({ id: 'acme-id' })],
    ['an object with a symbol key', { ...NEW_TENANT, [Symbol('x')]: 1 }],
    [
      'eleven domains',
      { ...NEW_TENANT, domains: Array.from({ length: 11 }, (_v, i) => `d${i}.example.org`) }
    ],
    ['an upper case domain', { ...NEW_TENANT, domains: ['Acme.example.org'] }],
    ['a domain with a port', { ...NEW_TENANT, domains: ['acme.example.org:8443'] }],
    ['a wildcard domain', { ...NEW_TENANT, domains: ['*.example.org'] }],
    ['a single-label domain', { ...NEW_TENANT, domains: ['localhost'] }],
    ['a repeated domain', { ...NEW_TENANT, domains: ['a.example.org', 'a.example.org'] }],
    // `map` skips a hole, so without the check a sparse list would pass as one that holds nothing.
    ['a domain list with a hole', { ...NEW_TENANT, domains: new Array<string>(1) }],
    ['domains that are not a list', { ...NEW_TENANT, domains: 'a.example.org' }],
    ['21 metadata keys', { ...NEW_TENANT, metadata: many(21) }],
    ['a metadata key of 65 characters', { ...NEW_TENANT, metadata: { ['k'.repeat(65)]: 'v' } }],
    ['a metadata value of 513 characters', { ...NEW_TENANT, metadata: { k: 'v'.repeat(513) } }],
    ['a metadata value that is not a string', { ...NEW_TENANT, metadata: { k: 1 } }],
    ['an empty metadata key', { ...NEW_TENANT, metadata: { '': 'v' } }]
  ])('createTenant refuses %s', async (_name, input) => {
    const h = harness()

    await expect(
      h.service.createTenant(input as CreateTenantInput, PLATFORM)
    ).rejects.toMatchObject(rejected('auth.validation'))

    expect(h.order).toEqual([])
  })

  // Scenario: a name directly under the base domain belongs to a host label. Expected: refused; a deeper
  // name, or one under another domain, is accepted.
  it('accepts an input object that has no prototype', async () => {
    const h = harness()
    const bare = Object.assign(Object.create(null) as object, NEW_TENANT)

    await expect(
      h.service.createTenant(bare as CreateTenantInput, PLATFORM)
    ).resolves.toMatchObject({
      id: 'acme-id'
    })
  })

  it('refuses a domain that equals <label>.<baseDomain> and accepts the others', async () => {
    const h = harness({ baseDomain: 'app.example.org' })

    await expect(
      h.service.createTenant({ ...NEW_TENANT, domains: ['acme.app.example.org'] }, PLATFORM)
    ).rejects.toMatchObject(rejected('auth.validation'))
    await expect(
      h.service.createTenant(
        { ...NEW_TENANT, domains: ['a.b.app.example.org', 'acme.example.com'] },
        PLATFORM
      )
    ).resolves.toMatchObject({ domains: ['a.b.app.example.org', 'acme.example.com'] })
  })

  // Scenario: the bounds themselves. Expected: accepted.
  it('accepts the largest allowed metadata, domains and names', async () => {
    const h = harness()
    const metadata = Object.fromEntries(
      Array.from({ length: 20 }, (_v, i) => [
        `${'k'.repeat(63)}${i % 10}`.slice(0, 64),
        'v'.repeat(512)
      ])
    )

    const row = await h.service.createTenant(
      {
        id: 'i'.repeat(128),
        displayName: ' ' + 'n'.repeat(128) + ' ',
        domains: Array.from({ length: 10 }, (_v, i) => `d${i}.example.org`),
        metadata
      },
      PLATFORM
    )

    expect(row.displayName).toBe('n'.repeat(128))
    expect(row.domains).toHaveLength(10)
    expect(row.hostLabel).toBeNull()
  })

  // Scenario: a metadata key `__proto__`. Expected: stored as an own key, never as the prototype.
  it('keeps a __proto__ metadata key as data', async () => {
    const h = harness()
    const metadata = JSON.parse('{"__proto__":"x"}') as Record<string, string>

    const row = await h.service.createTenant({ ...NEW_TENANT, metadata }, PLATFORM)

    expect(Object.hasOwn(row.metadata, '__proto__')).toBe(true)
    expect(Object.getPrototypeOf(row.metadata)).toBe(Object.prototype)
  })

  // Scenario: each malformed update argument. Expected: `auth.validation`, nothing written.
  it.each<[string, unknown, unknown]>([
    ['a status in the patch', 1, { status: 'suspended' }],
    ['an id in the patch', 1, { id: 'other' }],
    ['a suspension instant in the patch', 1, { suspendedAt: new Date() }],
    ['an empty patch', 1, {}],
    ['a version of 0', 0, { displayName: 'N' }],
    ['a fractional version', 1.5, { displayName: 'N' }],
    ['a version that is a string', '1', { displayName: 'N' }],
    ['a patch that is not an object', 1, 'N'],
    ['a malformed value', 1, { hostLabel: 'A' }]
  ])('updateTenant refuses %s', async (_name, version, patch) => {
    const h = harness()

    await expect(
      h.service.updateTenant('acme-id', version as number, patch as never, PLATFORM)
    ).rejects.toMatchObject(rejected('auth.validation'))

    expect(h.order).toEqual([])
  })

  it('updateTenant refuses a malformed id', async () => {
    const h = harness()

    await expect(
      h.service.updateTenant('~acme', 1, { displayName: 'N' }, PLATFORM)
    ).rejects.toMatchObject(rejected('auth.validation'))
  })
})

describe('TenantAdminActions — the port', () => {
  // Scenario: no registry, then one without the write. Expected: 501 naming what is missing; no event.
  it('answers 501 without a registry', async () => {
    const h = harness({ registry: null })

    const error = await failure(h.service.createTenant(NEW_TENANT, PLATFORM))

    expect(code(error)).toMatchObject({
      error: { code: 'auth.feature_not_configured', details: { missing: ['registry'] } }
    })
    expect(h.order).toEqual([])
  })

  it.each([
    ['create', (h: Harness) => h.service.createTenant(NEW_TENANT, PLATFORM)],
    ['update', (h: Harness) => h.service.updateTenant('acme-id', 1, { displayName: 'N' }, PLATFORM)]
  ])('answers 501 when the registry has no %s', async (missing, call) => {
    const { registry } = createInMemoryTenantRegistry()
    const readOnly: ITenantRegistry = {
      findById: registry.findById,
      findByHostLabel: registry.findByHostLabel,
      findByDomain: registry.findByDomain
    }
    const h = harness({ registry: readOnly })

    const error = await failure(call(h))

    expect(code(error)).toMatchObject({
      error: { code: 'auth.feature_not_configured', details: { missing: [missing] } }
    })
    expect(h.order).toEqual([])
  })
})

describe('TenantAdminActions — the audit trail', () => {
  // Scenario: no hook. Expected: 503 `auth.audit_unavailable`, nothing written.
  it('refuses a write when no audit hook is configured', async () => {
    const h = harness({ hook: 'none' })

    await expect(h.service.createTenant(NEW_TENANT, PLATFORM)).rejects.toMatchObject(
      rejected('auth.audit_unavailable')
    )

    expect(h.order).toEqual([])
    await expect(h.registry.findById('acme-id')).resolves.toBeNull()
  })

  // Scenario: the hook fails on `requested`. Expected: 503 `auth.audit_failed`, nothing written.
  it('refuses a write when the hook fails on requested', async () => {
    const h = harness({ hook: 'throws' })

    await expect(h.service.createTenant(NEW_TENANT, PLATFORM)).rejects.toMatchObject(
      rejected('auth.audit_failed')
    )

    expect(h.order).toEqual(['event:requested'])
    await expect(h.registry.findById('acme-id')).resolves.toBeNull()
  })

  // Scenario: a create. Expected: requested, the write, the cache, then succeeded, in that order.
  it('records succeeded only after the registry and the cache have been written', async () => {
    const h = harness()

    await h.service.createTenant(NEW_TENANT, PLATFORM)

    expect(h.order).toEqual([
      'event:requested',
      'registry:create',
      'cache:acme-id',
      'event:succeeded'
    ])
    expect(h.events[0]).toMatchObject({
      action: 'auth.tenant.created',
      actor: { id: 'staff-1', plane: 'platform' },
      target: { type: 'tenant', id: 'acme-id' },
      outcome: 'requested',
      details: { hasHostLabel: true, domains: 0 }
    })
  })

  it('records a system caller by its name', async () => {
    const h = harness()

    await h.service.createTenant(NEW_TENANT, SYSTEM)

    expect(h.events[0]?.actor).toMatchObject({ id: 'bootstrap' })
  })

  // Scenario: an update. Expected: the event names the fields and the version, never their values.
  it('records the fields an update names and the version it expected, not their values', async () => {
    const h = harness()
    await h.service.createTenant(NEW_TENANT, PLATFORM)
    h.events.length = 0

    await h.service.updateTenant(
      'acme-id',
      1,
      { displayName: 'Secret name', metadata: { a: 'b' } },
      PLATFORM
    )

    expect(h.events.map((e) => e.outcome)).toEqual(['requested', 'succeeded'])
    expect(h.events[0]).toMatchObject({
      action: 'auth.tenant.updated',
      details: { expectedVersion: 1, fields: 'displayName,metadata' }
    })
    expect(JSON.stringify(h.events)).not.toContain('Secret name')
  })
})

describe('TenantAdminActions — createTenant', () => {
  // Scenario: a create with every field. Expected: an active tenant at version 1 with the cache written once.
  it('creates an active tenant at version 1', async () => {
    const h = harness()

    const row = await h.service.createTenant(
      { ...NEW_TENANT, domains: ['acme.example.com'], metadata: { plan: 'free' } },
      PLATFORM
    )

    expect(row).toMatchObject({
      id: 'acme-id',
      status: 'active',
      version: 1,
      hostLabel: 'acme',
      domains: ['acme.example.com'],
      metadata: { plan: 'free' },
      suspendedAt: null,
      deletionScheduledFor: null
    })
    await expect(h.registry.findById('acme-id')).resolves.toMatchObject({ version: 1 })
  })

  // Scenario: each unique field already taken. Expected: 409 naming the field; failed, never succeeded; no cache write.
  it.each([
    ['id', { id: 'taken-id', displayName: 'N' }],
    ['hostLabel', { id: 'other-id', displayName: 'N', hostLabel: 'taken' }],
    ['domain', { id: 'third-id', displayName: 'N', domains: ['taken.example.com'] }]
  ])('answers 409 naming %s when it is taken', async (field, input) => {
    const h = harness()
    await h.service.createTenant(
      { id: 'taken-id', displayName: 'T', hostLabel: 'taken', domains: ['taken.example.com'] },
      PLATFORM
    )
    h.order.length = 0

    const error = await failure(h.service.createTenant(input, PLATFORM))

    expect(code(error)).toMatchObject({
      error: { code: 'auth.tenant_conflict', details: { field } }
    })
    expect(h.order).toEqual(['event:requested', 'registry:create', 'event:failed'])
  })

  // Scenario: the registry throws. Expected: 503 with the host's error as the cause, failed recorded.
  it('answers 503 when the registry throws, keeping the cause', async () => {
    const { registry } = createInMemoryTenantRegistry()
    const boom = new Error('db down')
    const h = harness({ registry: { ...registry, create: () => Promise.reject(boom) } })

    const error = await failure(h.service.createTenant(NEW_TENANT, PLATFORM))

    expect(code(error)).toMatchObject({ error: { code: 'auth.tenant_registry_unavailable' } })
    expect(error.cause).toBe(boom)
    expect(h.order).toEqual(['event:requested', 'registry:create', 'event:failed'])
  })

  // Scenario: a registry that answers a different tenant than the one created. Expected: unavailable.
  it('treats a row for another id as unavailable', async () => {
    const { registry } = createInMemoryTenantRegistry()
    const h = harness({
      registry: { ...registry, create: (row) => registry.create({ ...row, id: 'other-id' }) }
    })

    await expect(h.service.createTenant(NEW_TENANT, PLATFORM)).rejects.toMatchObject(
      rejected('auth.tenant_registry_unavailable')
    )
    expect(h.order).not.toContain('event:succeeded')
  })

  // Scenario: a registry that answers something that is not a tenant. Expected: `auth.internal`.
  it('rejects an answer that is not a tenant row', async () => {
    const { registry } = createInMemoryTenantRegistry()
    const h = harness({
      registry: { ...registry, create: () => Promise.resolve({} as AuthTenant) }
    })

    await expect(h.service.createTenant(NEW_TENANT, PLATFORM)).rejects.toMatchObject(
      rejected('auth.internal')
    )
  })

  // Scenario: the cache write fails after the registry wrote. Expected: the caller sees the 503, the
  // tenant exists and the trail says succeeded with cacheUpdated: false; the repeat answers a collision.
  it('reports a cache failure after the write and leaves the tenant stored', async () => {
    const h = harness({ cacheFails: true })

    const error = await failure(h.service.createTenant(NEW_TENANT, PLATFORM))

    expect(code(error)).toMatchObject({ error: { code: 'auth.tenant_registry_unavailable' } })
    expect(h.order).toEqual([
      'event:requested',
      'registry:create',
      'cache:acme-id',
      'event:succeeded'
    ])
    expect(h.events[1]).toMatchObject({ outcome: 'succeeded', details: { cacheUpdated: false } })
    await expect(h.registry.findById('acme-id')).resolves.toMatchObject({ version: 1 })
    await expect(h.service.createTenant(NEW_TENANT, PLATFORM)).rejects.toMatchObject({
      response: { error: { code: 'auth.tenant_conflict', details: { field: 'id' } } }
    })
  })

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

  it('writes without a gate (no cache is kept)', async () => {
    const { registry } = createInMemoryTenantRegistry()
    const resolved: Pick<ResolvedOptions, 'tenants'> = {
      tenants: { mode: 'off', reservedLabels: [], cacheTtlSeconds: 0, minDeletionDelayDays: 0 }
    }
    const actions = new TenantAdminActions(
      resolved,
      new AdminAuditRunner({ onAdminAction: () => undefined }),
      undefined,
      registry
    )

    await expect(actions.createTenant(NEW_TENANT, PLATFORM)).resolves.toMatchObject({ version: 1 })
  })
})

describe('TenantAdminActions — updateTenant', () => {
  async function created(setup?: Setup): Promise<Harness> {
    const h = harness(setup)
    await h.service.createTenant({ ...NEW_TENANT, domains: ['acme.example.com'] }, PLATFORM)
    h.order.length = 0
    h.events.length = 0
    return h
  }

  // Scenario: a change. Expected: the new row at version 2, the cache written with that row.
  it('applies the patch, bumps the version and writes the cache', async () => {
    const h = await created()

    const row = await h.service.updateTenant('acme-id', 1, { displayName: 'Acme 2' }, PLATFORM)

    expect(row).toMatchObject({ displayName: 'Acme 2', version: 2, status: 'active' })
    expect(h.order).toEqual([
      'event:requested',
      'registry:update',
      'cache:acme-id',
      'event:succeeded'
    ])
  })

  it('replaces the domains and the label, and releases a label with null', async () => {
    const h = await created()

    const row = await h.service.updateTenant(
      'acme-id',
      1,
      { hostLabel: null, domains: ['b.example.com'] },
      PLATFORM
    )

    expect(row).toMatchObject({ hostLabel: null, domains: ['b.example.com'] })
  })

  // Scenario: no such tenant. Expected: 404, failed recorded, no cache write.
  it('answers 404 for a tenant that does not exist', async () => {
    const h = harness()

    await expect(
      h.service.updateTenant('ghost-id', 1, { displayName: 'N' }, PLATFORM)
    ).rejects.toMatchObject(rejected('auth.tenant_not_found'))

    expect(h.order).toEqual(['event:requested', 'registry:update', 'event:failed'])
  })

  // Scenario: the caller read version 1 but the row is at 2. Expected: 409 on `version`, nothing retried.
  it('answers 409 on version when the row has moved on', async () => {
    const h = await created()
    await h.service.updateTenant('acme-id', 1, { displayName: 'First' }, PLATFORM)
    h.order.length = 0

    const error = await failure(
      h.service.updateTenant('acme-id', 1, { displayName: 'Second' }, PLATFORM)
    )

    expect(code(error)).toMatchObject({
      error: { code: 'auth.tenant_conflict', details: { field: 'version' } }
    })
    expect(h.order).toEqual(['event:requested', 'registry:update', 'event:failed'])
  })

  // Scenario: a label another tenant holds. Expected: 409 naming `hostLabel`.
  it('answers 409 naming the label another tenant holds', async () => {
    const h = await created()
    await h.service.createTenant(
      { id: 'beta-id', displayName: 'Beta', hostLabel: 'beta' },
      PLATFORM
    )

    await expect(
      h.service.updateTenant('acme-id', 1, { hostLabel: 'beta' }, PLATFORM)
    ).rejects.toMatchObject({
      response: { error: { code: 'auth.tenant_conflict', details: { field: 'hostLabel' } } }
    })
  })

  it('answers 503 when the registry throws', async () => {
    const { registry } = createInMemoryTenantRegistry()
    const h = harness({
      registry: {
        ...registry,
        update: () => Promise.reject(new Error('x'))
      }
    })

    await expect(
      h.service.updateTenant('acme-id', 1, { displayName: 'N' }, PLATFORM)
    ).rejects.toMatchObject(rejected('auth.tenant_registry_unavailable'))
  })

  it('treats a row for another id as unavailable', async () => {
    const { registry } = createInMemoryTenantRegistry()
    const h = harness({
      registry: {
        ...registry,
        update: () => Promise.resolve(tenantRow('other-id'))
      }
    })

    await expect(
      h.service.updateTenant('acme-id', 1, { displayName: 'N' }, PLATFORM)
    ).rejects.toMatchObject(rejected('auth.tenant_registry_unavailable'))
  })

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

  // Scenario: the cache write fails after the registry wrote. Expected: the caller sees the 503 and the
  // change stands; repeating with the version the registry now holds rewrites the cache and succeeds.
  it('reports a cache failure after the write, and a repeat with the new version completes', async () => {
    const failing = await created()
    failing.cache.fails = true

    await expect(
      failing.service.updateTenant('acme-id', 1, { displayName: 'Acme 2' }, PLATFORM)
    ).rejects.toMatchObject(rejected('auth.tenant_registry_unavailable'))

    expect(failing.order).toEqual([
      'event:requested',
      'registry:update',
      'cache:acme-id',
      'event:succeeded'
    ])
    expect(failing.events.at(-1)).toMatchObject({ details: { cacheUpdated: false } })
    await expect(failing.registry.findById('acme-id')).resolves.toMatchObject({
      displayName: 'Acme 2',
      version: 2
    })
    failing.cache.fails = false
    failing.order.length = 0

    await expect(
      failing.service.updateTenant('acme-id', 2, { displayName: 'Acme 2' }, PLATFORM)
    ).resolves.toMatchObject({ version: 3 })

    expect(failing.order).toContain('cache:acme-id')
  })
})

function tenantRow(id: string): AuthTenant {
  return {
    id,
    hostLabel: null,
    domains: [],
    displayName: id,
    status: 'active',
    createdAt: new Date('2026-01-01T00:00:00Z'),
    suspendedAt: null,
    deletionScheduledFor: null,
    metadata: {},
    version: 2
  }
}
