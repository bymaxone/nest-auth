/**
 * The Lua script that moves a session's detail record to a new key.
 *
 * @layer Redis
 */

/**
 * Lua script for atomic session detail rotation.
 *
 * Deletes the old `sd:{oldHash}` detail record and atomically writes the new
 * `sd:{newHash}` record in a single round-trip. This prevents a window where
 * neither key exists between a non-atomic DEL + SET sequence, which would
 * cause `listSessions` to classify the session as stale and clean it up.
 *
 * KEYS[1] = `sd:{oldHash}` (auto-namespaced by AuthRedisService)
 * KEYS[2] = `sd:{newHash}` (auto-namespaced)
 * ARGV[1] = new detail JSON string
 * ARGV[2] = TTL in seconds (string-encoded positive integer)
 *
 * Returns: 1 after the write completes. Callers can assert `result === 1`
 * to detect silent network-level failures during the eval round-trip.
 */
export const ROTATE_SESSION_DETAIL_LUA = `
redis.call('DEL', KEYS[1])
redis.call('SET', KEYS[2], ARGV[1], 'EX', ARGV[2])
return 1
`
