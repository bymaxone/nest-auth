/**
 * The Redis keys of a pending address change: the record a token opens, and the index that lets an
 * account find the one change it has pending.
 *
 * Both shapes are part of the contract rust-auth reproduces byte for byte.
 *
 * @layer Constants
 */

import { hmacSha256 } from '../crypto/secure-token'
import { userSubject } from './user-subject'

/**
 * The key of a pending change's record from the digest of its token.
 *
 * @param tokenHash - `sha256(token)`, lowercase hex.
 * @returns The un-namespaced key, `ec:{tokenHash}`.
 */
export function emailChangeRecordKey(tokenHash: string): string {
  return `ec:${tokenHash}`
}

/**
 * The key naming the one pending change of an account.
 *
 * HMAC rather than the bare id so a dump of the keyspace does not list the accounts with a change
 * pending, and over the tenant-scoped subject because a repository id is unique only within a
 * tenant.
 *
 * @param userId - The account.
 * @param tenantId - The tenant the account belongs to.
 * @param hmacKey - The library's identifier-HMAC key.
 * @returns The un-namespaced key, `ecu:{hmac(userSubject)}`.
 */
export function emailChangeIndexKey(userId: string, tenantId: string, hmacKey: string): string {
  return `ecu:${hmacSha256(userSubject('dashboard', userId, tenantId), hmacKey)}`
}
