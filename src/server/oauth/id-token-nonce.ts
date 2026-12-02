/**
 * @fileoverview The one-time nonce of a native ID-token sign-in: minted by `POST oauth/:provider/nonce`, spent by
 * the sign-in that carries it.
 *
 * Only `sha256(nonce)` becomes a Redis key, so a dump never yields a nonce a sign-in would accept. The value is the
 * binding `provider:tenant` the nonce was issued for.
 *
 * @layer OAuth
 */

import { generateSecureToken, sha256, timingSafeCompare } from '../crypto/secure-token'
import { AUTH_ERROR_CODES } from '../errors/auth-error-codes'
import { AuthException } from '../errors/auth-exception'
import type { AuthRedisService } from '../redis/auth-redis.service'
import { pinned } from '../utils/settle'

/** Lifetime of a nonce in seconds (10 minutes). */
export const ID_TOKEN_NONCE_TTL_SECONDS = 600

/** Entropy of a nonce, in bytes. */
const ID_TOKEN_NONCE_ENTROPY_BYTES = 32

/** What the nonce steps need of the store. */
type NonceStore = Pick<AuthRedisService, 'set' | 'getdel'>

/**
 * Refuses a request that carries no nonce. The caller runs it before the provider's keys are fetched, so a
 * request with nothing to check costs no outbound call; `spendNonce` runs after the token verified, so a forged
 * token cannot burn the nonce its app still holds.
 *
 * @param nonce - The nonce of the request body.
 * @throws `AuthException(OAUTH_FAILED)` when it is absent.
 */
export function requireNonce(nonce: string | null | undefined): void {
  if (nonce === undefined || nonce === null) throw new AuthException(AUTH_ERROR_CODES.OAUTH_FAILED)
}

/**
 * Mints a nonce bound to a provider and a tenant, written with its lifetime in one command.
 *
 * @param store - The Redis store.
 * @param binding - `provider:tenant`.
 * @returns The raw nonce, never persisted in this form.
 */
export async function mintNonce(store: NonceStore, binding: string): Promise<string> {
  const nonce = generateSecureToken(ID_TOKEN_NONCE_ENTROPY_BYTES)
  await pinned(store.set(`oin:${sha256(nonce)}`, binding, ID_TOKEN_NONCE_TTL_SECONDS))
  return nonce
}

/**
 * Spends a nonce in one round trip, whether or not its binding matches: `GETDEL` lets the first sign-in win and
 * burns a nonce presented for the wrong provider or tenant.
 *
 * @param store - The Redis store.
 * @param nonce - The raw nonce the app sent.
 * @param binding - `provider:tenant` of the sign-in.
 * @throws `AuthException(OAUTH_FAILED)` for a nonce that is unknown, expired, used or issued for another binding;
 *   a Redis failure propagates, so an outage never accepts a nonce.
 */
export async function spendNonce(
  store: NonceStore,
  nonce: string | null | undefined,
  binding: string
): Promise<void> {
  const stored = await pinned(store.getdel(`oin:${sha256(nonce ?? '')}`))
  if (stored === null || !timingSafeCompare(stored, binding)) {
    throw new AuthException(AUTH_ERROR_CODES.OAUTH_FAILED)
  }
}
