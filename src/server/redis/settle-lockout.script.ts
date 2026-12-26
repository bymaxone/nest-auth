/**
 * @fileoverview Settles a right answer against a lockout counter, and the Lua that does it.
 *
 * @layer Redis
 */

import { pinned } from '../utils/settle'
import type { AuthRedisService } from './auth-redis.service'
import { integerReply } from './integer-reply'

/**
 * Reads the counter in `KEYS[1]` and answers `1` when it has reached `ARGV[1]`, changing nothing.
 * Under the limit it deletes the counter when `ARGV[2]` is `1`, and answers `0`.
 *
 * A counter that holds no integer is answered as it is, so the caller refuses it the way every
 * other reader of a counter does, instead of reading it as a count under the limit.
 */
export const SETTLE_LOCKOUT_SCRIPT = `
local raw = redis.call('GET', KEYS[1])
if raw then
  if not string.match(raw, '^-?%d+$') then
    return raw
  end
  if tonumber(raw) >= tonumber(ARGV[1]) then
    return 1
  end
  if ARGV[2] == '1' then
    redis.call('DEL', KEYS[1])
  end
end
return 0`

/**
 * Settles a correct answer: refuses it when the counter is already at the limit, and otherwise
 * resets the counter or leaves it as it is.
 *
 * The read and the reset are one step, so an answer that finds the counter under the limit resets
 * the count it read and not one that a failure raised to the limit a moment later.
 *
 * @param redis - The store holding the counter.
 * @param counterKey - The counter's key.
 * @param maxAttempts - The count at which the counter locks.
 * @param reset - Whether to delete the counter when the answer is accepted.
 * @returns Whether the counter was at the limit, in which case nothing was changed.
 * @throws {@link AuthException} `auth.internal` when the counter holds no integer.
 */
export async function settleLockout(
  redis: AuthRedisService,
  counterKey: string,
  maxAttempts: number,
  reset: boolean
): Promise<boolean> {
  const reply = await pinned(
    redis.eval(SETTLE_LOCKOUT_SCRIPT, [counterKey], [String(maxAttempts), reset ? '1' : '0'])
  )
  return integerReply(reply) === 1
}
