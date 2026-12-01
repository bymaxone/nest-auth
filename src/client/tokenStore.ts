/**
 * The token store port of the bearer client, its in-memory implementation, and the one function
 * that writes a server's answer into a store.
 *
 * The package never decides where a token lives. A native host backs {@link AuthTokenStore} with
 * the platform keychain (for example `expo-secure-store`); this file imports none of those, and
 * nothing here reads `window`, `document` or `localStorage`.
 */

import type { BearerAuthResult } from '@bymax-one/nest-auth/shared'

/** The pair a bearer session consists of. */
export interface AuthTokens {
  /** Short-lived JWT sent as `Authorization: Bearer <accessToken>`. */
  readonly accessToken: string
  /** Opaque token presented, in the body, to the refresh and logout routes only. */
  readonly refreshToken: string
}

/**
 * Where a bearer client keeps its token pair. Supplied by the host.
 *
 * Each method may answer synchronously or with a promise, so a keychain API and a plain variable
 * both fit. A method that throws or rejects is an error the caller sees: the client never treats a
 * failed write as written.
 *
 * Back it with the platform keychain (iOS Keychain, Android Keystore), never with plain storage
 * such as `AsyncStorage`, a file, or a log.
 */
export interface AuthTokenStore {
  /** The stored pair, or `null` when there is none. */
  get(): Promise<AuthTokens | null> | AuthTokens | null
  /** Replaces the stored pair. */
  set(tokens: AuthTokens): Promise<void> | void
  /** Removes the stored pair. */
  clear(): Promise<void> | void
}

/**
 * How many times this package has written each store.
 *
 * A request that got a 401 compares the count it was sent under with the current one: a higher
 * count means another request already rotated the pair (or a sign-in replaced it), so the request
 * is retried with the stored token instead of rotating a second time. Counting writes avoids
 * comparing token values, which a review rightly treats as a secret comparison.
 */
const writes = new WeakMap<AuthTokenStore, number>()

/**
 * How many times this package has written `store`.
 *
 * Not part of the public API.
 *
 * @param store - A token store.
 * @returns The count, `0` before the first write.
 */
export function writeCountOf(store: AuthTokenStore): number {
  return writes.get(store) ?? 0
}

/**
 * A token store that keeps the pair in a variable, for tests and for a process that is allowed to
 * lose its session when it exits.
 *
 * It stores a copy, so a later change to the object passed in changes nothing here.
 *
 * @param initial - A pair to start with; omitted, the store starts empty.
 * @returns A store whose state lives only as long as the returned object.
 */
export function createMemoryTokenStore(initial?: AuthTokens): AuthTokenStore {
  let tokens: AuthTokens | null = initial === undefined ? null : copyPair(initial)
  return {
    get: () => tokens,
    set: (next): void => {
      tokens = copyPair(next)
    },
    clear: (): void => {
      tokens = null
    }
  }
}

/**
 * A frozen copy of the two tokens and nothing else.
 *
 * @param tokens - Any object carrying the pair; other fields (a `user`, say) are not copied.
 * @returns The copy.
 */
function copyPair(tokens: AuthTokens): AuthTokens {
  return Object.freeze({ accessToken: tokens.accessToken, refreshToken: tokens.refreshToken })
}

/**
 * Whether a value carries a usable token pair: two non-empty strings.
 *
 * @param value - Anything, typically a parsed response body.
 * @returns `true` when both tokens are non-empty strings.
 */
export function hasTokenPair(value: unknown): value is AuthTokens {
  if (typeof value !== 'object' || value === null) return false
  const { accessToken, refreshToken } = value as Partial<Record<keyof AuthTokens, unknown>>
  return (
    typeof accessToken === 'string' &&
    accessToken.length > 0 &&
    typeof refreshToken === 'string' &&
    refreshToken.length > 0
  )
}

/**
 * Writes the token pair of a bearer auth result into a store, and nothing else of it.
 *
 * The bearer client calls this for every flow it runs. Call it yourself for a session obtained
 * outside that client, such as a native sign-in that exchanges a provider's ID token, so the
 * client's refresh and logout pick the session up.
 *
 * @example
 * ```ts
 * const result: BearerAuthResult = await exchangeIdToken(...)
 * await persistAuthResult(tokenStore, result)
 * ```
 *
 * @param store - The store the bearer client was built with.
 * @param result - What the server answered under bearer delivery.
 * @returns Once the store has finished writing.
 * @throws {TypeError} When the result does not carry two non-empty tokens, which is what a server
 *   under `tokenDelivery: 'cookie'` answers. No token value appears in the message.
 * @throws Whatever the store's `set` throws or rejects with.
 */
export async function persistAuthResult(
  store: AuthTokenStore,
  result: BearerAuthResult
): Promise<void> {
  if (!hasTokenPair(result)) {
    throw new TypeError(
      "persistAuthResult: the result carries no token pair; the server must use tokenDelivery 'bearer' or 'both'."
    )
  }
  await store.set(copyPair(result))
  writes.set(store, writeCountOf(store) + 1)
}
