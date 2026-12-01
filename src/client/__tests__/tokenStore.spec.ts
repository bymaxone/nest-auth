/**
 * Unit tests for the token store port: the in-memory store, the pair check and
 * `persistAuthResult`, the compose point a native sign-in uses to hand a session to the bearer
 * client.
 */

import type { BearerAuthResult } from '@bymax-one/nest-auth/shared'

import {
  type AuthTokenStore,
  clearTokens,
  createMemoryTokenStore,
  hasTokenPair,
  persistAuthResult,
  persistRotation,
  sessionOf,
  writeCountOf
} from '../tokenStore'

/** A bearer result as the server answers it. */
function bearerResult(accessToken = 'access-1', refreshToken = 'refresh-1'): BearerAuthResult {
  return {
    user: { id: 'u1', email: 'a@example.com' } as BearerAuthResult['user'],
    accessToken,
    refreshToken
  }
}

describe('createMemoryTokenStore', () => {
  it('starts empty when given no pair', () => {
    /* The default state is "no session", so a fresh client sends no Authorization header. */
    // Arrange
    const store = createMemoryTokenStore()

    // Act
    const tokens = store.get()

    // Assert
    expect(tokens).toBeNull()
  })

  it('keeps a copy of the initial pair, unaffected by later changes to the object passed in', () => {
    /* The store owns its state: mutating the caller's object must not change the stored pair. */
    // Arrange
    const initial = { accessToken: 'a', refreshToken: 'r' }
    const store = createMemoryTokenStore(initial)

    // Act
    initial.accessToken = 'changed'

    // Assert
    expect(store.get()).toEqual({ accessToken: 'a', refreshToken: 'r' })
    expect(Object.isFrozen(store.get())).toBe(true)
  })

  it('replaces the pair on set, copying only the two tokens, and forgets it on clear', () => {
    /* `set` receives a whole result in practice; only the tokens may land in storage. */
    // Arrange
    const store = createMemoryTokenStore()
    const withExtra = { accessToken: 'a2', refreshToken: 'r2', user: { id: 'u' } }

    // Act
    void store.set(withExtra)
    const afterSet = store.get()
    void store.clear()

    // Assert
    expect(afterSet).toEqual({ accessToken: 'a2', refreshToken: 'r2' })
    expect(store.get()).toBeNull()
  })
})

describe('hasTokenPair', () => {
  it.each([
    [null, false],
    ['string', false],
    [{ accessToken: 'a' }, false],
    [{ accessToken: '', refreshToken: 'r' }, false],
    [{ accessToken: 'a', refreshToken: '' }, false],
    [{ accessToken: 'a', refreshToken: 1 }, false],
    [{ accessToken: 1, refreshToken: 'r' }, false],
    [{ accessToken: 'a', refreshToken: 'r' }, true]
  ])('answers %p with %p', (value, expected) => {
    /* Only two non-empty strings are a pair; a cookie-mode answer has an empty accessToken. */
    // Arrange, Act
    const result = hasTokenPair(value)

    // Assert
    expect(result).toBe(expected)
  })
})

