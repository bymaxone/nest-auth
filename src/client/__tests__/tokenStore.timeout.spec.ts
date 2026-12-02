/**
 * A host store that never answers must not stall the client: each get, set and clear gives up
 * after a bound with a typed error, and the changes that come after it still land in order, so a
 * write that settles late can neither survive a logout nor overwrite a newer pair.
 */

import {
  type AuthTokens,
  type AuthTokenStore,
  createBearerAuthClient,
  createBearerAuthFetch,
  createMemoryTokenStore,
  persistAuthResult
} from '../index'
import {
  AuthTokenStoreTimeoutError,
  clearTokens,
  persistRotation,
  readTokens,
  sessionOf,
  setStoreTimeout
} from '../tokenStore'

const BOUND_MS = 25
const PAIR_A: AuthTokens = { accessToken: 'access-a', refreshToken: 'refresh-a' }
const PAIR_B = { accessToken: 'access-b', refreshToken: 'refresh-b' } as Parameters<
  typeof persistAuthResult
>[1]
const PAIR_C = { accessToken: 'access-c', refreshToken: 'refresh-c' } as Parameters<
  typeof persistAuthResult
>[1]

/** Lets every promise that can settle without outside help do so. */
function settled(): Promise<void> {
  return new Promise((resolve) => setImmediate(resolve))
}

/** Waits longer than the bound, so a call that gave up has given up. */
function pastTheBound(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, BOUND_MS * 3))
}

/** A store whose first `hang` call blocks until `release`, then does its work. */
function hangingStore(hang: 'get' | 'set' | 'clear'): {
  store: AuthTokenStore
  release: () => void
  calls: string[]
} {
  const inner = createMemoryTokenStore(PAIR_A)
  const calls: string[] = []
  let release: () => void = () => undefined
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  let hung = false
  const holdOnce = async (name: string): Promise<void> => {
    if (name === hang && !hung) {
      hung = true
      await gate
    }
  }
  const store: AuthTokenStore = {
    get: async () => {
      calls.push('get')
      await holdOnce('get')
      return inner.get()
    },
    set: async (tokens) => {
      calls.push(`set:${tokens.accessToken}`)
      await holdOnce('set')
      await inner.set(tokens)
    },
    clear: async () => {
      calls.push('clear')
      await holdOnce('clear')
      await inner.clear()
    }
  }
  return { store, release: () => release(), calls }
}

describe('token store calls — bounded', () => {
  it.each(['get', 'set', 'clear'] as const)(
    'rejects a %s that never settles with a typed error, after the bound',
    async (operation) => {
      /* The bound is what lets a stuck keychain fail a request instead of hanging it. */
      // Arrange
      const { store } = hangingStore(operation)
      setStoreTimeout(store, BOUND_MS)
      const started = Date.now()

      // Act
      const call =
        operation === 'get'
          ? readTokens(store)
          : operation === 'set'
            ? persistAuthResult(store, PAIR_B)
            : clearTokens(store)
      const failure = await call.then(
        () => null,
        (err: unknown) => err
      )

      // Assert
      expect(failure).toBeInstanceOf(AuthTokenStoreTimeoutError)
      expect((failure as AuthTokenStoreTimeoutError).operation).toBe(operation)
      expect((failure as AuthTokenStoreTimeoutError).timeoutMs).toBe(BOUND_MS)
      expect((failure as AuthTokenStoreTimeoutError).name).toBe('AuthTokenStoreTimeoutError')
      expect((failure as AuthTokenStoreTimeoutError).message).toBe(
        `The token store did not answer ${operation}() within ${BOUND_MS} ms`
      )
      expect(Date.now() - started).toBeLessThan(BOUND_MS * 20)
    }
  )

  it('carries no token in the error', async () => {
    /* The error is logged by hosts; a token in it is a leak. */
    // Arrange
    const { store } = hangingStore('set')
    setStoreTimeout(store, BOUND_MS)

    // Act
    const failure = (await persistAuthResult(store, PAIR_B).catch(
      (err: unknown) => err
    )) as AuthTokenStoreTimeoutError

    // Assert
    const everything = JSON.stringify({
      ...failure,
      message: failure.message,
      stack: failure.stack
    })
    expect(everything).not.toContain('access-b')
    expect(everything).not.toContain('refresh-b')
    expect(everything).not.toContain('access-a')
    expect(everything).not.toContain('refresh-a')
  })

  it('does not hold a read past the bound behind a write that never settles', async () => {
    /* A hung write is in front of the read in the queue; the read still gives up on time. */
    // Arrange
    const { store, calls } = hangingStore('set')
    setStoreTimeout(store, BOUND_MS)
    void persistAuthResult(store, PAIR_B).catch(() => undefined)
    await settled()

    // Act
    const failure = await readTokens(store).catch((err: unknown) => err)

    // Assert
    expect(failure).toBeInstanceOf(AuthTokenStoreTimeoutError)
    expect(calls).not.toContain('get')
  })

  it('gives each call its own bound, so a hung store fails every later operation in turn', async () => {
    /* Nothing queues up unbounded behind the one that hung. */
    // Arrange
    const { store } = hangingStore('set')
    setStoreTimeout(store, BOUND_MS)
    void persistAuthResult(store, PAIR_B).catch(() => undefined)
    await settled()

    // Act
    const first = await clearTokens(store).catch((err: unknown) => err)
    const second = await persistAuthResult(store, PAIR_C).catch((err: unknown) => err)

    // Assert
    expect(first).toBeInstanceOf(AuthTokenStoreTimeoutError)
    expect(second).toBeInstanceOf(AuthTokenStoreTimeoutError)
  })

  it('waits without a bound when the bound is 0', async () => {
    /* `0` means none, as it does for the request timeout. */
    // Arrange
    const { store, release } = hangingStore('get')
    setStoreTimeout(store, 0)
    let outcome = 'pending'
    void readTokens(store).then(
      () => (outcome = 'resolved'),
      () => (outcome = 'rejected')
    )

    // Act
    await pastTheBound()
    const whileHung = outcome
    release()
    await settled()

    // Assert
    expect(whileHung).toBe('pending')
    expect(outcome).toBe('resolved')
  })

  it('takes the bound from the configuration of the wrapper', async () => {
    /* `storeTimeout` is the one knob a host has. */
    // Arrange
    const { store } = hangingStore('get')
    createBearerAuthFetch({
      baseUrl: 'https://api.example.com',
      tokenStore: store,
      storeTimeout: BOUND_MS
    })

    // Act
    const failure = (await readTokens(store).catch((err: unknown) => err)) as
      AuthTokenStoreTimeoutError | undefined

    // Assert
    expect(failure?.timeoutMs).toBe(BOUND_MS)
  })

  it.each([-1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, 2 ** 31])(
    'refuses a storeTimeout of %s',
    (storeTimeout) => {
      /* The same range the request timeout accepts, and an error that says what the range is. */
      // Arrange
      const build = (): unknown =>
        createBearerAuthFetch({
          baseUrl: 'https://api.example.com',
          tokenStore: createMemoryTokenStore(),
          storeTimeout
        })

      // Assert
      expect(build).toThrow(TypeError)
      expect(build).toThrow(
        'createBearerAuthFetch: storeTimeout must be a whole number of milliseconds from 0 to 2147483647.'
      )
    }
  )
})

