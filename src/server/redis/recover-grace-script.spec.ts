/// <reference path="../../../test/e2e/ioredis-mock.d.ts" />
/**
 * @fileoverview The script that writes a recovered session, run for real against the in-memory
 * Redis.
 *
 * @layer Test
 */

import RedisMock from 'ioredis-mock'

import contract from '../../../conformance/wire-contract.json'

import { RECOVER_GRACE_LUA } from './recover-grace-script'

let port = 7600

/** Runs the script the way `AuthRedisService.writeRecoveredSession` calls it. */
async function run(
  redis: InstanceType<typeof RedisMock>,
  expectedEpoch = 0,
  family = 'f1'
): Promise<unknown> {
  const keys = ['rt:new', 'sess:u1', `fam:${family}`, 'ep:u1']
  const argv = ['{"userId":"u1"}', '600', family, 'rt', 'new', String(expectedEpoch)]
  return redis.eval(RECOVER_GRACE_LUA, keys.length, ...keys, ...argv)
}

describe('RECOVER_GRACE_LUA', () => {
  let redis: InstanceType<typeof RedisMock>

  beforeEach(async () => {
    redis = new RedisMock({ port: port++ })
    await redis.sadd('sess:u1', 'rt:successor')
    await redis.sadd('fam:f1', 'successor')
  })

  afterEach(() => redis?.disconnect())

  // Scenario: the stored epoch equals, is older than, or does not exist. Expected: the session,
  // its index member and its family member are written with the refresh lifetime.
  it.each([
    ['equal', '2'],
    ['older', '1'],
    ['absent', null]
  ])('writes the session when the stored epoch is %s', async (_name, stored) => {
    if (stored !== null) await redis.set('ep:u1', stored)

    expect(await run(redis, 2)).toBe(1)
    expect(await redis.get('rt:new')).toBe('{"userId":"u1"}')
    expect(await redis.ttl('rt:new')).toBe(600)
    expect((await redis.smembers('sess:u1')).sort()).toEqual(['rt:new', 'rt:successor'])
    expect((await redis.smembers('fam:f1')).sort()).toEqual(['new', 'successor'])
  })

  // Scenario: the epoch advanced past the one read before the rotation, while the index and the
  // family still exist. Expected: nothing is written.
  it('writes nothing when the stored epoch is newer than the expected one', async () => {
    await redis.set('ep:u1', '3')

    expect(await run(redis, 2)).toBe(0)
    expect(await redis.exists('rt:new')).toBe(0)
    expect(await redis.smembers('sess:u1')).toEqual(['rt:successor'])
  })

  it('errors when the stored epoch is not a number', async () => {
    await redis.set('ep:u1', 'x')

    await expect(run(redis)).rejects.toThrow('token epoch is not a number')
    expect(await redis.exists('rt:new')).toBe(0)
  })

  it.each([['sess:u1'], ['fam:f1']])('writes nothing when %s is gone', async (key) => {
    await redis.del(key)

    expect(await run(redis)).toBe(0)
    expect(await redis.exists('rt:new')).toBe(0)
  })

  // Scenario: each witness the shared wire contract declares is broken on its own. Expected: the
  // script refuses every one, and the contract declares no witness this table cannot break.
  it('refuses when any witness the wire contract declares says so', async () => {
    const breakers: Record<string, () => Promise<unknown>> = {
      tokenEpoch: () => redis.set('ep:u1', '1'),
      sessionIndex: () => redis.del('sess:u1'),
      familyIndex: () => redis.del('fam:f1')
    }
    expect([...contract.graceRecoveryWrite.witnesses].sort()).toEqual(Object.keys(breakers).sort())

    for (const witness of contract.graceRecoveryWrite.witnesses) {
      await redis.flushall()
      await redis.sadd('sess:u1', 'rt:successor')
      await redis.sadd('fam:f1', 'successor')
      await breakers[witness]?.()

      expect([witness, await run(redis)]).toEqual([witness, 0])
    }
  })

  it('writes a session with no family without creating a family set', async () => {
    expect(await run(redis, 0, '')).toBe(1)
    expect(await redis.exists('fam:')).toBe(0)
  })
})
