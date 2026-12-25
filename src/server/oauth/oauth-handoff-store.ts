/**
 * @fileoverview Writes, and spends, the record a central callback leaves for the originating host.
 *
 * The code the browser carries is random and never stored: the record lives under the hash of it, for
 * `handoffTtlSeconds`, and is taken out of Redis exactly once.
 *
 * @layer OAuth
 */

import { generateSecureToken, sha256 } from '../crypto/secure-token'
import { AUTH_ERROR_CODES } from '../errors/auth-error-codes'
import { AuthException } from '../errors/auth-exception'
import { logEvent } from '../observability/log-event'
import { parseJson, stringifyJson } from '../utils/captured-builtins'
import { checked, pinned } from '../utils/settle'
import { isHandoffRecord, type HandoffRecord } from './oauth-handoff-record'
import type { OAuthStateDeps } from './oauth-state-store'

/**
 * Stores the record and answers the code that redeems it.
 *
 * @param deps - What the step reads and logs through.
 * @param record - What the originating host needs to open the session.
 * @param ttlSeconds - How long the code lives.
 * @returns The raw code, 64 hex characters.
 * @throws `AuthException(OAUTH_FAILED)` when the key is taken.
 */
export async function mintHandoff(
  deps: OAuthStateDeps,
  record: HandoffRecord,
  ttlSeconds: number
): Promise<string> {
  const code = generateSecureToken(32)
  const written = await pinned(
    deps.redis.setIfAbsent(`oh:${sha256(code)}`, stringifyJson(record), ttlSeconds)
  )
  if (!written) throw new AuthException(AUTH_ERROR_CODES.OAUTH_FAILED)
  return checked(code)
}

/**
 * Reads and deletes the record of a code, in one step so it can be used once.
 *
 * @param deps - What the step reads and logs through.
 * @param code - The raw code from the handoff request.
 * @returns The record.
 * @throws `AuthException(OAUTH_FAILED)` for a record that is missing, unparseable or malformed.
 */
export async function redeemHandoff(deps: OAuthStateDeps, code: string): Promise<HandoffRecord> {
  const raw = await pinned(deps.redis.getdel(`oh:${sha256(code)}`))
  if (!raw) return refuse(deps, 'invalid_or_expired')
  let parsed: unknown
  try {
    parsed = parseJson(raw)
  } catch {
    return refuse(deps, 'unparseable')
  }
  if (!isHandoffRecord(parsed)) return refuse(deps, 'malformed')
  return checked(parsed)
}

function refuse(deps: OAuthStateDeps, reason: string): never {
  logEvent(deps.logger, 'AUTH_OAUTH_HANDOFF_REFUSED', { reason })
  throw new AuthException(AUTH_ERROR_CODES.OAUTH_FAILED)
}