describe('token store calls — a call that settles late', () => {
  it('leaves nothing readable once a logout resolved, however late a timed-out write lands', async () => {
    /* The write that gave up still reaches the store; the clear is queued behind it, not around it. */
    // Arrange
    const { store, release } = hangingStore('set')
    setStoreTimeout(store, BOUND_MS)
    const signIn = persistAuthResult(store, PAIR_B).catch((err: unknown) => err)
    await settled()
    const logout = clearTokens(store).catch((err: unknown) => err)
    await pastTheBound()
    expect(await signIn).toBeInstanceOf(AuthTokenStoreTimeoutError)
    expect(await logout).toBeInstanceOf(AuthTokenStoreTimeoutError)

    // Act
    release()
    await settled()
    await settled()

    // Assert
    expect(await store.get()).toBeNull()
  })

  it('never lets a late older write overwrite a newer pair', async () => {
    /* The newer sign-in is queued behind the hung write, so the late one lands first. */
    // Arrange
    const { store, release } = hangingStore('set')
    setStoreTimeout(store, 5_000)
    const older = persistAuthResult(store, PAIR_B)
    await settled()
    const newer = persistAuthResult(store, PAIR_C)
    await settled()

    // Act
    release()
    await older
    await newer

    // Assert
    expect(await store.get()).toEqual({ accessToken: 'access-c', refreshToken: 'refresh-c' })
  })

  it('does not run a write whose caller already gave up, once the one in front of it ends', async () => {
    /* A sign-in told it failed must not appear later as a session. */
    // Arrange
    const { store, release, calls } = hangingStore('set')
    setStoreTimeout(store, BOUND_MS)
    void persistAuthResult(store, PAIR_B).catch(() => undefined)
    await settled()
    const abandoned = await persistAuthResult(store, PAIR_C).catch((err: unknown) => err)

    // Act
    release()
    await settled()
    await settled()

    // Assert
    expect(abandoned).toBeInstanceOf(AuthTokenStoreTimeoutError)
    expect(calls).toEqual(['set:access-b'])
  })

  it('clears the store when the write of a rotated pair timed out, once that write ended', async () => {
    /* The server consumed the refresh token; keeping the old pair would replay it. */
    // Arrange
    const { store, release } = hangingStore('set')
    setStoreTimeout(store, BOUND_MS)
    const generation = sessionOf(store)

    // Act
    const failure = await persistRotation(store, PAIR_B, generation).catch((err: unknown) => err)
    release()
    await settled()
    await settled()

    // Assert
    expect(failure).toBeInstanceOf(AuthTokenStoreTimeoutError)
    expect(await store.get()).toBeNull()
  })

  it('goes on after a call that timed out once the store answers again', async () => {
    /* The queue is not poisoned: the next write after the late one lands normally. */
    // Arrange
    const { store, release } = hangingStore('set')
    setStoreTimeout(store, BOUND_MS)
    await persistAuthResult(store, PAIR_B).catch(() => undefined)
    release()
    await settled()

    // Act
    await persistAuthResult(store, PAIR_C)

    // Assert
    expect(await readTokens(store)).toEqual({ accessToken: 'access-c', refreshToken: 'refresh-c' })
  })
})

