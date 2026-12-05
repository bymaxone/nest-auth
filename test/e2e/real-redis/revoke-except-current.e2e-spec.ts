/**
 * @fileoverview The script that ends an account's sessions except one, against a REAL Redis.
 *
 * `ioredis-mock` runs Lua through another interpreter, so what the script returns for a large
 * account and what it leaves behind when the session to keep is not indexed are only measured here.
 *
 * @layer Test
 */

import Redis from 'ioredis'

import {
  BYMAX_AUTH_OPTIONS,
  BYMAX_AUTH_REDIS_CLIENT
} from '../../../src/server/bymax-auth.constants'
import type { ResolvedOptions } from '../../../src/server/config/resolved-options'
import { sessionIndexKey } from '../../../src/server/constants/user-keys'
import { AuthRedisService } from '../../../src/server/redis/auth-redis.service'
import { bootstrapTestApp, type BootstrappedTestApp } from '../setup'
import { startRedisContainer, type StartedRedis } from './redis-container'

const USER = 'user-keep-1'
const TENANT = 'tenant-1'

describe('revoking every session but one (real Redis)', () => {
  let store: StartedRedis
  let client: Redis
  let boot: BootstrappedTestApp
  let redis: AuthRedisService
  let index: string

  beforeAll(async () => {
    store = await startRedisContainer()
  })

  afterAll(async () => {
    await store?.container.stop()
  })

  beforeEach(async () => {
    client = new Redis(store.url)
    await client.flushall()
    boot = await bootstrapTestApp(
      {},
      {
        controllers: { auth: true },
        mutateBuilder: (builder) =>
          builder.overrideProvider(BYMAX_AUTH_REDIS_CLIENT).useValue(client)
      }
    )
    redis = boot.app.get(AuthRedisService)
    index = sessionIndexKey(
      'dashboard',
      USER,
      boot.app.get<ResolvedOptions>(BYMAX_AUTH_OPTIONS).hmacKey,
      TENANT
    )
  })

  afterEach(async () => {
    await boot?.app.close()
    client?.disconnect()
  })

  /** Indexes `count` live sessions, each with its record, and returns their hashes. */
  async function seed(count: number): Promise<string[]> {
    const hashes = Array.from({ length: count }, (_, i) => `h${i}`)
    for (let from = 0; from < count; from += 500) {
      await Promise.all(
        hashes
          .slice(from, from + 500)
          .flatMap((h) => [
            redis.sadd(index, `rt:${h}`),
            redis.set(`rt:${h}`, 'record', 600),
            redis.set(`sd:${h}`, 'detail', 600)
          ])
      )
    }
    return hashes
  }

  /**
   * Scenario: three live sessions and a grace pointer; the second is kept.
   * Expected: the other two are named and gone with the pointer, the kept one and its records stay.
   * Why: the keep is the point of "sign out my other devices", and the reply is how a caller learns
   * what to announce.
   */
  it('removes every session but the kept one and names what it removed', async () => {
    const [a, b, c] = await seed(3)
    await redis.sadd(index, 'rp:old')
    await redis.set('rp:old', b as string, 600)

    const result = await redis.revokeSessionsAndBumpEpoch(USER, TENANT, 'dashboard', b)

    expect(result?.epoch).toBe(1)
    expect([...(result?.revoked ?? [])].sort()).toStrictEqual([a, c])
    expect(await redis.smembers(index)).toStrictEqual([`rt:${b as string}`])
    expect(await redis.get(`rt:${b as string}`)).toBe('record')
    expect(await redis.get(`rt:${a as string}`)).toBeNull()
    expect(await redis.get('rp:old')).toBeNull()
  })

  /**
   * Scenario: the session to keep is not in the index.
   * Expected: the answer is `null` and nothing was written: no epoch, no removal.
   * Why: the caller re-resolves its session; a script that went on would end every session, the
   * caller's own included.
   */
  it('writes nothing when the session to keep is not indexed', async () => {
    const [a] = await seed(2)

    const result = await redis.revokeSessionsAndBumpEpoch(USER, TENANT, 'dashboard', 'missing')

    expect(result).toBeNull()
    expect(await redis.smembers(index)).toHaveLength(2)
    expect(await redis.get(`rt:${a as string}`)).toBe('record')
    expect(await redis.getUserTokenEpoch(USER, TENANT, 'dashboard')).toBe(0)
  })

  /**
   * Scenario: an account with 9,000 live sessions revokes all but one.
   * Expected: 8,999 hashes come back and the epoch moved.
   * Why: Lua refuses to unpack a table this long, and it would do so after the sessions were
   * already removed, answering an error for a revocation that happened.
   */
  it('returns the removed hashes of an account with 9,000 sessions', async () => {
    const hashes = await seed(9000)

    const result = await redis.revokeSessionsAndBumpEpoch(USER, TENANT, 'dashboard', hashes[0])

    expect(result?.epoch).toBe(1)
    expect(result?.revoked).toHaveLength(8999)
    expect(await redis.smembers(index)).toStrictEqual([`rt:${hashes[0] as string}`])
  }, 120_000)
})
