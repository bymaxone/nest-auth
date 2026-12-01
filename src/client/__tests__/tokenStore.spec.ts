/**
 * Unit tests for the token store port: the in-memory store, the pair check and
 * `persistAuthResult`, the compose point a native sign-in uses to hand a session to the bearer
 * client.
 */

import type { BearerAuthResult } from '@bymax-one/nest-auth/shared'

import {
  type AuthTokenStore,
  createMemoryTokenStore,
  hasTokenPair,
  persistAuthResult,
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
