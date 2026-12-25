/**
 * @fileoverview Reads back, and spends, the state record of an OAuth flow.
 *
 * `OAuthService` writes the record when a flow starts; the callback comes here to prove the browser
 * is the one that started it and to take the record out of Redis exactly once.
 *
 * @layer OAuth
 */

import type { LoggerService } from '@nestjs/common'

import { sha256, timingSafeCompare } from '../crypto/secure-token'
import { AUTH_ERROR_CODES } from '../errors/auth-error-codes'
import { AuthException } from '../errors/auth-exception'
import { logEvent } from '../observability/log-event'
import type { AuthRedisService } from '../redis/auth-redis.service'
import { parseJson } from '../utils/captured-builtins'
import { checked, pinned } from '../utils/settle'
import { isStoredOAuthState, type StoredOAuthState } from './oauth-state'

/** What the state steps read and log through. */
export interface OAuthStateDeps {
  /** The store the state record lives in. */
  readonly redis: Pick<AuthRedisService, 'getdel' | 'setIfAbsent'>
  /** The service's logger, so a line keeps the service's name. */
  readonly logger: Pick<LoggerService, 'log' | 'warn' | 'error'>
}

/** A state record that names the origin its flow started on, as the central callback requires. */
export type CentralOAuthState = StoredOAuthState & { readonly originHost: string }

/**
 * Validates and spends the `state` of a callback.
 *
 * The state must be bound to this browser by the `oauth_state` cookie, must exist (and is
 * deleted as it is read), must parse, and must name the provider the callback names.
 *
 * @param deps - What the step reads and logs through.
 * @param provider - The provider named by the callback path.
 * @param state - The `state` query value.
 * @param stateCookie - The `oauth_state` cookie value, or `undefined` when none was sent.
 * @returns The stored record of the flow, which must not name an origin.
 * @throws `AuthException(OAUTH_FAILED)` for a state that is unbound, missing, unparseable,
 *   malformed, minted for another provider or written for the central callback.
 */
export async function consumeState(
  deps: OAuthStateDeps,
  provider: string,
  state: string,
  stateCookie: string | undefined
): Promise<StoredOAuthState> {
  // Bind the callback to the browser that started the flow (RFC 6749 §10.12). A `state`
  // that merely exists in Redis proves only that *somebody* started a flow: an attacker can
  // run their own authorization to the point of holding a valid `?code=…&state=…` URL, never
  // visit it, and lure the victim there instead — the victim's browser would then be logged
  // into the attacker's account, and anything they added afterwards would be the attacker's
  // to read. Only the cookie distinguishes the two, so a missing one is as fatal as a wrong
  // one. Checked before `getdel` so a callback that fails the binding cannot burn a state
  // the legitimate browser is still entitled to complete. Hashes are compared rather than
  // the raw values so the constant-time path is not skipped by a length mismatch.
  if (stateCookie === undefined || !timingSafeCompare(sha256(state), sha256(stateCookie))) {
    logEvent(deps.logger, 'AUTH_OAUTH_STATE_REFUSED', { reason: 'not_bound' })
    throw new AuthException(AUTH_ERROR_CODES.OAUTH_FAILED)
  }

  return checked(await pinned(readBoundState(deps, provider, state, false)))
}

/**
 * Consumes the state of a flow whose callback arrives on the central host. That host never held the
 * `oauth_state` cookie, so none is read here: the handoff proves the browser later. The record must
 * name the origin the flow started on.
 *
 * @param deps - What the step reads and logs through.
 * @param provider - The provider named in the callback's URL path.
 * @param state - The `state` query value.
 * @returns The stored record of the flow, with its origin.
 * @throws `AuthException(OAUTH_FAILED)` for a state that is missing, unparseable, malformed, minted
 *   for another provider or written without an origin.
 */
export async function consumeCentralState(
  deps: OAuthStateDeps,
  provider: string,
  state: string
): Promise<CentralOAuthState> {
  return (await pinned(readBoundState(deps, provider, state, true))) as CentralOAuthState
}

/** Reads the record and checks that it belongs to this provider and to this half of the flow. */
async function readBoundState(
  deps: OAuthStateDeps,
  provider: string,
  state: string,
  central: boolean
): Promise<StoredOAuthState> {
  const stored = await pinned(readState(deps, state))

  // Mix-up defence (RFC 9700 §2.1/§4.4). `provider` here comes from the callback's own URL
  // path; the record says which provider the flow was actually started with. A mismatch means
  // this state was minted for somebody else, and consuming it would forward the `code` and
  // the PKCE `code_verifier` to a provider the user never authorized — which is exactly what
  // lets a hostile provider redeem an honest one's code.
  //
  // A plain comparison, deliberately, unlike the state-cookie binding above: this is not a
  // secret. Both sides are provider names drawn from the registered plugins, and the
  // callback's own value is a URL path segment the caller supplied. There is nothing here for
  // a timing side channel to reveal, and a constant-time compare would only imply otherwise.
  if (stored.provider !== provider) {
    logEvent(deps.logger, 'AUTH_OAUTH_STATE_REFUSED', { reason: 'provider_mismatch' })
    throw new AuthException(AUTH_ERROR_CODES.OAUTH_FAILED)
  }

  // The record decides which half of the flow it belongs to; the two never mix.
  if (central && stored.originHost === undefined) {
    logEvent(deps.logger, 'AUTH_OAUTH_STATE_REFUSED', { reason: 'origin_missing' })
    throw new AuthException(AUTH_ERROR_CODES.OAUTH_FAILED)
  }
  if (!central && stored.originHost !== undefined) {
    logEvent(deps.logger, 'AUTH_OAUTH_STATE_REFUSED', { reason: 'origin_unexpected' })
    throw new AuthException(AUTH_ERROR_CODES.OAUTH_FAILED)
  }

  return checked(stored)
}

/**
 * Reads and deletes the state record of a flow, in one step so it can be used once.
 *
 * @param deps - What the step reads and logs through.
 * @param state - The `state` query value.
 * @returns The stored record.
 * @throws `AuthException(OAUTH_FAILED)` for a state that is missing, unparseable or malformed.
 */
async function readState(deps: OAuthStateDeps, state: string): Promise<StoredOAuthState> {
  // Atomically read and delete the CSRF state — single-use enforcement.
  const stateKey = `os:${sha256(state)}`
  const rawState = await pinned(deps.redis.getdel(stateKey))

  if (!rawState) {
    logEvent(deps.logger, 'AUTH_OAUTH_STATE_REFUSED', { reason: 'invalid_or_expired' })
    throw new AuthException(AUTH_ERROR_CODES.OAUTH_FAILED)
  }

  let parsedState: unknown
  try {
    parsedState = parseJson(rawState)
  } catch {
    // A state key that exists but does not parse is corrupted storage, not a stale or
    // forged callback — the two are indistinguishable to the caller (both answer
    // OAUTH_FAILED) and only this line tells them apart in an operator's logs.
    // `parsedState` stays undefined, and the check below refuses it with the same error.
    logEvent(deps.logger, 'AUTH_OAUTH_STATE_REFUSED', { reason: 'unparseable' })
  }

  if (!isStoredOAuthState(parsedState)) {
    throw new AuthException(AUTH_ERROR_CODES.OAUTH_FAILED)
  }

  return checked(parsedState)
}