describe('persistAuthResult', () => {
  it('writes the two tokens of the result, nothing else, and counts the write', async () => {
    /* The compose point for an ID-token sign-in: the result goes in, the user stays out. */
    // Arrange
    const set = jest.fn()
    const store: AuthTokenStore = { get: () => null, set, clear: jest.fn() }

    // Act
    await persistAuthResult(store, bearerResult('a1', 'r1'))

    // Assert
    expect(set).toHaveBeenCalledWith({ accessToken: 'a1', refreshToken: 'r1' })
    expect(writeCountOf(store)).toBe(1)
  })

  it('awaits an asynchronous store before resolving', async () => {
    /* A keychain write is asynchronous; resolving before it finishes would let a retry race it. */
    // Arrange
    let finished = false
    const store: AuthTokenStore = {
      get: () => null,
      set: async () => {
        await new Promise((resolve) => setTimeout(resolve, 5))
        finished = true
      },
      clear: jest.fn()
    }

    // Act
    await persistAuthResult(store, bearerResult())

    // Assert
    expect(finished).toBe(true)
  })

  it('refuses a result without a token pair, naming the delivery mode and no token', async () => {
    /* A cookie-mode server answers an empty accessToken and no refreshToken: storing that would
       leave the client believing it holds a session. */
    // Arrange
    const store = createMemoryTokenStore()
    const cookieAnswer = { ...bearerResult('', 'secret-refresh'), refreshToken: '' }

    // Act
    const pending = persistAuthResult(store, cookieAnswer)

    // Assert
    await expect(pending).rejects.toThrow(
      new TypeError(
        "persistAuthResult: the result carries no token pair; the server must use tokenDelivery 'bearer' or 'both'."
      )
    )
    expect(store.get()).toBeNull()
    expect(writeCountOf(store)).toBe(0)
  })

  it('propagates a failed write and does not count it', async () => {
    /* A keychain that throws must be seen by the caller, never treated as written. */
    // Arrange
    const failure = new Error('keychain locked')
    const store: AuthTokenStore = {
      get: () => null,
      set: () => Promise.reject(failure),
      clear: jest.fn()
    }

    // Act
    const pending = persistAuthResult(store, bearerResult())

    // Assert
    await expect(pending).rejects.toBe(failure)
    expect(writeCountOf(store)).toBe(0)
  })
})

describe('session generations', () => {
  it('starts a new generation on a sign-in write and on a clear, and not on a rotation write', async () => {
    /* Only a sign-in or a clear ends a session; a rotation continues the one it started from. */
    // Arrange
    const store = createMemoryTokenStore()
    const before = sessionOf(store)

    // Act
    await persistAuthResult(store, bearerResult())
    const afterSignIn = sessionOf(store)
    const wrote = await persistRotation(store, bearerResult('a2', 'r2'), afterSignIn)
    const afterRotation = sessionOf(store)
    await clearTokens(store)

    // Assert
    expect(before).toBe(0)
    expect(afterSignIn).toBe(1)
    expect(wrote).toBe(true)
    expect(afterRotation).toBe(1)
    expect(sessionOf(store)).toBe(2)
    expect(store.get()).toBeNull()
    expect(writeCountOf(store)).toBe(2)
  })

  it('writes a rotated pair, copying only the tokens, while the generation is unchanged', async () => {
    /* The rotation's write counts, so a request that waited on it retries with the stored token. */
    // Arrange
    const set = jest.fn()
    const store: AuthTokenStore = { get: () => null, set, clear: jest.fn() }

    // Act
    const wrote = await persistRotation(store, bearerResult('a1', 'r1'), sessionOf(store))

    // Assert
    expect(wrote).toBe(true)
    expect(set).toHaveBeenCalledWith({ accessToken: 'a1', refreshToken: 'r1' })
    expect(writeCountOf(store)).toBe(1)
  })

  it('writes nothing for a generation a sign-in or a clear has ended', async () => {
    /* A pair rotated from an ended session must not overwrite or revive the store. */
    // Arrange
    const store = createMemoryTokenStore()
    const started = sessionOf(store)
    await clearTokens(store)

    // Act
    const wrote = await persistRotation(store, bearerResult(), started)

    // Assert
    expect(wrote).toBe(false)
    expect(store.get()).toBeNull()
    expect(writeCountOf(store)).toBe(0)
  })

  it.each([
    [
      'a sign-in write',
      (store: AuthTokenStore): Promise<void> => persistAuthResult(store, bearerResult('b', 'rb'))
    ],
    ['a clear', (store: AuthTokenStore): Promise<void> => clearTokens(store)]
  ])('ends the generation as soon as %s begins, before the store finishes', async (_label, end) => {
    /* A keychain is asynchronous: a rotation finishing meanwhile must already see the new session. */
    // Arrange
    let finish!: () => void
    const held = new Promise<void>((resolve) => {
      finish = resolve
    })
    const set = jest.fn(() => held)
    const store: AuthTokenStore = { get: () => null, set, clear: () => held }
    const started = sessionOf(store)

    // Act
    const ending = end(store)
    const wrote = await persistRotation(store, bearerResult('a2', 'r2'), started)
    finish()
    await ending

    // Assert
    expect(wrote).toBe(false)
    expect(set).not.toHaveBeenCalledWith({ accessToken: 'a2', refreshToken: 'r2' })
  })
})
