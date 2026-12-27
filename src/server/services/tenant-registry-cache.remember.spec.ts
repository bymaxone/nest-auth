/**
 * @fileoverview The overwrite a library-made tenant write does to the shared cache.
 *
 * @layer Test
 */

import { AUTH_ERROR_CODES } from '../errors/auth-error-codes'
import type { AuthTenant, ITenantRegistry } from '../interfaces/tenant-registry.interface'
import type { AuthRedisService } from '../redis/auth-redis.service'
import { sha256 } from '../crypto/secure-token'
import { stubOf } from '../__tests__/stub-of'
import { TenantRegistryCache } from './tenant-registry-cache'

const TTL = 30

function tenant(id: string, hostLabel: string | null, domains: string[] = []): AuthTenant {
  return {
    id,
    hostLabel,
    domains,
    displayName: id,
    status: 'active',
    createdAt: new Date('2026-01-01T00:00:00Z'),
    suspendedAt: null,
    deletionScheduledFor: null,
    metadata: {},
    version: 1
  }
}

const keyOf = (kind: 'id' | 'label' | 'domain', value: string): string =>
  `tn:${kind}:${sha256(value)}`

interface Fake {
  readonly store: Map<string, string>
  readonly writes: { key: string; ttl: number | undefined }[]
  readonly redis: AuthRedisService
}

/** Redis with `SET` and `SET NX`; `failAt` makes the n-th `SET` (from 1) reject. */
function fakeRedis(failAt?: number): Fake {
  const store = new Map<string, string>()
  const writes: Fake['writes'] = []
  const redis = stubOf<AuthRedisService>({
    get: jest.fn((key: string) => Promise.resolve(store.get(key) ?? null)),
    set: jest.fn((key: string, value: string, ttl?: number) => {
      writes.push({ key, ttl })
      if (writes.length === failAt) return Promise.reject(new Error('redis down'))
      store.set(key, value)
      return Promise.resolve()
    }),
    setIfAbsent: jest.fn((key: string, value: string) => {
      if (store.has(key)) return Promise.resolve(false)
      store.set(key, value)
      return Promise.resolve(true)
    })
  })
  return { store, writes, redis }
}

function registryOf(rows: AuthTenant[]): ITenantRegistry {
  return stubOf<ITenantRegistry>({
    findById: jest.fn((id: string) => Promise.resolve(rows.find((r) => r.id === id) ?? null)),
    findByHostLabel: jest.fn((l: string) =>
      Promise.resolve(rows.find((r) => r.hostLabel === l) ?? null)
    ),
    findByDomain: jest.fn((d: string) =>
      Promise.resolve(rows.find((r) => r.domains.includes(d)) ?? null)
    )
  })
}

