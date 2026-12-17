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
 * A request that got a 401, in the session it was sent under, compares the count it was sent under
 * with the current one: a higher count means another request already rotated the pair, so the
 * request is retried with the stored token instead of rotating a second time. Counting writes
 * avoids comparing token values, which a review rightly treats as a secret comparison.
 */
const writes = new WeakMap<AuthTokenStore, number>()

/**
 * The session generation of each store: a sign-in write or a clear made by this package starts a
 * new one. A rotation writes or clears, and a request is retried, only within the generation it
 * started from, so nothing that began under one session lands in the next.
 */
const sessions = new WeakMap<AuthTokenStore, number>()

/**
 * The write or clear of each store that was last started, so a write, and a read, runs only once
 * it is over: until then the store still holds the pair it replaces, under a generation that
 * already belongs to the next session.
 */
const changes = new WeakMap<AuthTokenStore, Promise<void>>()

/** How long a call to a host store may take before its caller gives up, when the host sets none. */
const DEFAULT_STORE_TIMEOUT_MS = 10_000

/** The bound of each store, as a wrapper built over it configured it. */
const bounds = new WeakMap<AuthTokenStore, number>()

/** The store call that gave up. */
export type AuthTokenStoreOperation = 'get' | 'set' | 'clear'

/**
 * A call to the host's {@link AuthTokenStore} that did not settle within the bound, which is
 * `storeTimeout` of the wrapper (default 10 s).
 *
 * The call itself is not cancelled, since a host promise cannot be: it may still settle later. The
 * client keeps every later write and clear of that store behind it, so a late write can neither
 * outlive a logout nor overwrite a newer pair. The message carries no token.
 */
export class AuthTokenStoreTimeoutError extends Error {
  /** The call that gave up. */
  readonly operation: AuthTokenStoreOperation
  /** The bound that elapsed, in milliseconds. */
  readonly timeoutMs: number

  constructor(operation: AuthTokenStoreOperation, timeoutMs: number) {
    super(`The token store did not answer ${operation}() within ${timeoutMs} ms`)
    this.name = 'AuthTokenStoreTimeoutError'
    this.operation = operation
    this.timeoutMs = timeoutMs
  }
}

/**
 * Sets how long a call to `store` may take. Not part of the public API: the wrappers call it with
 * their `storeTimeout`.
 *
 * @param store - A token store.
 * @param timeoutMs - Milliseconds; `0` for no bound.
 */
export function setStoreTimeout(store: AuthTokenStore, timeoutMs: number): void {
  bounds.set(store, timeoutMs)
}

/**
 * Gives up on `work` after the bound of `store`. The work itself keeps running.
 *
 * @param store - The store whose bound applies.
 * @param operation - Named in the error.
 * @param work - What to wait for.
 * @param onTimeout - Run when the bound elapsed first.
 */
function bounded<T>(
  store: AuthTokenStore,
  operation: AuthTokenStoreOperation,
  work: Promise<T>,
  onTimeout?: () => void
): Promise<T> {
  const timeoutMs = bounds.get(store) ?? DEFAULT_STORE_TIMEOUT_MS
  if (timeoutMs === 0) return work
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      onTimeout?.()
      reject(new AuthTokenStoreTimeoutError(operation, timeoutMs))
    }, timeoutMs)
    void (async (): Promise<void> => {
      try {
        const value = await work
        clearTimeout(timer)
        resolve(value)
      } catch (err: unknown) {
        clearTimeout(timer)
        reject(err)
      }
    })()
  })
}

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
 * The session generation of `store`. Not part of the public API.
 *
 * @param store - A token store.
 * @returns The generation, `0` before the first sign-in or clear.
 */
export function sessionOf(store: AuthTokenStore): number {
  return sessions.get(store) ?? 0
}

/**
 * Runs a write or a clear of `store` once the one before it has ended, so the changes land in the
 * order they began even on a store that does not order its own calls. The failure of an earlier
 * change belongs to its caller and does not stop this one.
 *
 * The caller gives up after the bound of the store, but the change stays in line: a clear still
 * runs once the call in front of it ends, so a logout is never skipped. A write whose caller has
 * already given up, and that has not begun, is dropped: its caller was told it failed.
 */
