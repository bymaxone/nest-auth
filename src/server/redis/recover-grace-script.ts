/**
 * The Lua script that writes the session a grace recovery produced.
 *
 * @layer Redis
 */

/** What `AuthRedisService.writeRecoveredSession` takes. */
export interface RecoveredSessionWrite {
  kind: 'dashboard' | 'platform'
  /** The tenant the session belongs to; part of the index key on the dashboard plane. */
  tenantId: string | undefined
  newHash: string
  newSessionJson: string
  familyId: string
  userId: string
  refreshTtl: number
  /** The account's token epoch, read before the rotation script consumed the grace pointer. */
  expectedEpoch: number
}

/**
 * Writes the session a grace recovery produces — but only if the account still has one and no
 * revocation has advanced its token epoch since the rotation began.
 *
 * The rotation script moved the session-index bookkeeping inside itself precisely to close the
 * window in which "log out everywhere" could miss a session a rotation had just minted. The
 * GRACE arm was left outside it: the script returned the recovered record and the caller then
 * wrote `rt:`, `sess:` and `fam:` several awaits later. A `revoke_all` landing in between —
 * from a password reset, an MFA enable, or a ban compensation — swept an index that did not yet
 * contain the session, and the session survived a revocation the user was told had happened.
 * Its access token is signed after the write, so it carries the *post-bump* epoch and verifies.
 * An attacker holding a stolen token gets one grace-eligible token per rotation, so they can
 * keep a continuous stream of these in flight for exactly as long as the victim's reset takes.
 *
 * The witness is the account's token epoch. The caller reads it BEFORE the rotation script
 * consumes the grace pointer, so a stored epoch above the one passed here means the epoch was
 * advanced while the recovery was in flight. The session index is checked too: it is
 * absent once every session is gone. Checking and writing in one script makes the two serialize: either the sweep runs first and the recovery is refused, or the recovery runs
 * first and the sweep sees the session.
 *
 * The family index is re-checked here for the same reason — the caller's own `EXISTS` ran
 * before the write, so a `revoke_family` in between would have been undone by the `SADD` that
 * follows it.
 *
 * The index's `EXPIRE` comes before the `SET`: the index exists here, so the `EXPIRE` takes no
 * memory, and Redis refuses a script only at its first write that does. At its memory limit the
 * grace pointer is already consumed, so a refused `SET` would leave the retry nothing to recover.
 *
 * KEYS: `{live}:{newHash}`, `{index}:{userId}`, `{family}:{familyId}`, the token-epoch key.
 * ARGV: session JSON, refresh TTL, family id (`''` for none), live prefix, new hash, the epoch.
 * Returns 1 when the session was written, 0 when the account had already been swept.
 */
export const RECOVER_GRACE_LUA = `
local stored = redis.call('GET', KEYS[4])
if stored then
  local epoch = tonumber(stored)
  if epoch == nil then
    error('token epoch is not a number')
  end
  if epoch > tonumber(ARGV[6]) then
    return 0
  end
end
if redis.call('EXISTS', KEYS[2]) == 0 then
  return 0
end
if ARGV[3] ~= '' and redis.call('EXISTS', KEYS[3]) == 0 then
  return 0
end
redis.call('EXPIRE', KEYS[2], ARGV[2])
redis.call('SET', KEYS[1], ARGV[1], 'EX', ARGV[2])
redis.call('SADD', KEYS[2], ARGV[4] .. ':' .. ARGV[5])
if ARGV[3] ~= '' then
  redis.call('SADD', KEYS[3], ARGV[5])
  redis.call('EXPIRE', KEYS[3], ARGV[2])
end
return 1
`
