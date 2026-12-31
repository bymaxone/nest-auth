/**
 * @fileoverview Writes the cached id entry of a tenant unless the cache already holds a newer row, and the
 * Lua that does it.
 *
 * Two writers that cross can finish in the opposite order to the one their registry writes had. The
 * entry carries the row's `version`, so the later cache write checks it and leaves a newer row in place.
 *
 * @layer Redis
 */

import { pinned } from '../utils/settle'
import type { AuthRedisService } from './auth-redis.service'
import { integerReply } from './integer-reply'

/**
 * Sets `KEYS[1]` to `ARGV[1]` for `ARGV[3]` seconds unless it holds a row whose version is above `ARGV[2]`.
 *
 * The version is read from the front of the entry, which the cache wrote as
 * `{"t":"row","row":{"id":…,"status":…,"version":N,…`; a missing key, a cached "absent" and anything that
 * does not start that way are overwritten. Answers `1` for a write and `0` for a skip.
 */
export const TENANT_ENTRY_SCRIPT = `
local current = redis.call('GET', KEYS[1])
if current then
  local held = string.match(current, '^{"t":"row","row":{"id":".-","status":"[a-z_]+","version":(%d+),')
  if held and tonumber(held) > tonumber(ARGV[2]) then
    return 0
  end
end
redis.call('SET', KEYS[1], ARGV[1], 'EX', ARGV[3])
return 1`

/**
 * Writes an id entry unless the cache already holds a row with a higher version.
 *
 * An equal version writes, so a repeat refreshes the entry. A skipped write is not a failure.
 *
 * @param redis - The store holding the cache.
 * @param key - The entry key, without the prefix.
 * @param value - The encoded entry.
 * @param version - The version of the row the entry holds.
 * @param ttlSeconds - How long the entry lives, at least 1.
 * @returns Whether the entry was written.
 */
export async function writeUnlessNewer(
  redis: AuthRedisService,
  key: string,
  value: string,
  version: number,
  ttlSeconds: number
): Promise<boolean> {
  const answer = await pinned(
    redis.eval(TENANT_ENTRY_SCRIPT, [key], [value, String(version), String(ttlSeconds)])
  )
  return integerReply(answer) === 1
}