function change(
  store: AuthTokenStore,
  operation: 'set' | 'clear',
  run: () => Promise<void> | void
): Promise<void> {
  const previous = changes.get(store)
  let abandoned = false
  const next = (async (): Promise<void> => {
    try {
      await previous
    } catch {
      // The caller of that change receives its failure; this one only waits for it to end.
    }
    if (abandoned && operation === 'set') return
    await run()
  })()
  changes.set(store, next)
  return bounded(store, operation, next, () => {
    abandoned = true
  })
}

/**
 * Clears `store` and starts a new session generation, so a rotation under way cannot write its
 * pair back. Not part of the public API.
 *
 * @param store - A token store.
 * @returns The generation the clear started, once the store has finished clearing: a caller that
 *   finds the store on another generation afterwards knows a sign-in began during the clear.
 */
export async function clearTokens(store: AuthTokenStore): Promise<number> {
  // Before the clear, so a rotation that finishes while the store clears already sees it.
  const generation = sessionOf(store) + 1
  sessions.set(store, generation)
  await change(store, 'clear', () => store.clear())
  return generation
}

/**
 * Clears `store` only while it still holds the session `generation` names. Every clear that follows
 * an await goes through here, so a sign-in that began during the await keeps its pair. Not part of
 * the public API.
 *
 * @param store - A token store.
 * @param generation - The generation the caller started from.
 * @returns The generation the clear started, or `null` when another session owns the store and
 *   nothing was cleared.
 */
export async function clearIfStill(
  store: AuthTokenStore,
  generation: number
): Promise<number | null> {
  return sessionOf(store) === generation ? clearTokens(store) : null
}

/**
 * Reads the pair of `store` once the write or clear under way has ended, so a request never sends
 * the pair a session change is about to replace. Not part of the public API.
 *
 * @param store - A token store.
 * @returns The stored pair, or `null` when there is none.
 * @throws {AuthTokenStoreTimeoutError} When the wait and the read together outlast the bound.
 * @throws Whatever the store's `get` throws or rejects with.
 */
export function readTokens(store: AuthTokenStore): Promise<AuthTokens | null> {
  return bounded(
    store,
    'get',
    (async (): Promise<AuthTokens | null> => {
      try {
        await changes.get(store)
      } catch {
        // The caller of that change receives its failure; this read only waits for it to end.
      }
      return store.get()
    })()
  )
}

/**
 * Writes a rotated pair, unless a sign-in or a clear started a new session generation since the
 * rotation began. Not part of the public API.
 *
 * @param store - A token store.
 * @param result - The refresh answer; carries a pair.
 * @param generation - The generation the rotation started from.
 * @returns Whether the pair was written.
 * @throws Whatever the store's `set` throws or rejects with, after the store was cleared when it
 *   still held the session the rotation started from.
 */
export async function persistRotation(
  store: AuthTokenStore,
  result: AuthTokens,
  generation: number
): Promise<boolean> {
  if (sessionOf(store) !== generation) return false
  try {
    await change(store, 'set', () => store.set(copyPair(result)))
  } catch (err: unknown) {
    // The server consumed the stored refresh token to issue this pair. Keeping it would replay it
    // past its grace window, which the server reads as theft and answers by revoking the login.
    try {
      await clearIfStill(store, generation)
    } catch {
      // The store that refused the write may refuse the clear; the write's error is the one to report.
    }
    throw err
  }
  // A sign-in or a logout that began while the store wrote owns the store now, and the request that
  // started the rotation is not retried with this pair.
  if (sessionOf(store) !== generation) return false
  writes.set(store, writeCountOf(store) + 1)
  return true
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
 * client's refresh and logout pick the session up. It starts a new session: a rotation still under
 * way for the previous one does not overwrite it.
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
  result: AuthTokens | BearerAuthResult
): Promise<void> {
  if (!hasTokenPair(result)) {
    throw new TypeError(
      "persistAuthResult: the result carries no token pair; the server must use tokenDelivery 'bearer' or 'both'."
    )
  }
  // Before the write, so a rotation that finishes while the store writes already sees it.
  sessions.set(store, sessionOf(store) + 1)
  await change(store, 'set', () => store.set(copyPair(result)))
  writes.set(store, writeCountOf(store) + 1)
}
