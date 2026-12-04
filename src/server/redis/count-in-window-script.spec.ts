/// <reference path="../../../test/e2e/ioredis-mock.d.ts" />
/**
 * @fileoverview The fixed-window counter script, run for real against the in-memory Redis.
 *
 * What a server over its memory limit does with it is measured against a real server in
 * `test/e2e/real-redis/counters-at-limit.e2e-spec.ts`.
 */

import RedisMock from 'ioredis-mock'

import { COUNT_IN_WINDOW_LUA } from './count-in-window-script'

let port = 7400

describe('COUNT_IN_WINDOW_LUA', () => {
  let redis: InstanceType<typeof RedisMock>

  const count = (key: string, window: number): Promise<unknown> =>
    redis.eval(COUNT_IN_WINDOW_LUA, 1, key, String(window))

  beforeEach(() => {
    redis = new RedisMock({ port: port++ })
  })

  afterEach(() => redis?.disconnect())

  // Scenario: hits on a counter that does not exist. Expected: 1, 2, 3, and the window starts at
  // the first. Why: a rate limit counts from the first hit.
  it('counts from one and gives the first hit the whole window', async () => {
    expect(await count('c', 60)).toBe(1)
    expect(await redis.ttl('c')).toBe(60)
    expect(await count('c', 60)).toBe(2)
    expect(await count('c', 60)).toBe(3)
  })

  // Scenario: a hit on a counter that has 20 s left, asking for a window of 60 s. Expected: the 20 s
  // are kept. Why: a window that restarted at every hit would let one request per window length
  // never reach the limit.
  it('keeps the lifetime the counter has instead of extending it', async () => {
    await redis.set('c', '4')
    await redis.pexpire('c', 20_000)

    expect(await count('c', 60)).toBe(5)

    const left = await redis.pttl('c')
    expect(left).toBeGreaterThan(19_000)
    expect(left).toBeLessThanOrEqual(20_000)
  })

  // Scenario: a counter that exists with no lifetime. Expected: it is given the window. Why: such a
  // counter never expires, and a lockout that never ends is a lockout nobody can undo.
  it('gives the window to a counter that has none', async () => {
    await redis.set('c', '4')

    expect(await count('c', 60)).toBe(5)

    expect(await redis.ttl('c')).toBe(60)
  })

  // Scenario: a window of 90 s. Expected: the lifetime is 90 s, so the window is counted in
  // seconds.
  it('reads the window in seconds', async () => {
    await count('c', 90)

    expect(await redis.ttl('c')).toBe(90)
  })

  // Scenario: a server over its memory limit refuses a script at its first write that takes memory.
  // Expected: the first write of this one takes none. Why: a refused count fails the request before
  // its handler runs, and an uncounted failure is a guess that costs the caller nothing.
  it('opens with an expiry on its own key, which takes no memory', () => {
    expect(COUNT_IN_WINDOW_LUA.indexOf("redis.call('PEXPIRE', KEYS[1]")).toBeGreaterThan(-1)
    expect(COUNT_IN_WINDOW_LUA.indexOf("redis.call('PEXPIRE', KEYS[1]")).toBeLessThan(
      COUNT_IN_WINDOW_LUA.indexOf("redis.call('INCR', KEYS[1])")
    )
  })
})
