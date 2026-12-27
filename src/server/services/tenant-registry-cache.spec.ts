/**
 * @fileoverview Behaviour of the shared cache in front of the tenant registry.
 *
 * @layer Test
 */

import { AUTH_ERROR_CODES } from '../errors/auth-error-codes'
import { AuthException } from '../errors/auth-exception'
import type { AuthTenant, ITenantRegistry } from '../interfaces/tenant-registry.interface'
import type { AuthRedisService } from '../redis/auth-redis.service'
import { sha256 } from '../crypto/secure-token'
import { stubOf } from '../__tests__/stub-of'
import {
  TENANT_STORE_DEADLINE_MS,
  TenantRegistryCache,
  toGateTenant
} from './tenant-registry-cache'

const ROW: AuthTenant = {
  id: 'acme-id',
  hostLabel: 'acme',
  domains: ['acme.example.org'],
  displayName: 'Acme',
  status: 'active',
  createdAt: new Date('2026-01-01T00:00:00Z'),
  suspendedAt: null,
  deletionScheduledFor: new Date('2026-12-01T00:00:00Z'),
  metadata: {},
  version: 3
}

interface Fake {
  readonly store: Map<string, string>
  readonly redis: AuthRedisService
  readonly gets: string[]
}

function fakeRedis(): Fake {
  const store = new Map<string, string>()
  const gets: string[] = []
  const redis = stubOf<AuthRedisService>({
    get: jest.fn((key: string) => {
      gets.push(key)
      return Promise.resolve(store.get(key) ?? null)
    }),
    setIfAbsent: jest.fn((key: string, value: string) => {
      if (store.has(key)) return Promise.resolve(false)
      store.set(key, value)
      return Promise.resolve(true)
    })
  })
  return { store, redis, gets }
}

function fakeRegistry(rows: AuthTenant[]): jest.Mocked<ITenantRegistry> {
  return stubOf<jest.Mocked<ITenantRegistry>>({
    findById: jest.fn((id: string) => Promise.resolve(rows.find((r) => r.id === id) ?? null)),
    findByHostLabel: jest.fn((l: string) =>
      Promise.resolve(rows.find((r) => r.hostLabel === l) ?? null)
    ),
    findByDomain: jest.fn((d: string) =>
      Promise.resolve(rows.find((r) => r.domains.includes(d)) ?? null)
    )
  })
}

const idKey = (id: string): string => `tn:id:${sha256(id)}`

describe('toGateTenant', () => {
  it('keeps the gate fields and nothing else', () => {
    expect(toGateTenant(ROW)).toEqual({
      id: 'acme-id',
      status: 'active',
      version: 3,
      hostLabel: 'acme',
      domains: ['acme.example.org'],
      deletionScheduledFor: new Date('2026-12-01T00:00:00Z')
    })
  })
})

