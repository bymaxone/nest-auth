/**
 * @fileoverview The tenant id entry's compare-and-set script, against a REAL Redis.
 *
 * The script reads the held version out of the front of the stored JSON with a Lua pattern, so the
 * pattern, the number conversion and the expiry it sets are the server's, not the in-memory Redis's.
 *
 * @layer Test
 */

import Redis from 'ioredis'

import { TENANT_ENTRY_SCRIPT } from '../../../src/server/redis/tenant-entry.script'

const KEY = 'test:tn:id:acme'

/** An entry as the cache encodes a row: the version sits behind the id and the status. */
function entry(version: number): string {
  return JSON.stringify({
    t: 'row',
    row: { id: 'acme-id', status: 'active', version, hostLabel: 'acme', domains: [] }
  })
}

describe('TENANT_ENTRY_SCRIPT (E2E, real Redis)', () => {
  let client: Redis

  beforeAll(() => {
    client = new Redis(process.env['BYMAX_E2E_REDIS_URL'] as string)
  })

  beforeEach(async () => {
    await client.del(KEY)
  })

  afterAll(() => {
    client.disconnect()
  })

  async function write(value: string, version: number, ttl = 120): Promise<unknown> {
    return client.eval(TENANT_ENTRY_SCRIPT, 1, KEY, value, String(version), String(ttl))
  }

  // Scenario: the cache already holds a newer row. Expected: the older write is skipped and the
  // held entry and its expiry are untouched.
  it('skips an older row and leaves the entry and its expiry alone', async () => {
    await client.set(KEY, entry(5), 'EX', 500)

    await expect(write(entry(4), 4)).resolves.toBe(0)

    await expect(client.get(KEY)).resolves.toBe(entry(5))
    expect(await client.ttl(KEY)).toBeGreaterThan(120)
  })

  it('writes an equal version and sets the expiry', async () => {
    await client.set(KEY, entry(5), 'EX', 500)
    const next = entry(5).replace('acme"', 'acme2"')

    await expect(write(next, 5, 90)).resolves.toBe(1)

    await expect(client.get(KEY)).resolves.toBe(next)
    expect(await client.ttl(KEY)).toBeLessThanOrEqual(90)
  })

  it('writes a newer version', async () => {
    await client.set(KEY, entry(5), 'EX', 500)

    await expect(write(entry(6), 6)).resolves.toBe(1)

    await expect(client.get(KEY)).resolves.toBe(entry(6))
  })

  it('compares versions as numbers, not as text', async () => {
    await client.set(KEY, entry(9), 'EX', 500)

    await expect(write(entry(10), 10)).resolves.toBe(1)
  })

  it.each([
    ['absent', null],
    ['a cached absent', JSON.stringify({ t: 'absent' })],
    ['an owner entry', JSON.stringify({ t: 'owner', id: 'acme-id' })],
    ['corrupt text', 'not json at all']
  ])('overwrites %s', async (_name, held) => {
    if (held !== null) await client.set(KEY, held, 'EX', 500)

    await expect(write(entry(1), 1, 60)).resolves.toBe(1)

    await expect(client.get(KEY)).resolves.toBe(entry(1))
    expect(await client.ttl(KEY)).toBeLessThanOrEqual(60)
  })
})
