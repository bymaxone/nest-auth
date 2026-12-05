/**
 * @fileoverview The Redis scripts of the writes that revoke: each is one a server at its memory
 * limit still runs, and the removal of a refresh family.
 *
 * Redis refuses a script at its first write that takes memory, and only there: after a write that
 * takes none, the rest of the script runs.
 * https://redis.io/docs/latest/develop/programmability/eval-intro/#execution-under-low-memory-conditions
 *
 * @layer Infrastructure
 */

/**
 * Writes an entry that revokes. `EXPIRE` on the key itself takes no memory and goes first, so the
 * `SET` after it is not refused over the memory limit; on an absent key it does nothing.
 *
 * ```text
 * KEYS[1] = the entry   ARGV[1] = its value   ARGV[2] = its lifetime, in seconds
 * ```
 */
export const SET_REVOCATION_LUA = `
redis.call('EXPIRE', KEYS[1], ARGV[2])
redis.call('SET', KEYS[1], ARGV[1], 'EX', ARGV[2])
`

/**
 * Advances a token epoch and renews its lifetime, opening with the `EXPIRE` that lets the
 * increment through over the memory limit.
 */
export const BUMP_EPOCH_LUA = `
redis.call('EXPIRE', KEYS[1], ARGV[1])
local v = redis.call('INCR', KEYS[1])
redis.call('EXPIRE', KEYS[1], ARGV[1])
return v
`

/**
 * Advances a token epoch and ends the sessions in an account's index, in one script.
 *
 * The epoch moves first, so a session write that read the epoch before this script ran is refused
 * by `CREATE_SESSION_LUA` or is swept here, and nothing in between survives both.
 *
 * With a session to keep, the script first checks that it is still in the index and, if it is not,
 * answers `{0}` having written nothing, so the caller can resolve the live session again. The kept
 * session is the only live one left; every grace pointer goes, as it does for the sweep of all.
 *
 * ```text
 * KEYS[1] = the session index   KEYS[2] = the token epoch (optional)
 * ARGV[1] = key namespace   ARGV[2] = live prefix   ARGV[3] = grace prefix
 * ARGV[4] = detail prefix   ARGV[5] = epoch lifetime, in seconds
 * ARGV[6] = the index member to keep (optional)
 * reply   = {epoch, the removed live members joined by ','}, or {0} when the member to keep is not
 *           indexed. The epoch is -1 when KEYS[2] is absent, and the script then only removes
 *           sessions: it is what the caller runs after the epoch write was refused. One
 *           string, not one value per member: Lua refuses to unpack a long list into a reply,
 *           and it would do so after the sessions were removed.
 * ```
 */
export const REVOKE_SESSIONS_AND_BUMP_LUA = `
local keep = ARGV[6]
if keep and keep ~= '' and redis.call('SISMEMBER', KEYS[1], keep) == 0 then
  return {0}
end
local v = -1
if KEYS[2] then
  redis.call('EXPIRE', KEYS[2], ARGV[5])
  v = redis.call('INCR', KEYS[2])
  redis.call('EXPIRE', KEYS[2], ARGV[5])
end
local members = redis.call('SMEMBERS', KEYS[1])
local ns, live, grace, detail = ARGV[1], ARGV[2], ARGV[3], ARGV[4]
local removed = {}
for _, member in ipairs(members) do
  local isLive = string.sub(member, 1, string.len(live)) == live
  if member ~= keep and (isLive or string.sub(member, 1, string.len(grace)) == grace) then
    redis.call('DEL', ns .. ':' .. member)
    if isLive then
      redis.call('DEL', ns .. ':' .. detail .. string.sub(member, string.len(live) + 1))
      removed[#removed + 1] = member
    end
    redis.call('SREM', KEYS[1], member)
  end
end
if redis.call('SCARD', KEYS[1]) == 0 then
  redis.call('DEL', KEYS[1])
end
return {v, table.concat(removed, ',')}
`

/**
 * Revokes every live session in a refresh-token family in one transaction.
 *
 * Change it together with rust-auth's `crates/bymax-auth-redis/src/lua/revoke_family.lua`.
 *
 * ```text
 * KEYS[1] = fam:{family} (already namespaced)
 * KEYS[2] = the access entry to write before anything is removed (optional)
 * ARGV[5] = the lifetime of that entry, in seconds
 * ARGV[1] = namespace   ARGV[2] = live prefix   ARGV[3] = detail prefix
 * ARGV[4] = the owner's index key, or '' when no member record was readable
 * ```
 *
 * The caller resolves the owner: every member of one family belongs to one user, and reading
 * a record in the host language keeps the script free of `cjson`. The script re-reads the
 * membership, so a member added in between is revoked too, and its reply names what it removed.
 */
export const REVOKE_FAMILY_LUA = `
if KEYS[2] then
  redis.call('EXPIRE', KEYS[2], ARGV[5])
  redis.call('SET', KEYS[2], '1', 'EX', ARGV[5])
end
local members = redis.call('SMEMBERS', KEYS[1])
if #members == 0 then
  redis.call('DEL', KEYS[1])
  return members
end
local ns, rt, sd, sess_key = ARGV[1], ARGV[2], ARGV[3], ARGV[4]
for _, hash in ipairs(members) do
  redis.call('DEL', ns .. ':' .. rt .. ':' .. hash)
  redis.call('DEL', ns .. ':' .. sd .. ':' .. hash)
  if sess_key ~= '' then
    -- The index stores full key suffixes, not bare hashes, so the member to prune is
    -- \`rt:{hash}\` (\`prt:{hash}\` on the platform plane).
    redis.call('SREM', sess_key, rt .. ':' .. hash)
  end
end
redis.call('DEL', KEYS[1])
return members
`