describe('TenantRegistryCache', () => {
  it('answers a row from the store once and from the cache afterwards', async () => {
    const { redis } = fakeRedis()
    const registry = fakeRegistry([ROW])
    const cache = new TenantRegistryCache(registry, redis, 30)

    const first = await cache.findById('acme-id')
    const second = await cache.findById('acme-id')

    expect(second).toEqual(first)
    expect(second?.deletionScheduledFor).toEqual(new Date('2026-12-01T00:00:00Z'))
    expect(registry.findById).toHaveBeenCalledTimes(1)
  })

  it('caches a row with no scheduled deletion', async () => {
    const { redis } = fakeRedis()
    const registry = fakeRegistry([{ ...ROW, deletionScheduledFor: null }])
    const cache = new TenantRegistryCache(registry, redis, 30)

    await cache.findById('acme-id')

    expect((await cache.findById('acme-id'))?.deletionScheduledFor).toBeNull()
    expect(registry.findById).toHaveBeenCalledTimes(1)
  })

  it('caches the absence of a tenant', async () => {
    const { redis } = fakeRedis()
    const registry = fakeRegistry([])
    const cache = new TenantRegistryCache(registry, redis, 30)

    expect(await cache.findById('nobody')).toBeNull()
    expect(await cache.findById('nobody')).toBeNull()
    expect(registry.findById).toHaveBeenCalledTimes(1)
  })

  it('answers a cached absence without reading the store', async () => {
    const { redis, store } = fakeRedis()
    store.set(idKey('acme-id'), JSON.stringify({ t: 'absent' }))
    const registry = fakeRegistry([ROW])
    const cache = new TenantRegistryCache(registry, redis, 30)

    expect(await cache.findById('acme-id')).toBeNull()
    expect(registry.findById).not.toHaveBeenCalled()
    expect(store.get(idKey('acme-id'))).toBe('{"t":"absent"}')
  })

  it('fills with NX so an entry written while the store is read is not overwritten', async () => {
    const { redis, store } = fakeRedis()
    const competing = JSON.stringify({ t: 'absent' })
    const registry = fakeRegistry([ROW])
    registry.findById.mockImplementation(() => {
      store.set(idKey('acme-id'), competing)
      return Promise.resolve(ROW)
    })
    const cache = new TenantRegistryCache(registry, redis, 30)

    expect((await cache.findById('acme-id'))?.id).toBe('acme-id')
    expect(registry.findById).toHaveBeenCalledTimes(1)
    expect(store.get(idKey('acme-id'))).toBe(competing)
  })

  it('does not touch Redis when the ttl is 0', async () => {
    const { redis, gets, store } = fakeRedis()
    const registry = fakeRegistry([ROW])
    const cache = new TenantRegistryCache(registry, redis, 0)

    await cache.findById('acme-id')
    await cache.findByHostLabel('acme')
    await cache.findByDomain('acme.example.org')

    expect(gets).toEqual([])
    expect(store.size).toBe(0)
    expect(registry.findById).toHaveBeenCalledTimes(1)
    expect(registry.findByHostLabel).toHaveBeenCalledTimes(1)
    expect(registry.findByDomain).toHaveBeenCalledTimes(1)
  })

  it.each([
    ['findByHostLabel', 'acme', 'nope'],
    ['findByDomain', 'acme.example.org', 'nope.example.org']
  ] as const)('%s answers an owner, caches it and caches a miss', async (method, hit, miss) => {
    const { redis } = fakeRedis()
    const registry = fakeRegistry([ROW])
    const cache = new TenantRegistryCache(registry, redis, 30)

    expect((await cache[method](hit))?.id).toBe('acme-id')
    expect((await cache[method](hit))?.id).toBe('acme-id')
    expect(await cache[method](miss)).toBeNull()
    expect(await cache[method](miss)).toBeNull()
    expect(registry[method]).toHaveBeenCalledTimes(2)
  })

  it.each([
    ['findByHostLabel', 'acme', { ...ROW, hostLabel: 'renamed' }],
    ['findByDomain', 'acme.example.org', { ...ROW, domains: [] }]
  ] as const)(
    '%s ignores an owner entry whose row no longer holds the name',
    async (method, name, changed) => {
      const fake = fakeRedis()
      const rows: AuthTenant[] = [ROW]
      const cache = new TenantRegistryCache(fakeRegistry(rows), fake.redis, 30)
      await cache[method](name)
      rows[0] = changed
      fake.store.set(idKey('acme-id'), JSON.stringify({ t: 'row', row: { ...toWire(changed) } }))

      expect(await cache[method](name)).toBeNull()
    }
  )

  it.each([
    ['not json', 'not json'],
    ['a scalar', '5'],
    ['null', 'null'],
    ['an unknown tag', JSON.stringify({ t: 'x' })],
    ['an owner with no id', JSON.stringify({ t: 'owner' })],
    ['a row of the wrong shape', JSON.stringify({ t: 'row', row: { id: 1 } })],
    ['a row that is not an object', JSON.stringify({ t: 'row', row: 'x' })],
    [
      'a row with an unknown status',
      JSON.stringify({ t: 'row', row: { ...toWire(ROW), status: 'zombie' } })
    ],
    ['a row that is null', JSON.stringify({ t: 'row', row: null })],
    ['an owner whose id is not a string', JSON.stringify({ t: 'owner', id: 5 })],
    ['a string scalar', JSON.stringify('acme')],
    ['an array', JSON.stringify([])],
    [
      'a row whose id is not a string',
      JSON.stringify({ t: 'row', row: { ...toWire(ROW), id: 7 } })
    ],
    [
      'a row whose status is not a string',
      JSON.stringify({ t: 'row', row: { ...toWire(ROW), status: 1 } })
    ],
    [
      'a row with no status',
      JSON.stringify({ t: 'row', row: { ...toWire(ROW), status: undefined } })
    ],
    [
      'a row whose version is a fraction',
      JSON.stringify({ t: 'row', row: { ...toWire(ROW), version: 1.5 } })
    ],
    [
      'a row whose version is a string',
      JSON.stringify({ t: 'row', row: { ...toWire(ROW), version: '3' } })
    ],
    [
      'a row whose host label is a number',
      JSON.stringify({ t: 'row', row: { ...toWire(ROW), hostLabel: 4 } })
    ],
    [
      'a row whose domains are not a list',
      JSON.stringify({ t: 'row', row: { ...toWire(ROW), domains: 'a.example.org' } })
    ],
    [
      'a row whose domains hold a non-string',
      JSON.stringify({ t: 'row', row: { ...toWire(ROW), domains: ['a.example.org', 3] } })
    ],
    [
      'a row whose deletion date is a number',
      JSON.stringify({ t: 'row', row: { ...toWire(ROW), deletionScheduledFor: 0 } })
    ],
    [
      'a row with no deletion date',
      JSON.stringify({ t: 'row', row: { ...toWire(ROW), deletionScheduledFor: undefined } })
    ],
    ['a row entry with no row', JSON.stringify({ t: 'row' })],
    ['a row under an unknown entry type', JSON.stringify({ t: 'mystery', row: toWire(ROW) })],
    [
      'a row with a bad date',
      JSON.stringify({ t: 'row', row: { ...toWire(ROW), deletionScheduledFor: 'nope' } })
    ]
  ])('treats %s as a miss and reads the store', async (_name, raw) => {
    const fake = fakeRedis()
    fake.store.set(idKey('acme-id'), raw)
    const registry = fakeRegistry([ROW])
    const cache = new TenantRegistryCache(registry, fake.redis, 30)

    expect((await cache.findById('acme-id'))?.id).toBe('acme-id')
    expect(registry.findById).toHaveBeenCalledTimes(1)
  })

  it('serves a cached row that has no host label without reading the store', async () => {
    const fake = fakeRedis()
    fake.store.set(
      idKey('acme-id'),
      JSON.stringify({ t: 'row', row: { ...toWire(ROW), hostLabel: null } })
    )
    const registry = fakeRegistry([ROW])
    const cache = new TenantRegistryCache(registry, fake.redis, 30)

    expect(await cache.findById('acme-id')).toMatchObject({ id: 'acme-id', hostLabel: null })
    expect(registry.findById).not.toHaveBeenCalled()
  })

  it('treats an unknown entry type that carries an owner id as a miss', async () => {
    const fake = fakeRedis()
    fake.store.set(`tn:label:${sha256('acme')}`, JSON.stringify({ t: 'mystery', id: 'acme-id' }))
    const registry = fakeRegistry([ROW])
    const cache = new TenantRegistryCache(registry, fake.redis, 30)

    expect((await cache.findByHostLabel('acme'))?.id).toBe('acme-id')
    expect(registry.findByHostLabel).toHaveBeenCalledTimes(1)
    expect(registry.findById).not.toHaveBeenCalled()
  })

  it('answers the same from the store with no cache as with one, for a name the row holds', async () => {
    const { redis } = fakeRedis()
    const registry = fakeRegistry([ROW])
    const cache = new TenantRegistryCache(registry, redis, 0)

    expect((await cache.findByHostLabel('acme'))?.id).toBe('acme-id')
    expect((await cache.findByDomain('acme.example.org'))?.id).toBe('acme-id')
  })

  it('lets a library error from the cache through instead of the 503', async () => {
    const { redis } = fakeRedis()
    jest.mocked(redis.get).mockRejectedValue(new AuthException(AUTH_ERROR_CODES.INTERNAL))
    const cache = new TenantRegistryCache(fakeRegistry([ROW]), redis, 30)

    await expect(cache.findById('acme-id')).rejects.toMatchObject({
      response: { error: { code: AUTH_ERROR_CODES.INTERNAL } }
    })
  })

  it('reports the registry as unavailable when the store throws', async () => {
    const { redis } = fakeRedis()
    const registry = fakeRegistry([])
    registry.findById.mockRejectedValue(new Error('db down'))
    const cache = new TenantRegistryCache(registry, redis, 30)

    await expect(cache.findById('x')).rejects.toMatchObject({
      response: { error: { code: AUTH_ERROR_CODES.TENANT_REGISTRY_UNAVAILABLE } }
    })
  })

  it('reports the registry as unavailable when the store returns a row it cannot read', async () => {
    const { redis } = fakeRedis()
    const registry = fakeRegistry([])
    registry.findById.mockResolvedValue(Object.assign({}, ROW, { domains: null }))
    const cache = new TenantRegistryCache(registry, redis, 30)

    await expect(cache.findById('x')).rejects.toBeInstanceOf(AuthException)
  })

  it('reports the registry as unavailable when the store outlasts the deadline', async () => {
    jest.useFakeTimers()
    try {
      const { redis } = fakeRedis()
      const registry = fakeRegistry([])
      registry.findById.mockReturnValue(new Promise(() => undefined))
      const cache = new TenantRegistryCache(registry, redis, 30)

      const pending = cache.findById('x')
      const assertion = expect(pending).rejects.toMatchObject({
        response: { error: { code: AUTH_ERROR_CODES.TENANT_REGISTRY_UNAVAILABLE } }
      })
      await jest.advanceTimersByTimeAsync(TENANT_STORE_DEADLINE_MS + 1)
      await assertion
    } finally {
      jest.useRealTimers()
    }
  })
})

