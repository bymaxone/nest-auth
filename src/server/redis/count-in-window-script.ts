/**
 * @fileoverview The script of a fixed-window counter: the rate limit of a route and the failures that
 * lock a sign-in out.
 *
 * Redis refuses a script at its first write that takes memory, and only there: after a write that
 * takes none, the rest of the script runs.
 * https://redis.io/docs/latest/develop/programmability/eval-intro/#execution-under-low-memory-conditions
 *
 * @layer Infrastructure
 */

/**
 * Counts one hit in a fixed window and returns the count, opening with the `PEXPIRE` that lets the
 * increment through over the memory limit. The window starts at the first hit and is never
 * extended: a counter that has a lifetime is given the same one back, and one that has none is
 * given the whole window.
 *
 * ```text
 * KEYS[1] = the counter   ARGV[1] = the window, in seconds
 * ```
 */
export const COUNT_IN_WINDOW_LUA = `
local ttl = redis.call('PTTL', KEYS[1])
if ttl < 0 then
    ttl = tonumber(ARGV[1]) * 1000
end
redis.call('PEXPIRE', KEYS[1], ttl)
local v = redis.call('INCR', KEYS[1])
if v == 1 then
    redis.call('EXPIRE', KEYS[1], ARGV[1])
end
return v
`