describe('TenantRegistryCache.remember', () => {
  // Scenario: a tenant is written. Expected: the owner row first, then the label, then each domain, with the TTL.
  it('writes the id entry first, then the label and each domain', async () => {
    const { redis, writes } = fakeRedis()

    await new TenantRegistryCache(registryOf([]), redis, TTL).remember(
      tenant('a-id', 'alpha', ['a.example.org', 'b.example.org'])
    )

    expect(writes).toEqual([
      { key: keyOf('id', 'a-id'), ttl: TTL },
      { key: keyOf('label', 'alpha'), ttl: TTL },
      { key: keyOf('domain', 'a.example.org'), ttl: TTL },
      { key: keyOf('domain', 'b.example.org'), ttl: TTL }
    ])
  })

  // Scenario: a tenant with no label. Expected: only the id entry and its domains.
  it('skips the label of a tenant that has none', async () => {
    const { redis, writes } = fakeRedis()

    await new TenantRegistryCache(registryOf([]), redis, TTL).remember(tenant('a-id', null))

    expect(writes.map((w) => w.key)).toEqual([keyOf('id', 'a-id')])
  })

  // Scenario: (b) the id, the label and a domain were each looked up before the tenant existed, so the
  // cache holds "absent" for all three. Expected: after the create's overwrite every lookup finds it.
  it('replaces a cached "absent" for the id, the label and each domain', async () => {
    const { redis } = fakeRedis()
    const rows: AuthTenant[] = []
    const registry = registryOf(rows)
    const cache = new TenantRegistryCache(registry, redis, TTL)
    await expect(cache.findById('a-id')).resolves.toBeNull()
    await expect(cache.findByHostLabel('alpha')).resolves.toBeNull()
    await expect(cache.findByDomain('a.example.org')).resolves.toBeNull()
    const created = tenant('a-id', 'alpha', ['a.example.org'])
    rows.push(created)

    await cache.remember(created)

    await expect(cache.findById('a-id')).resolves.toMatchObject({ id: 'a-id' })
    await expect(cache.findByHostLabel('alpha')).resolves.toMatchObject({ id: 'a-id' })
    await expect(cache.findByDomain('a.example.org')).resolves.toMatchObject({ id: 'a-id' })
  })

  // Scenario: (a) A holds a label and B takes it after A lets it go, both entries of A still cached.
  // Expected: the label resolves to B, and A no longer answers to it.
  it('moves a label from A to B while A and the label are still cached', async () => {
    const { redis } = fakeRedis()
    const a = tenant('a-id', 'shared')
    const rows = [a]
    const cache = new TenantRegistryCache(registryOf(rows), redis, TTL)
    await expect(cache.findByHostLabel('shared')).resolves.toMatchObject({ id: 'a-id' })
    const released = { ...a, hostLabel: null, version: 2 }
    const taken = tenant('b-id', 'shared')
    rows.splice(0, rows.length, released, taken)

    await cache.remember(released)
    await cache.remember(taken)

    await expect(cache.findByHostLabel('shared')).resolves.toMatchObject({ id: 'b-id' })
    await expect(cache.findById('a-id')).resolves.toMatchObject({ hostLabel: null })
  })

  // Scenario: (a) the label moves, but only B is remembered (A's own write is the one that failed).
  // Expected: the pointer to A is no longer believed because A's overwritten row lacks the label.
  it('does not believe a name entry whose owner no longer holds the name', async () => {
    const { redis } = fakeRedis()
    const a = tenant('a-id', 'shared')
    const rows = [a]
    const cache = new TenantRegistryCache(registryOf(rows), redis, TTL)
    await cache.findByHostLabel('shared')
    const released = { ...a, hostLabel: null, version: 2 }
    rows.splice(0, rows.length, released)

    await cache.remember(released)

    await expect(cache.findByHostLabel('shared')).resolves.toBeNull()
  })

  // Scenario: (c) Redis fails after the id entry and before the label. Expected: the caller gets the 503, the
  // id entry stays, and writing again completes the rest.
  it('reports a failure between the owner row and the name, and a repeat completes', async () => {
    const created = tenant('a-id', 'alpha', ['a.example.org'])
    const { redis, store } = fakeRedis(2)
    const cache = new TenantRegistryCache(registryOf([created]), redis, TTL)

    await expect(cache.remember(created)).rejects.toMatchObject({
      response: { error: { code: AUTH_ERROR_CODES.TENANT_REGISTRY_UNAVAILABLE } }
    })
    expect(store.has(keyOf('id', 'a-id'))).toBe(true)
    expect(store.has(keyOf('label', 'alpha'))).toBe(false)

    await cache.remember(created)

    expect(store.has(keyOf('label', 'alpha'))).toBe(true)
    expect(store.has(keyOf('domain', 'a.example.org'))).toBe(true)
  })

  // Scenario: (d) the cache is off. Expected: no key is written.
  it('writes nothing when cacheTtlSeconds is 0', async () => {
    const { redis, writes, store } = fakeRedis()

    await new TenantRegistryCache(registryOf([]), redis, 0).remember(
      tenant('a-id', 'alpha', ['a.example.org'])
    )

    expect(writes).toEqual([])
    expect(store.size).toBe(0)
  })
})
