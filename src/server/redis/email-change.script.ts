/**
 * @fileoverview The scripts that keep a pending address change and its account index together, and
 * the shape of the index value.
 *
 * The index is a string `{tokenHash}\n{json}`: the script that has to know which token it names reads
 * the first line, and nothing in Lua parses JSON.
 *
 * @layer Redis
 */

import { emailChangeRecordKey } from '../constants/email-change-keys'
import { parseJson, stringifyJson } from '../utils/captured-builtins'
import { pinned } from '../utils/settle'
import type { AuthRedisService } from './auth-redis.service'
import { integerReply } from './integer-reply'

/** What the index of a pending change says about it, besides the token it names. */
export interface EmailChangeIndexFields {
  /** The address the change moves the account to, normalized. */
  newEmail: string
  /** When the change was requested, ISO 8601. */
  requestedAt: string
  /** When the token expires, ISO 8601. */
  expiresAt: string
  /** How many mails the change has sent, the first included. */
  sentCount: number
  /** When the last of them was sent, ISO 8601. */
  lastSentAt: string
}

/** The index of a pending change, read. */
export interface EmailChangeIndex extends EmailChangeIndexFields {
  /** The digest of the token the index names. */
  tokenHash: string
}

const HASH_PATTERN = /^[0-9a-f]{64}$/

/**
 * Builds the value stored in an account index.
 *
 * @param tokenHash - The digest of the token it names.
 * @param fields - What it says about the change.
 * @returns `{tokenHash}\n{json}`.
 */
export function indexValue(tokenHash: string, fields: EmailChangeIndexFields): string {
  return `${tokenHash}\n${stringifyJson(fields)}`
}

/**
 * Reads an index value, answering `null` for anything that is not one.
 *
 * @param raw - The stored value.
 * @returns The index, or `null`.
 */
export function readIndexValue(raw: string): EmailChangeIndex | null {
  const cut = raw.indexOf('\n')
  const tokenHash = raw.slice(0, Math.max(cut, 0))
  if (!HASH_PATTERN.test(tokenHash)) return null
  let fields: unknown
  try {
    fields = parseJson(raw.slice(cut + 1))
  } catch {
    // An unparsed value stays `undefined` and fails the guard below, as every malformed value does.
  }
  if (typeof fields !== 'object' || fields === null) return null
  const { newEmail, requestedAt, expiresAt, sentCount, lastSentAt } = fields as Record<
    string,
    unknown
  >
  if (
    typeof newEmail !== 'string' ||
    typeof requestedAt !== 'string' ||
    typeof expiresAt !== 'string' ||
    typeof lastSentAt !== 'string' ||
    !Number.isSafeInteger(sentCount)
  ) {
    return null
  }
  return { tokenHash, newEmail, requestedAt, expiresAt, sentCount: sentCount as number, lastSentAt }
}

/**
 * Only while the index in `KEYS[1]` still holds `ARGV[1]`, what the caller read (empty for none):
 * deletes the superseded record in `KEYS[3]`, unless that is `KEYS[2]` itself, writes the record
 * `ARGV[2]` to `KEYS[2]` and the index value `ARGV[3]` to `KEYS[1]`, both for `ARGV[4]` seconds.
 * Answers `1`, or `0` when the index differs.
 *
 * The DEL is first because a store at `noeviction` refuses a script at its first write that may take
 * memory and lets one that has already written run on: with a record to supersede the script either
 * completes, and with none it is refused whole at the first SET.
 */
export const STORE_EMAIL_CHANGE_SCRIPT = `
if (redis.call('GET', KEYS[1]) or '') ~= ARGV[1] then
  return 0
end
if KEYS[3] ~= KEYS[2] then
  redis.call('DEL', KEYS[3])
end
redis.call('SET', KEYS[2], ARGV[2], 'EX', ARGV[4])
redis.call('SET', KEYS[1], ARGV[3], 'EX', ARGV[4])
return 1`

/**
 * Deletes the record in `KEYS[1]` only while it still holds `ARGV[1]`, what the caller read, and the
 * index in `KEYS[2]` only while it names the token `ARGV[2]`. Answers `1`, or `0` when the record
 * differs and nothing was deleted.
 */