/** The wire form of a row, as the cache writes it. */
function toWire(row: AuthTenant): Record<string, unknown> {
  const gate = toGateTenant(row)
  return {
    ...gate,
    deletionScheduledFor: gate.deletionScheduledFor?.toISOString() ?? null
  }
}

describe('TenantRegistryCache — a name that moves to a row the cache holds stale', () => {
  // Scenario: row A is cached with label x; the host renames it to y. Expected: y resolves to A on
  // the first lookup and on every one after, never to null while the id entry ages out.
  it.each([
    ['label', 'findByHostLabel', 'y', { hostLabel: 'y' }],
    ['domain', 'findByDomain', 'new.example.org', { domains: ['new.example.org'] }]
  ] as const)('keeps resolving a renamed %s', async (_kind, method, name, change) => {
    const { redis } = fakeRedis()
    const rows: AuthTenant[] = [ROW]
    const registry = fakeRegistry(rows)
    const cache = new TenantRegistryCache(registry, redis, 30)
    await cache.findById('acme-id')

    rows[0] = { ...ROW, ...change, version: 4 }

    await expect(cache[method](name)).resolves.toMatchObject({ id: 'acme-id' })
    await expect(cache[method](name)).resolves.toMatchObject({ id: 'acme-id' })
    await expect(cache[method](name)).resolves.toMatchObject({ id: 'acme-id' })
  })

  // Scenario: a name the tenant released. Expected: null, as before.
  it.each([
    ['label', 'findByHostLabel', 'acme', { hostLabel: 'y' }],
    ['domain', 'findByDomain', 'acme.example.org', { domains: [] as string[] }]
  ] as const)('answers null for a released %s', async (_kind, method, name, change) => {
    const fake = fakeRedis()
    const rows: AuthTenant[] = [ROW]
    const cache = new TenantRegistryCache(fakeRegistry(rows), fake.redis, 30)
    await expect(cache[method](name)).resolves.toMatchObject({ id: 'acme-id' })

    rows[0] = { ...ROW, ...change, version: 4 }
    fake.store.set(idKey('acme-id'), JSON.stringify({ t: 'row', row: { ...toWire(rows[0]) } }))

    await expect(cache[method](name)).resolves.toBeNull()
    await expect(cache[method](name)).resolves.toBeNull()
  })

  // Scenario: the store answers a row that does not hold the name asked. Expected: null, not an error.
  it.each([
    ['label', 'findByHostLabel'],
    ['domain', 'findByDomain']
  ] as const)('answers null when the store returns a row without the %s', async (_k, method) => {
    const { redis } = fakeRedis()
    const cache = new TenantRegistryCache(fakeRegistry([ROW]), redis, 30)
    const registry = fakeRegistry([ROW])
    registry.findByHostLabel.mockResolvedValue(ROW)
    registry.findByDomain.mockResolvedValue(ROW)

    await expect(new TenantRegistryCache(registry, redis, 30)[method]('other')).resolves.toBeNull()
    expect(cache).toBeDefined()
  })

  // Scenario: a store answers a row whose id is not the id asked. Expected: the registry is unavailable.
  it('reports the registry as unavailable when findById answers another id', async () => {
    const { redis } = fakeRedis()
    const registry = fakeRegistry([])
    registry.findById.mockResolvedValue(ROW)

    await expect(
      new TenantRegistryCache(registry, redis, 30).findById('other-id')
    ).rejects.toMatchObject({
      response: { error: { code: AUTH_ERROR_CODES.TENANT_REGISTRY_UNAVAILABLE } }
    })
  })

  // Scenario: no cache and the store answers a row without the name. Expected: null.
  it('answers null without a cache when the store row lacks the name', async () => {
    const { redis } = fakeRedis()
    const registry = fakeRegistry([ROW])
    registry.findByHostLabel.mockResolvedValue(ROW)

    await expect(
      new TenantRegistryCache(registry, redis, 0).findByHostLabel('other')
    ).resolves.toBeNull()
  })
})

describe('TenantRegistryCache — a cache that fails', () => {
  // Scenario: Redis rejects while the registry is healthy. Expected: the 503, never a raw error.
  it.each([
    ['findById', 'acme-id'],
    ['findByHostLabel', 'acme'],
    ['findByDomain', 'acme.example.org']
  ] as const)('%s answers the registry-unavailable code', async (method, name) => {
    const { redis } = fakeRedis()
    Object.assign(redis, { get: jest.fn().mockRejectedValue(new Error('redis down')) })
    const cache = new TenantRegistryCache(fakeRegistry([ROW]), redis, 30)

    await expect(cache[method](name)).rejects.toMatchObject({
      response: { error: { code: AUTH_ERROR_CODES.TENANT_REGISTRY_UNAVAILABLE } }
    })
  })
})
