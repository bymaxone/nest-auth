/// <reference path="../../../test/e2e/ioredis-mock.d.ts" />
/**
 * @fileoverview The id-entry script: its arguments, its reply, and its decision on the in-memory Redis.
 *
 * @layer Test
 */

import RedisMock from 'ioredis-mock'

import type { AuthRedisService } from './auth-redis.service'
import { TENANT_ENTRY_SCRIPT, writeUnlessNewer } from './tenant-entry.script'

const KEY = 'tn:id:abc'

/** The wire form of a cached row, as the cache writes it. */
function row(version: number, status = 'active'): string {
  return JSON.stringify({
    t: 'row',
    row: { id: 'a-id', status, version, hostLabel: null, domains: [], deletionScheduledFor: null }
  })
}

/** A store that runs each script it is given on the in-memory Redis. */
function storeOver(redis: InstanceType<typeof RedisMock>): AuthRedisService {
  const run = (script: string, keys: string[], args: string[]): Promise<unknown> =>
    redis.eval(script, keys.length, ...keys, ...args)
  return { eval: run } as Partial<AuthRedisService> as AuthRedisService
}

/** An in-memory Redis with nothing in it: instances of the mock share their data. */
async function fresh(): Promise<InstanceType<typeof RedisMock>> {
  const mock = new RedisMock()
  await mock.flushall()
  return mock
}

describe('writeUnlessNewer', () => {
  // Scenario: the call is made. Expected: one script, the key, then the value, the version and the TTL as text.
  it('sends the key and the value, version and TTL as text', async () => {
    const evaluate = jest.fn().mockResolvedValue(1)
    const redis = { eval: evaluate } as Partial<AuthRedisService> as AuthRedisService

    await expect(writeUnlessNewer(redis, KEY, 'v', 4, 30)).resolves.toBe(true)

    expect(evaluate.mock.calls).toEqual([[TENANT_ENTRY_SCRIPT, [KEY], ['v', '4', '30']]])
  })

  // Scenario: the script answers zero, or the string a client built with `stringNumbers` hands back.
  it.each([
    [0, false],
    ['0', false],
    ['1', true]
  ])('reads the reply %p as %p', async (reply, written) => {
    const redis = {
      eval: jest.fn().mockResolvedValue(reply)
    } as Partial<AuthRedisService> as AuthRedisService

    await expect(writeUnlessNewer(redis, KEY, 'v', 1, 30)).resolves.toBe(written)
  })

  describe('on the in-memory Redis', () => {
    // Scenario: the key holds version 3 and the write is for 2, 3 or 4. Expected: only 3 and 4 write.
    it.each([
      [2, false, 3],
      [3, true, 3],
      [4, true, 4]
    ])('writes version %i over a held 3: %p', async (version, written, kept) => {
      const mock = await fresh()
      await mock.set(KEY, row(3))

      await expect(writeUnlessNewer(storeOver(mock), KEY, row(version), version, 30)).resolves.toBe(
        written
      )

      expect(JSON.parse((await mock.get(KEY)) ?? 'null')).toMatchObject({ row: { version: kept } })
      if (written) expect(await mock.ttl(KEY)).toBeGreaterThan(0)
    })

    // Scenario: nothing, a cached absent, an owner pointer, text that is not JSON, or a row with no version.
    it.each([
      ['nothing', null],
      ['a cached absent', '{"t":"absent"}'],
      ['an owner pointer', '{"t":"owner","id":"a-id"}'],
      ['text that is not JSON', 'not json'],
      ['a row with no version', '{"t":"row","row":{"id":"a-id"}}']
    ])('overwrites %s', async (_label, held) => {
      const mock = await fresh()
      if (held !== null) await mock.set(KEY, held)

      await expect(writeUnlessNewer(storeOver(mock), KEY, row(1), 1, 30)).resolves.toBe(true)

      expect(await mock.get(KEY)).toBe(row(1))
    })

    // Scenario: an id with a quote in it, as the encoder escapes it. Expected: the version is still read.
    it('reads the version of a row whose id holds a quote', async () => {
      const mock = await fresh()
      const held = JSON.stringify({
        t: 'row',
        row: { id: 'a"b', status: 'suspended', version: 5, hostLabel: null }
      })
      await mock.set(KEY, held)

      await expect(writeUnlessNewer(storeOver(mock), KEY, row(2), 2, 30)).resolves.toBe(false)
    })
  })
})
