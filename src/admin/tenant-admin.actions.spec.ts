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

import { createInMemoryTenantRegistry } from '../testing/in-memory-tenant-registry'
import type { ResolvedOptions } from '../server/config/resolved-options'
import { AdminAuditRunner } from './admin-audit-runner'
import { TenantAdminActions } from './tenant-admin.actions'
import type { CreateTenantInput } from './tenant-admin.actions'
import type { Harness, Setup } from '../__tests__/tenant-admin.fixtures'
import {
  NEW_TENANT,
  OWNER_OF_ACME,
  PLATFORM,
  SYSTEM,
  code,
  failure,
  harness,
  rejected,
  tenantRow
} from '../__tests__/tenant-admin.fixtures'

describe('TenantAdminActions — who may write', () => {
  // Scenario: an actor that is not on the platform plane, table-driven over the tenant writes. Expected:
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

  // Scenario: a `tenantId` planted on Object.prototype equal to the dashboard owner's own tenant. Expected: still
  // `auth.forbidden`, since the scope itself says platform only; nothing is written and the key is removed.
  it.each([
    ['createTenant', (h: Harness) => h.service.createTenant(NEW_TENANT, OWNER_OF_ACME)],
    [
      'updateTenant',
      (h: Harness) => h.service.updateTenant('acme-id', 1, { displayName: 'New' }, OWNER_OF_ACME)
    ]
  ])(
    '%s refuses the owner when the tenant id is planted on Object.prototype',
    async (_name, call) => {
      const h = harness()
      Object.assign(Object.prototype, { tenantId: OWNER_OF_ACME.tenantId })
      try {
        await expect(call(h)).rejects.toMatchObject(rejected('auth.forbidden'))

        expect(h.order).toEqual([])
      } finally {
        Reflect.deleteProperty(Object.prototype, 'tenantId')
      }
    }
  )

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
  // 62 characters, a dot, four times, then a two-character label: 4 * 63 + 2 = 254 (253 with one).
  const LABELS_62 = ('a'.repeat(62) + '.').repeat(4)
  const DOMAIN_254 = `${LABELS_62}ab`
  class Holder {
    constructor(fields: object) {
      Object.assign(this, fields)
    }
  }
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
    ['a label that ends with an underscore', { ...NEW_TENANT, hostLabel: 'acme_' }],
    ['129 emoji as a display name', { ...NEW_TENANT, displayName: '😀'.repeat(129) }],
    ['a display name of spaces and tabs', { ...NEW_TENANT, displayName: ' \t \n ' }],
    ['a domain name of 254 characters', { ...NEW_TENANT, domains: [DOMAIN_254] }],
    ['an instance of a class as the input', new Holder(NEW_TENANT)],
    ['an instance of a class as the metadata', { ...NEW_TENANT, metadata: new Holder({ k: 'v' }) }],
    ['a reserved label', { ...NEW_TENANT, hostLabel: 'www' }],
    ['a reserved label in capitals', { ...NEW_TENANT, hostLabel: 'WWW' }],
    ['a punycode label', { ...NEW_TENANT, hostLabel: 'xn--bcher-kva' }],
    ['a label that is not a string', { ...NEW_TENANT, hostLabel: 7 }],
    ['an unknown field', { ...NEW_TENANT, status: 'suspended' }],
    ['a non-object input', 'acme'],
    ['an array input', []],
    ['an object with a foreign prototype', Object.create({ id: 'acme-id' })],
    ['an object with a symbol key', { ...NEW_TENANT, [Symbol('x')]: 1 }],
    // A getter is refused, never read as absent.
    [
      'a field given as a getter',
      Object.defineProperty({ ...NEW_TENANT }, 'hostLabel', {
        get: () => 'acme',
        enumerable: true
      })
    ],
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
    ['an empty metadata key', { ...NEW_TENANT, metadata: { '': 'v' } }],
    ['a metadata key of 65 emoji', { ...NEW_TENANT, metadata: { ['😀'.repeat(65)]: 'v' } }],
    ['a metadata value of 513 emoji', { ...NEW_TENANT, metadata: { k: '😀'.repeat(513) } }]
  ])('createTenant refuses %s', async (_name, input) => {
    const h = harness()

    await expect(
      h.service.createTenant(input as CreateTenantInput, PLATFORM)
    ).rejects.toMatchObject(rejected('auth.validation'))

    expect(h.order).toEqual([])
  })

  // Scenario: the base domain and every name under it belong to the host labels. Expected: refused on a create
  // and on an update; a name that only ends with the same text, with no dot before it, and a name under
  // another domain are accepted.
  it('accepts an input object that has no prototype', async () => {
    const h = harness()
    const bare = Object.assign(Object.create(null) as object, NEW_TENANT)

    await expect(
      h.service.createTenant(bare as CreateTenantInput, PLATFORM)
    ).resolves.toMatchObject({
      id: 'acme-id'
    })
  })

  it.each([
    ['the base domain itself', 'app.example.org'],
    ['a name one level under it', 'acme.app.example.org'],
    ['a name two levels under it', 'a.b.app.example.org']
  ])('refuses %s as a domain', async (_name, domain) => {
    const h = harness({ baseDomain: 'app.example.org' })

    await expect(
      h.service.createTenant({ ...NEW_TENANT, domains: [domain] }, PLATFORM)
    ).rejects.toMatchObject(rejected('auth.validation'))
    await expect(
      h.service.updateTenant('acme-id', 1, { domains: [domain] }, PLATFORM)
    ).rejects.toMatchObject(rejected('auth.validation'))

    expect(h.order).toEqual([])
  })

  // Scenario: metadata that holds a getter, enumerable or not, beside a normal key, on a create and on an
  // update. Expected: `auth.validation`, the getter never runs and nothing is written.
  it.each([true, false])(
    'refuses metadata with a getter (enumerable: %s), running none, and writes nothing',
    async (enumerable) => {
      const h = harness()
      let reads = 0
      const metadata = Object.defineProperty({ plan: 'free' }, 'tier', {
        get: () => ((reads += 1), 'gold'),
        enumerable
      })

      await expect(
        h.service.createTenant({ ...NEW_TENANT, metadata }, PLATFORM)
      ).rejects.toMatchObject(rejected('auth.validation'))
      await expect(
        h.service.updateTenant('acme-id', 1, { metadata }, PLATFORM)
      ).rejects.toMatchObject(rejected('auth.validation'))

      expect(reads).toBe(0)
      expect(h.order).toEqual([])
    }
  )

  // Scenario: metadata with a non-enumerable string value beside a normal key. Expected: both keys are stored
  // by a create and by an update, none dropped.
  it('stores a non-enumerable metadata value like any other', async () => {
    const h = harness()
    const metadata = Object.defineProperty({ plan: 'free' }, 'tier', {
      value: 'gold',
      enumerable: false
    })
    const both = { plan: 'free', tier: 'gold' }

    await expect(
      h.service.createTenant({ ...NEW_TENANT, metadata }, PLATFORM)
    ).resolves.toMatchObject({ metadata: both })
    await expect(
      h.service.updateTenant('acme-id', 1, { metadata }, PLATFORM)
    ).resolves.toMatchObject({
      metadata: both
    })
  })

  it('refuses a patch whose field is a getter, and writes nothing', async () => {
    const h = harness()
    const patch = Object.defineProperty({ displayName: 'New' }, 'hostLabel', {
      get: () => 'fresh',
      enumerable: true
    })

    await expect(h.service.updateTenant('acme-id', 1, patch, PLATFORM)).rejects.toMatchObject(
      rejected('auth.validation')
    )

    expect(h.order).toEqual([])
  })

  it('refuses no domain when the module has no base domain, whatever the name ends with', async () => {
    const h = harness()
    const domains = ['acme.null', 'acme.example.org']

    await expect(
      h.service.createTenant({ ...NEW_TENANT, domains }, PLATFORM)
    ).resolves.toMatchObject({ domains })
  })

  it('accepts a domain that only ends with the base domain text, or sits under another', async () => {
    const h = harness({ baseDomain: 'app.example.org' })
    const domains = ['notapp.example.org', 'acme.example.com', 'example.org']

    await expect(
      h.service.createTenant({ ...NEW_TENANT, domains }, PLATFORM)
    ).resolves.toMatchObject({ domains })
  })

  // Scenario: the bounds themselves. Expected: accepted.
  it('accepts the largest allowed metadata, domains and names', async () => {
    const h = harness()
    const metadata = Object.fromEntries(
      Array.from({ length: 20 }, (_v, i) => [
        `${'k'.repeat(62)}${String(i).padStart(2, '0')}`,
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

    expect(Object.keys(metadata)).toHaveLength(20)
    expect(Object.keys(metadata).every((key) => key.length === 64)).toBe(true)
    expect(row.metadata).toEqual(metadata)
    expect(row.displayName).toBe('n'.repeat(128))
    expect(row.domains).toHaveLength(10)
    expect(row.hostLabel).toBeNull()
  })

  // Scenario: the edges of each bound. Expected: the value is accepted and the returned row carries exactly the
  // fields sent, so a value that is cut or changed on the way in fails the case.
  it.each([
    ['a domain name of 253 characters', { domains: [`${LABELS_62}a`] }],
    ['a last label of one character', { domains: ['example.c'] }],
    ['a last label of two characters', { domains: ['example.co'] }],
    ['a last label of four characters', { domains: ['example.info'] }],
    ['128 emoji as a display name', { displayName: '😀'.repeat(128) }],
    ['128 letters as a display name', { displayName: 'n'.repeat(128) }],
    ['20 metadata keys', { metadata: many(20) }],
    ['a metadata key of 64 emoji', { metadata: { ['😀'.repeat(64)]: 'v' } }],
    ['a metadata value of 512 emoji', { metadata: { k: '😀'.repeat(512) } }]
  ])('createTenant accepts %s', async (_name, fields) => {
    const h = harness()

    await expect(
      h.service.createTenant({ ...NEW_TENANT, ...fields }, PLATFORM)
    ).resolves.toMatchObject({ id: 'acme-id', ...fields })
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
    ['a malformed value', 1, { hostLabel: 'A' }],
    ['a punycode label', 1, { hostLabel: 'xn--bcher-kva' }]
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
    expect(h.remembered).toEqual([true])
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

  // Scenario: a create without a host label. Expected: the event says so.
  it('records a create without a host label as such', async () => {
    const h = harness()

    await h.service.createTenant({ id: 'acme-id', displayName: 'Acme' }, PLATFORM)

    expect(h.events[0]?.details).toMatchObject({ hasHostLabel: false })
  })

  // Scenario: a patch whose fields are not in alphabetical order when read. Expected: the event lists
  // them sorted, whatever the order of the keys.
  it('lists the fields of an update in alphabetical order', async () => {
    const h = harness()
    await h.service.createTenant(NEW_TENANT, PLATFORM)
    h.events.length = 0

    await h.service.updateTenant('acme-id', 1, { hostLabel: 'other', domains: [] }, PLATFORM)

    expect(h.events[0]?.details).toMatchObject({ fields: 'domains,hostLabel' })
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
    expect(h.events.at(-1)).toMatchObject({ outcome: 'failed' })
    expect(h.events.at(-1)).not.toHaveProperty(['details', 'outcomeUnknown'])
  })

  // Scenario: the registry throws. Expected: 503 with the host's error as the cause, failed recorded, and the
  // outcome marked unknown because the row may have been stored.
  it('answers 503 when the registry throws, keeping the cause', async () => {
    const { registry } = createInMemoryTenantRegistry()
    const boom = new Error('db down')
    const h = harness({ registry: { ...registry, create: () => Promise.reject(boom) } })

    const error = await failure(h.service.createTenant(NEW_TENANT, PLATFORM))

    expect(code(error)).toMatchObject({ error: { code: 'auth.tenant_registry_unavailable' } })
    expect(error.cause).toBe(boom)
    expect(h.order).toEqual(['event:requested', 'registry:create', 'event:failed'])
    expect(h.events.at(-1)).toMatchObject({ outcome: 'failed', details: { outcomeUnknown: true } })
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
    h.remembered.length = 0
    return h
  }

  // Scenario: a change. Expected: the new row at version 2, the cache written with that row.
  it('applies the patch, bumps the version and writes the cache', async () => {
    const h = await created()

    const row = await h.service.updateTenant('acme-id', 1, { displayName: 'Acme 2' }, PLATFORM)

    expect(row).toMatchObject({ displayName: 'Acme 2', version: 2, status: 'active' })
    expect(h.remembered).toEqual([false])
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

  describe('frees the old host label at once and keeps no redirect from it', () => {
    // Scenario: a tenant changes its label. Expected: the old label resolves to nothing from the
    // same instant, the new one to the tenant, and another tenant may take the old label.
    it('resolves the old label to nothing and the new label to the tenant', async () => {
      const h = await created()

      await h.service.updateTenant('acme-id', 1, { hostLabel: 'acme-new' }, PLATFORM)

      await expect(h.registry.findByHostLabel('acme')).resolves.toBeNull()
      await expect(h.registry.findByHostLabel('acme-new')).resolves.toMatchObject({
        id: 'acme-id'
      })
    })

    it('lets another tenant take the label that was released', async () => {
      const h = await created()
      await h.service.updateTenant('acme-id', 1, { hostLabel: 'acme-new' }, PLATFORM)

      await h.service.createTenant(
        { id: 'beta-id', displayName: 'Beta', hostLabel: 'acme' },
        PLATFORM
      )

      await expect(h.registry.findByHostLabel('acme')).resolves.toMatchObject({ id: 'beta-id' })
    })
  })

  // Scenario: no such tenant. Expected: 404, failed recorded, no cache write.
  it('answers 404 for a tenant that does not exist', async () => {
    const h = harness()

    await expect(
      h.service.updateTenant('ghost-id', 1, { displayName: 'N' }, PLATFORM)
    ).rejects.toMatchObject(rejected('auth.tenant_not_found'))

    expect(h.order).toEqual(['event:requested', 'registry:update', 'event:failed'])
    expect(h.events.at(-1)).toMatchObject({ outcome: 'failed' })
    expect(h.events.at(-1)).not.toHaveProperty(['details', 'outcomeUnknown'])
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
    expect(h.events.at(-1)).toMatchObject({ outcome: 'failed' })
    expect(h.events.at(-1)).not.toHaveProperty(['details', 'outcomeUnknown'])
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

    expect(h.events.at(-1)).toMatchObject({ outcome: 'failed', details: { outcomeUnknown: true } })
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
