/**
 * The Lua script that rotates a refresh session.
 *
 * @layer Redis
 */

/**
 * Atomic refresh-token rotation with a grace window and reuse detection.
 *
 * Held byte-identical to rust-auth's `crates/bymax-auth-redis/src/lua/refresh_rotate.lua`
 * so a session written by either backend rotates identically under the other.
 *
 * ```text
 * KEYS[1] = rt:{sha256(old)}   KEYS[2] = rt:{sha256(new)}   KEYS[3] = rp:{sha256(old)}
 * KEYS[4] = cf:{sha256(old)}   KEYS[5] = fam:{family}     KEYS[6] = sess:{userId}
 * ARGV[1] = new session JSON   ARGV[2] = refresh TTL (s)    ARGV[3] = grace TTL (s; 0 skips)
 * ARGV[4] = family id ('' = no family, skip family work)
 * ARGV[5] = sha256(old)        ARGV[6] = sha256(new)
 * ARGV[7] = the live-session key prefix, namespace included, for the successor probe
 * ARGV[8] = the live-session member prefix for the session index ('rt' / 'prt')
 * ARGV[9] = the grace-pointer member prefix for the session index ('rp' / 'prp')
 * ```
 *
 * The grace pointer stores `{successorHash}:{session JSON}` — the hash of the session the
 * rotation produced, then a colon, then the record itself (split on the FIRST colon). Recovery is gated on that
 * successor still being live, because a grace pointer exists for exactly one purpose: to
 * cover the retry where the old token was consumed but the client never received the new one.
 * Once the successor is gone — revoked from the session list, or swept by "log out everywhere"
 * — there is nothing left to recover *to*, and honouring the pointer would hand back a fresh
 * full-lifetime session built from the record the user just revoked. Held byte-identical by
 * rust-auth, which can serve the same deployment.
 *
 * The script deliberately never decodes a stored record: every JSON value it touches is
 * returned to the caller and parsed there, by a real parser rather than Lua's `cjson`.
 */
export const ROTATE_LUA = `
local old = redis.call('GET', KEYS[1])
if old then
  redis.call('SET', KEYS[2], ARGV[1], 'EX', ARGV[2])
  -- A zero grace window means no grace recovery: skip the pointer rather than issue an
  -- \`EX 0\` SET, which Redis rejects.
  if tonumber(ARGV[3]) > 0 then
    redis.call('SET', KEYS[3], ARGV[6] .. ':' .. ARGV[1], 'EX', ARGV[3])
  end
  -- Plant the consumed-family marker (it outlives the much shorter grace window) and move the
  -- family membership onto the new hash, so a post-grace replay is detected as a reuse and the
  -- whole lineage stays revocable. A session with no family skips this bookkeeping.
  if ARGV[4] ~= '' then
    redis.call('SET', KEYS[4], ARGV[4], 'EX', ARGV[2])
    redis.call('SREM', KEYS[5], ARGV[5])
    redis.call('SADD', KEYS[5], ARGV[6])
    redis.call('EXPIRE', KEYS[5], ARGV[2])
  end
  -- Session-index bookkeeping, INSIDE the script rather than after it. Left to the caller, it
  -- opened a window between the consume and the SADD in which "log out everywhere" could sweep
  -- the index: the sweep would not see the session this rotation had just minted, and that
  -- session would survive a revocation the user was told had happened — and go on rotating,
  -- re-stamping a fresh access token under every later epoch. An attacker holding a stolen
  -- token and refreshing in a loop can aim for that window, and the moment they would aim for
  -- it is precisely the password reset trying to evict them. Inside the script the two
  -- serialize: either the sweep sees the new member and revokes it, or the rotation runs after
  -- the sweep and finds no live key to rotate.
  --
  -- The grace pointer is indexed too, or a token rotated away moments before the sweep could
  -- still recover a session for the whole grace window.
  --
  -- KEYS[6] is touched only here, on the live path — which the caller can only reach when its
  -- own pre-read of KEYS[1] succeeded, so the key is always the real owner's index.
  redis.call('SREM', KEYS[6], ARGV[8] .. ':' .. ARGV[5])
  redis.call('SADD', KEYS[6], ARGV[8] .. ':' .. ARGV[6])
  if tonumber(ARGV[3]) > 0 then
    redis.call('SADD', KEYS[6], ARGV[9] .. ':' .. ARGV[5])
  end
  redis.call('EXPIRE', KEYS[6], ARGV[2])
  redis.call('DEL', KEYS[1])
  return old
end
local grace = redis.call('GET', KEYS[3])
if grace then
  -- The window is single-shot: consume the pointer so one captured token cannot mint a fresh
  -- session on every request for the whole window. It exists to cover the one retry where the
  -- old token was consumed but the client never received the new one.
  redis.call('DEL', KEYS[3])
  -- \`{successorHash}:{json}\`. Recovery only makes sense while the session the rotation
  -- produced is still live: once it has been revoked, the retry this window exists for has
  -- nothing to land on, and recovering would rebuild a full-lifetime session out of the very
  -- record the user just revoked. Falling through here reaches the reuse check below, which
  -- is the correct reading of a consumed token presented after its successor died.
  -- Split on the FIRST colon rather than a fixed width: the hash is hex and the record is
  -- JSON, so neither can contain one before the separator, and a fixed width would silently
  -- mis-split any hash that is not exactly sha256-hex.
  local sep = string.find(grace, ':', 1, true)
  if sep then
    local successor = string.sub(grace, 1, sep - 1)
    if redis.call('EXISTS', ARGV[7] .. ':' .. successor) == 1 then
      return 'GRACE:' .. string.sub(grace, sep + 1)
    end
  end
end
-- Post-grace reuse: the consumed-family marker outlives the grace pointer, so its presence
-- here means this token was validly issued and already rotated — a replay of a consumed token.
local family = redis.call('GET', KEYS[4])
if family then
  return 'REUSED:' .. family
end
return false
`