export const CONSUME_EMAIL_CHANGE_SCRIPT = `
if (redis.call('GET', KEYS[1]) or '') ~= ARGV[1] then
  return 0
end
redis.call('DEL', KEYS[1])
local held = redis.call('GET', KEYS[2]) or ''
if string.sub(held, 1, #ARGV[2] + 1) == ARGV[2] .. '\\n' then
  redis.call('DEL', KEYS[2])
end
return 1`

/**
 * Deletes the record in `KEYS[1]` and the index in `KEYS[2]` only while the index still holds
 * `ARGV[1]`, what the caller read. Answers `1`, or `0` when it differs and nothing was deleted.
 */
export const DROP_EMAIL_CHANGE_SCRIPT = `
if (redis.call('GET', KEYS[2]) or '') ~= ARGV[1] then
  return 0
end
redis.call('DEL', KEYS[1])
redis.call('DEL', KEYS[2])
return 1`

/** A new pending change and what it supersedes. */
export interface EmailChangeStorage {
  /** The account index key. */
  indexKey: string
  /** The digest of the new token. */
  tokenHash: string
  /** The record to store under it. */
  record: string
  /** The index value to store. */
  index: string
  /** The lifetime of both, in seconds. */
  ttl: number
  /** What the caller read in the index, or `null` when it read none. `tokenHash` is `''` for a value that names no token. */
  superseded: { raw: string; tokenHash: string } | null
}

/**
 * Stores a pending change over the one its account had, in one step.
 *
 * A failed command never leaves a token the index does not name, or an index that names a token
 * that is not there.
 *
 * @param redis - The store holding them.
 * @param storage - The new change and what it replaces.
 * @returns `false` when the index no longer holds what the caller read, and nothing was written.
 */
export async function storeEmailChange(
  redis: AuthRedisService,
  storage: EmailChangeStorage
): Promise<boolean> {
  const { indexKey, tokenHash, record, index, ttl, superseded } = storage
  const recordKey = emailChangeRecordKey(tokenHash)
  // With nothing superseded the third key is not touched; the new record's key fills the place.
  const supersededKey =
    superseded === null || superseded.tokenHash === ''
      ? recordKey
      : emailChangeRecordKey(superseded.tokenHash)
  const reply = await pinned(
    redis.eval(
      STORE_EMAIL_CHANGE_SCRIPT,
      [indexKey, recordKey, supersededKey],
      [superseded?.raw ?? '', record, index, String(ttl)]
    )
  )
  return integerReply(reply) === 1
}

/**
 * Consumes a pending change's token, and the index when it still names that token.
 *
 * @param redis - The store holding them.
 * @param consumption - The token, what the caller read under it, and the account index.
 * @returns `false` when the record is no longer what the caller read, so another caller consumed it.
 */
export async function consumeEmailChange(
  redis: AuthRedisService,
  consumption: { tokenHash: string; record: string; indexKey: string }
): Promise<boolean> {
  const { tokenHash, record, indexKey } = consumption
  const reply = await pinned(
    redis.eval(
      CONSUME_EMAIL_CHANGE_SCRIPT,
      [emailChangeRecordKey(tokenHash), indexKey],
      [record, tokenHash]
    )
  )
  return integerReply(reply) === 1
}

/**
 * Removes a pending change a read found stale: the record and the index that names it.
 *
 * @param redis - The store holding them.
 * @param stale - The token, the account index and the index value the caller read.
 * @returns `false` when the index no longer holds what the caller read, and nothing was removed.
 */
export async function dropEmailChange(
  redis: AuthRedisService,
  stale: { tokenHash: string; indexKey: string; rawIndex: string }
): Promise<boolean> {
  const { tokenHash, indexKey, rawIndex } = stale
  const reply = await pinned(
    redis.eval(DROP_EMAIL_CHANGE_SCRIPT, [emailChangeRecordKey(tokenHash), indexKey], [rawIndex])
  )
  return integerReply(reply) === 1
}
