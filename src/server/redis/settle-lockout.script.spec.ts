/// <reference path="../../../test/e2e/ioredis-mock.d.ts" />
/**
 * @fileoverview The settle script, run for real against the in-memory Redis.
 *
 * Whether it holds against concurrent callers is measured against a real server in
 * `test/e2e/real-redis/lockout-settle.e2e-spec.ts`.
 */

import RedisMock from 'ioredis-mock'

import { AUTH_ERROR_CODES } from '../errors/auth-error-codes'
import { AuthException } from '../errors/auth-exception'
import type { AuthRedisService } from './auth-redis.service'
import { SETTLE_LOCKOUT_SCRIPT, settleLockout } from './settle-lockout.script'

let port = 7600

describe('settleLockout', () => {
  let redis: InstanceType<typeof RedisMock>
  const store = {
    eval: (script: string, keys: string[], args: string[]): Promise<unknown> =>
      redis.eval(script, keys.length, ...keys, ...args)
  } as unknown as AuthRedisService

  beforeEach(() => {
    redis = new RedisMock({ port: port++ })
  })

  afterEach(() => redis?.disconnect())

  // Scenario: no counter. Expected: not locked, nothing created. Why: a first attempt owes nothing.
  it('accepts an answer when there is no counter, and creates none', async () => {
    expect(await settleLockout(store, 'c', 5, true)).toBe(false)
    expect(await redis.exists('c')).toBe(0)
  })

  // Scenario: a counter under the limit, reset requested. Expected: accepted and deleted.
  it('deletes a counter under the limit when asked to', async () => {
    await redis.set('c', '4')

    expect(await settleLockout(store, 'c', 5, true)).toBe(false)

    expect(await redis.exists('c')).toBe(0)
  })

  // Scenario: a counter under the limit, no reset. Expected: accepted and untouched. Why: a flow
  // that resets after more checks must not lose the count if one of them refuses.
  it('leaves a counter under the limit alone when not asked to delete it', async () => {
    await redis.set('c', '4')

    expect(await settleLockout(store, 'c', 5, false)).toBe(false)

    expect(await redis.get('c')).toBe('4')
  })

  // Scenario: a counter at the limit, and one past it, with reset requested. Expected: locked, and
  // the counter and its lifetime unchanged. Why: a right answer must not undo a lock.
  it.each([5, 9])('refuses at a count of %i and changes nothing, reset or not', async (count) => {
    await redis.set('c', String(count))
    await redis.pexpire('c', 30_000)

    expect(await settleLockout(store, 'c', 5, true)).toBe(true)
    expect(await settleLockout(store, 'c', 5, false)).toBe(true)

    expect(await redis.get('c')).toBe(String(count))
    expect(await redis.pttl('c')).toBeGreaterThan(29_000)
  })

  // Scenario: a counter holding text. Expected: the call fails instead of reading it as a low count.
  it('refuses a counter that is not an integer', async () => {
    await redis.set('c', 'oops')

    const err = await settleLockout(store, 'c', 5, true).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(AuthException)
    expect((err as AuthException).getResponse()).toMatchObject({
      error: { code: AUTH_ERROR_CODES.INTERNAL }
    })
    expect(await redis.get('c')).toBe('oops')
  })

  it('exposes the script it runs', () => {
    expect(SETTLE_LOCKOUT_SCRIPT).toContain("redis.call('GET', KEYS[1])")
  })
})
