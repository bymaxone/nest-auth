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

/** The version a cached row entry holds, or `null` for anything else (the script reads the same text). */
function heldVersion(text: string | undefined): number | null {
  if (text === undefined) return null
  try {
    const entry: unknown = JSON.parse(text)
    const row = (entry as { t?: unknown; row?: { version?: unknown } }).row
    return (entry as { t?: unknown }).t === 'row' && typeof row?.version === 'number'
      ? row.version
      : null
  } catch {
    return null
  }
}

/**
 * Redis with `SET`, `SET NX` and the entry script; `failAt` makes the n-th write (from 1) reject. The
 * script's own text runs against the in-memory Redis in its spec; here it is read as its contract:
 * write unless the key holds a row with a higher version.
 */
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
    eval: jest.fn((_script: string, keys: string[], args: string[]) => {
      const key = keys[0] ?? ''
      writes.push({ key, ttl: Number(args[2]) })
      if (writes.length === failAt) return Promise.reject(new Error('redis down'))
      const held = heldVersion(store.get(key))
      if (held !== null && held > Number(args[1])) return Promise.resolve(0)
      store.set(key, args[0] ?? '')
      return Promise.resolve(1)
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

  // Scenario: A's write that holds the label is delayed; A releases the label, B takes it and both of
  // their writes land, then A's delayed write lands. Expected: the label resolves to B, and the stale
  // write leaves neither A's newer row nor the answer for the label changed.
  it('answers the new holder of a label after a delayed write of the old holder lands', async () => {
    const { redis, store } = fakeRedis()
    const a = tenant('a-id', 'shared')
    const released = { ...a, hostLabel: null, version: 2 }
    const taken = tenant('b-id', 'shared')
    const cache = new TenantRegistryCache(registryOf([released, taken]), redis, TTL)

    await cache.remember(released)
    await cache.remember(taken)
    await cache.remember(a)

    await expect(cache.findByHostLabel('shared')).resolves.toMatchObject({ id: 'b-id' })
    await expect(cache.findById('a-id')).resolves.toMatchObject({ version: 2, hostLabel: null })
    expect(heldVersion(store.get(keyOf('id', 'a-id')))).toBe(2)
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

  describe('the id entry of two writers that cross', () => {
    const v = (n: number, status: AuthTenant['status'] = 'active'): AuthTenant => ({
      ...tenant('a-id', 'alpha'),
      status,
      version: n
    })
    const cached = (store: Map<string, string>): unknown =>
      JSON.parse(store.get(keyOf('id', 'a-id')) ?? 'null')

    // Scenario: W2 (version 3) writes, then W1 (version 2) finishes late. Expected: version 3 stays.
    it('leaves the newer row when the older write comes last', async () => {
      const { redis, store } = fakeRedis()
      const cache = new TenantRegistryCache(registryOf([]), redis, TTL)

      await cache.remember(v(3))
      await cache.remember(v(2))

      expect(cached(store)).toMatchObject({ row: { version: 3 } })
    })

    // Scenario: the same two writes in the other order. Expected: version 3.
    it('ends on the newer row when the older write comes first', async () => {
      const { redis, store } = fakeRedis()
      const cache = new TenantRegistryCache(registryOf([]), redis, TTL)

      await cache.remember(v(2))
      await cache.remember(v(3))

      expect(cached(store)).toMatchObject({ row: { version: 3 } })
    })

    // Scenario: a repeat of the same version. Expected: it writes, so a repeat refreshes the entry.
    it('rewrites an entry that holds the same version', async () => {
      const { redis, store } = fakeRedis()
      const cache = new TenantRegistryCache(registryOf([]), redis, TTL)
      await cache.remember(v(2))
      store.set(
        keyOf('id', 'a-id'),
        JSON.stringify({ t: 'row', row: { ...v(2), hostLabel: 'stale' } })
      )

      await cache.remember(v(2))

      expect(cached(store)).toMatchObject({ row: { hostLabel: 'alpha' } })
    })

    // Scenario: the entry is "absent", unreadable, or not there. Expected: each is overwritten.
    it.each([
      ['a cached absent', JSON.stringify({ t: 'absent' })],
      ['an unreadable entry', '{not json'],
      ['an owner entry', JSON.stringify({ t: 'owner', id: 'a-id' })]
    ])('overwrites %s', async (_label, held) => {
      const { redis, store } = fakeRedis()
      store.set(keyOf('id', 'a-id'), held)

      await new TenantRegistryCache(registryOf([]), redis, TTL).remember(v(2))

      expect(cached(store)).toMatchObject({ row: { version: 2 } })
    })

    // Scenario: a suspend writes version 2, then the create's own cache step runs. Expected: the entry
    // holds version 1 again; this pins the documented limit of a create that finishes last.
    it('puts version 1 back when a create finishes after a later write of the tenant', async () => {
      const { redis, store } = fakeRedis()
      const cache = new TenantRegistryCache(registryOf([]), redis, TTL)
      await cache.remember(v(2))

      await cache.remember(v(1), true)

      expect(cached(store)).toMatchObject({ row: { version: 1 } })
    })

    // Scenario: a host removed the tenant and created it again at version 1 while version 4 is cached.
    // Expected: a create overwrites unconditionally.
    it('replaces a cached higher version when the write is a create', async () => {
      const { redis, store } = fakeRedis()
      const cache = new TenantRegistryCache(registryOf([]), redis, TTL)
      await cache.remember(v(4))

      await cache.remember(v(1), true)

      expect(cached(store)).toMatchObject({ row: { version: 1 } })
    })

    // Scenario: a suspend (version 3) crosses an update (version 2) in both orders. Expected: suspended stays.
    it.each([
      ['the update first', [v(2), v(3, 'suspended')]],
      ['the suspend first', [v(3, 'suspended'), v(2)]]
    ])('keeps suspended when a suspend crosses an update, %s', async (_label, order) => {
      const { redis, store } = fakeRedis()
      const cache = new TenantRegistryCache(registryOf([]), redis, TTL)

      for (const row of order) await cache.remember(row)

      expect(cached(store)).toMatchObject({ row: { status: 'suspended', version: 3 } })
    })

    // Scenario: the skipped write still writes the name entries. Expected: they exist.
    it('counts a skipped write as success and still writes the names', async () => {
      const { redis, store } = fakeRedis()
      const cache = new TenantRegistryCache(registryOf([]), redis, TTL)
      await cache.remember(v(3))
      store.delete(keyOf('label', 'alpha'))

      await expect(cache.remember(v(2))).resolves.toBeUndefined()

      expect(store.has(keyOf('label', 'alpha'))).toBe(true)
    })
  })
})