describe('token store calls — the timer', () => {
  afterEach(() => {
    jest.useRealTimers()
  })

  it('leaves no timer pending once a call settled in time', async () => {
    /* A timer left behind keeps a process alive and fires into a call that already ended. */
    // Arrange
    jest.useFakeTimers()
    const store = createMemoryTokenStore(PAIR_A)

    // Act
    await readTokens(store)
    await persistAuthResult(store, PAIR_B)
    await clearTokens(store)

    // Assert
    expect(jest.getTimerCount()).toBe(0)
  })

  it('leaves no timer pending once a call failed in time', async () => {
    /* The failure path of the store must release the timer as well. */
    // Arrange
    jest.useFakeTimers()
    const store: AuthTokenStore = {
      get: () => Promise.reject(new Error('keychain locked')),
      set: () => undefined,
      clear: () => undefined
    }

    // Act
    await readTokens(store).catch(() => undefined)

    // Assert
    expect(jest.getTimerCount()).toBe(0)
  })
})

describe('token store calls — the side that loses the race', () => {
  it.each(['get', 'set', 'clear'] as const)(
    'raises no unhandled rejection when a %s fails after the bound fired',
    async (operation) => {
      /* The caller already got the typed error; the late failure has nobody left to tell. */
      // Arrange
      const unhandled: unknown[] = []
      const listener = (reason: unknown): void => {
        unhandled.push(reason)
      }
      process.on('unhandledRejection', listener)
      let fail: () => void = () => undefined
      const gate = new Promise<void>((_resolve, reject) => {
        fail = () => reject(new Error('keychain gave up'))
      })
      const store: AuthTokenStore = {
        get: () => gate.then(() => null),
        set: () => gate,
        clear: () => gate
      }
      setStoreTimeout(store, BOUND_MS)

      // Act
      try {
        const call =
          operation === 'get'
            ? readTokens(store)
            : operation === 'set'
              ? persistAuthResult(store, PAIR_B)
              : clearTokens(store)
        const failure = await call.catch((err: unknown) => err)
        fail()
        await pastTheBound()
        await settled()

        // Assert
        expect(failure).toBeInstanceOf(AuthTokenStoreTimeoutError)
        expect(unhandled).toEqual([])
      } finally {
        process.off('unhandledRejection', listener)
      }
    }
  )
})

describe('token store calls — a logout whose clear timed out', () => {
  it('rejects, and no request carries the old bearer afterwards', async () => {
    /* The rejection means persistence failed; the session is over for the client all the same. */
    // Arrange
    const { store } = hangingStore('clear')
    const fetchSpy = jest.fn(async () => new Response(null, { status: 204 }))
    globalThis.fetch = fetchSpy
    const client = createBearerAuthClient({
      baseUrl: 'https://api.example.com',
      tokenStore: store,
      storeTimeout: BOUND_MS
    })

    // Act
    const logout = await client.logout().then(
      () => null,
      (err: unknown) => err
    )
    fetchSpy.mockClear()
    const request = await client.authFetch('/api/projects').then(
      () => null,
      (err: unknown) => err
    )

    // Assert
    expect(logout).toBeInstanceOf(AuthTokenStoreTimeoutError)
    expect(request).toBeInstanceOf(AuthTokenStoreTimeoutError)
    const sent = fetchSpy.mock.calls as unknown[][]
    expect(JSON.stringify(sent)).not.toContain('access-a')
    expect(sent).toHaveLength(0)
  })

  it('still clears the store when the read before the logout timed out', async () => {
    /* A rejected logout must not leave the pair to come back once the hung read settles. */
    // Arrange
    const { store, release, calls } = hangingStore('get')
    const fetchSpy = jest.fn(async () => new Response(null, { status: 204 }))
    globalThis.fetch = fetchSpy
    const client = createBearerAuthClient({
      baseUrl: 'https://api.example.com',
      tokenStore: store,
      storeTimeout: BOUND_MS
    })

    // Act
    const logout = await client.logout().then(
      () => null,
      (err: unknown) => err
    )
    release()
    await settled()
    await settled()
    await client.authFetch('/api/projects').catch(() => undefined)

    // Assert
    expect(logout).toBeInstanceOf(AuthTokenStoreTimeoutError)
    expect(calls).toContain('clear')
    expect(await store.get()).toBeNull()
    expect(JSON.stringify(fetchSpy.mock.calls)).not.toContain('access-a')
  })
})
