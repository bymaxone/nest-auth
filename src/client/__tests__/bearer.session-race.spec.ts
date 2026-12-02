/**
 * An await that resumes after a sign-in must not act on the session the sign-in replaced. One case
 * per await that is followed by a write, a clear or a retry: the rotated pair's write, the
 * clear that ends a refused session, the read before a retry, and the logout's clear.
 */

import type { BearerAuthResult } from '@bymax-one/nest-auth/shared'

import {
  type AuthTokens,
  type AuthTokenStore,
  createBearerAuthClient,
  createBearerAuthFetch,
  createMemoryTokenStore,
  persistAuthResult
} from '../index'
import { clearTokens } from '../tokenStore'

type FetchSpy = jest.Mock<Promise<Response>, [RequestInfo | URL, RequestInit?]>

const BASE = 'https://api.example.com'
const PAIR_A: AuthTokens = { accessToken: 'access-a', refreshToken: 'refresh-a' }
const USER = { id: 'u1', email: 'a@example.com' } as BearerAuthResult['user']
const PAIR_B: BearerAuthResult = { user: USER, accessToken: 'access-b', refreshToken: 'refresh-b' }
const ROTATED: BearerAuthResult = {
  user: USER,
  accessToken: 'access-a2',
  refreshToken: 'refresh-a2'
}

let fetchSpy: FetchSpy

beforeEach(() => {
  fetchSpy = jest.fn()
  globalThis.fetch = fetchSpy
})

afterEach(() => {
  jest.restoreAllMocks()
})

/** A JSON response; `undefined` sends no body. */
function json(status: number, body?: unknown): Response {
  return new Response(body === undefined ? null : JSON.stringify(body), { status })
}

/** The 401 the server answers for an expired access token. */
function expired(): Response {
  return json(401, { error: { code: 'auth.token_invalid' } })
}

/** Lets every promise that can settle without outside help do so. */
function settled(): Promise<void> {
  return new Promise((resolve) => setImmediate(resolve))
}

/** A promise settled by hand. */
function deferred<T = void>(): { promise: Promise<T>; resolve: (value: T) => void } {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((done) => {
    resolve = done
  })
  return { promise, resolve }
}

/** The calls to a URL suffix. */
function callsTo(suffix: string): number {
  return fetchSpy.mock.calls.filter(([input]) => String(input).endsWith(suffix)).length
}

/** A memory store whose reads, writes or clears can be held until the test releases them. */
function heldStore(): {
  store: AuthTokenStore
  hold: (operation: 'get' | 'set' | 'clear') => () => void
} {
  const inner = createMemoryTokenStore(PAIR_A)
  const holds: Partial<Record<'get' | 'set' | 'clear', Promise<void>>> = {}
  const store: AuthTokenStore = {
    get: async () => {
      const value = inner.get()
      await holds.get
      return value
    },
    set: async (tokens) => {
      await holds.set
      await inner.set(tokens)
    },
    clear: async () => {
      await holds.clear
      await inner.clear()
    }
  }
  return {
    store,
    hold: (operation) => {
      const gate = deferred()
      holds[operation] = gate.promise
      return () => {
        delete holds[operation]
        gate.resolve()
      }
    }
  }
}

/** A memory store whose reads answer from the store as it is when the test releases them. */
function lateReadStore(): { store: AuthTokenStore; release: () => void } {
  const inner = createMemoryTokenStore(PAIR_A)
  const gate = deferred()
  const store: AuthTokenStore = {
    get: async () => {
      await gate.promise
      return inner.get()
    },
    set: (tokens) => inner.set(tokens),
    clear: () => inner.clear()
  }
  return { store, release: gate.resolve }
}

/** A memory store whose first write is held until the test releases it; later writes land at once. */
function firstWriteHeldStore(): { store: AuthTokenStore; release: () => void } {
  const inner = createMemoryTokenStore(PAIR_A)
  const gate = deferred()
  let writes = 0
  const store: AuthTokenStore = {
    get: () => inner.get(),
    set: async (tokens) => {
      writes += 1
      if (writes === 1) await gate.promise
      await inner.set(tokens)
    },
    clear: () => inner.clear()
  }
  return { store, release: gate.resolve }
}

/** The refresh tokens the calls to a URL suffix carried in their bodies. */
function refreshTokensSentTo(suffix: string): unknown[] {
  return fetchSpy.mock.calls
    .filter(([input]) => String(input).endsWith(suffix))
    .map(([, init]) => (JSON.parse(String(init?.body)) as { refreshToken?: unknown }).refreshToken)
}

/** The Authorization header each call to a URL suffix carried (null when it carried none). */
function bearerSentTo(suffix: string): Array<string | null> {
  return fetchSpy.mock.calls
    .filter(([input]) => String(input).endsWith(suffix))
    .map(([, init]) => new Headers(init?.headers).get('authorization'))
}

describe('bearer mode — an await that resumes after the session was replaced', () => {
  it('does not retry a request with the pair whose write a sign-in overtook', async () => {
    /* The rotated pair is being written when another account signs in: the stale request is not retried. */
    // Arrange
    const { store, hold } = heldStore()
    const authFetch = createBearerAuthFetch({ baseUrl: BASE, tokenStore: store })
    fetchSpy.mockImplementation(async (input) =>
      String(input).endsWith('/auth/refresh') ? json(200, ROTATED) : expired()
    )
    const release = hold('set')

    // Act
    const request = authFetch(`${BASE}/api/projects`, { method: 'POST', body: '{}' })
    await settled()
    const signIn = persistAuthResult(store, PAIR_B)
    release()
    const response = await request
    await signIn

    // Assert
    expect(response.status).toBe(401)
    expect(callsTo('/api/projects')).toBe(1)
    expect(await store.get()).toEqual({
      accessToken: PAIR_B.accessToken,
      refreshToken: PAIR_B.refreshToken
    })
  })

  it('does not tell the host the session expired when a sign-in began during the clear', async () => {
    /* The refused session is being cleared when another account signs in: nobody is told it ended. */
    // Arrange
    const { store, hold } = heldStore()
    const onSessionExpired = jest.fn()
    const authFetch = createBearerAuthFetch({ baseUrl: BASE, tokenStore: store, onSessionExpired })
    fetchSpy.mockImplementation(async (input) =>
      String(input).endsWith('/auth/refresh') ? json(401) : expired()
    )
    const release = hold('clear')

    // Act
    const request = authFetch(`${BASE}/api/projects`)
    await settled()
    const signIn = persistAuthResult(store, PAIR_B)
    release()
    await request
    await signIn

    // Assert
    expect(onSessionExpired).not.toHaveBeenCalled()
    expect(await store.get()).toEqual({
      accessToken: PAIR_B.accessToken,
      refreshToken: PAIR_B.refreshToken
    })
  })

  it('does not retry with a token read after a sign-in replaced the session', async () => {
    /* A request that finds another request already rotated reads the store; a sign-in during that read ends its retry. */
    // Arrange
    const { store, hold } = heldStore()
    const client = createBearerAuthClient({ baseUrl: BASE, tokenStore: store })
    const answer = deferred<Response>()
    fetchSpy.mockImplementation(async (input) => {
      const url = String(input)
      if (url.endsWith('/auth/refresh')) return json(200, ROTATED)
      return url.endsWith('/api/slow') ? answer.promise : json(200, {})
    })
    const slow = client.authFetch(`${BASE}/api/slow`)
    await settled()
    await client.refresh()

    // Act
    const release = hold('get')
    answer.resolve(expired())
    await settled()
    const signIn = persistAuthResult(store, PAIR_B)
    release()
    const response = await slow
    await signIn

    // Assert
    expect(response.status).toBe(401)
    expect(callsTo('/api/slow')).toBe(1)
  })

  it('does not clear a session that signed in while the logout was in flight', async () => {
    /* The logout's answer arrives after another account signed in: that account keeps its pair. */
    // Arrange
    const store = createMemoryTokenStore(PAIR_A)
    const client = createBearerAuthClient({ baseUrl: BASE, tokenStore: store })
    const answer = deferred<Response>()
    fetchSpy.mockImplementation(async () => answer.promise)

    // Act
    const logout = client.logout()
    await settled()
    await persistAuthResult(store, PAIR_B)
    answer.resolve(json(204))
    await logout

    // Assert
    expect(await store.get()).toEqual({
      accessToken: PAIR_B.accessToken,
      refreshToken: PAIR_B.refreshToken
    })
  })

  it('reports a refresh as ended, not as done, when a sign-in overtook the write of its pair', async () => {
    /* The rotated pair is written when another account signs in: the caller of refresh() is not told it succeeded. */
    // Arrange
    const { store, hold } = heldStore()
    const client = createBearerAuthClient({ baseUrl: BASE, tokenStore: store })
    fetchSpy.mockImplementation(async () => json(200, ROTATED))
    const release = hold('set')

    // Act
    const refreshing = client.refresh().then(
      () => 'resolved',
      () => 'rejected'
    )
    await settled()
    const signIn = persistAuthResult(store, PAIR_B)
    release()
    const outcome = await refreshing
    await signIn

    // Assert
    expect(outcome).toBe('rejected')
    expect(await store.get()).toEqual({
      accessToken: PAIR_B.accessToken,
      refreshToken: PAIR_B.refreshToken
    })
  })

  it('reads the store no more once a logout ended the session a request was sent under', async () => {
    /* The request's 401 arrives after the logout: the retry is not attempted, so nothing is read or sent. */
    // Arrange
    const inner = createMemoryTokenStore(PAIR_A)
    const get = jest.fn(() => inner.get())
    const store: AuthTokenStore = { get, set: (t) => inner.set(t), clear: () => inner.clear() }
    const authFetch = createBearerAuthFetch({ baseUrl: BASE, tokenStore: store })
    const answer = deferred<Response>()
    fetchSpy.mockImplementation(async () => answer.promise)

    // Act
    const request = authFetch(`${BASE}/api/projects`)
    await settled()
    await clearTokens(store)
    answer.resolve(expired())
    const response = await request

    // Assert
    expect(response.status).toBe(401)
    expect(get).toHaveBeenCalledTimes(1)
    expect(callsTo('/auth/refresh')).toBe(0)
  })

  it('still writes the new pair when the clear it waited for rejects, and reports that to the clear', async () => {
    /* A refused clear is its own caller's error; the sign-in that waited for it must neither fail nor skip its write. */
    // Arrange
    const inner = createMemoryTokenStore(PAIR_A)
    const refusal = new Error('keychain locked')
    const clearing = deferred()
    const store: AuthTokenStore = {
      get: () => inner.get(),
      set: (tokens) => inner.set(tokens),
      clear: async () => {
        await clearing.promise
        throw refusal
      }
    }

    // Act
    const cleared = clearTokens(store)
    const signIn = persistAuthResult(store, PAIR_B)
    await settled()
    clearing.resolve()

    // Assert
    await expect(cleared).rejects.toBe(refusal)
    await expect(signIn).resolves.toBeUndefined()
    expect(await store.get()).toEqual({
      accessToken: PAIR_B.accessToken,
      refreshToken: PAIR_B.refreshToken
    })
  })
})

describe('bearer mode — a read that resumes after the session was replaced', () => {
  const SIGNED_IN = { accessToken: PAIR_B.accessToken, refreshToken: PAIR_B.refreshToken }

  it('sends no refresh token read after a sign-in replaced the session', async () => {
    /* The refresh reads the store; another account signs in before that read answers. */
    // Arrange
    const { store, release } = lateReadStore()
    const client = createBearerAuthClient({ baseUrl: BASE, tokenStore: store })
    fetchSpy.mockImplementation(async () => json(200, ROTATED))

    // Act
    const refreshing = client.refresh().catch((err: unknown) => err)
    await settled()
    await persistAuthResult(store, PAIR_B)
    release()
    await refreshing

    // Assert
    expect(callsTo('/auth/refresh')).toBe(0)
    expect(await store.get()).toEqual(SIGNED_IN)
  })

  it('sends no logout request with a pair read after a sign-in replaced the session', async () => {
    /* The logout reads the store; another account signs in before that read answers. */
    // Arrange
    const { store, release } = lateReadStore()
    const client = createBearerAuthClient({ baseUrl: BASE, tokenStore: store })
    fetchSpy.mockImplementation(async () => json(204))

    // Act
    const loggingOut = client.logout()
    await settled()
    await persistAuthResult(store, PAIR_B)
    release()
    await loggingOut

    // Assert
    expect(callsTo('/auth/logout')).toBe(0)
    expect(await store.get()).toEqual(SIGNED_IN)
  })

  it('sends the pair its read returned, and rotates nothing, when a sign-in came first', async () => {
    /* An access token is not spent by use: the request carries the signed-in pair and no refresh runs. */
    // Arrange
    const { store, release } = lateReadStore()
    const authFetch = createBearerAuthFetch({ baseUrl: BASE, tokenStore: store })
    fetchSpy.mockImplementation(async () => expired())

    // Act
    const request = authFetch(`${BASE}/api/projects`)
    await settled()
    await persistAuthResult(store, PAIR_B)
    release()
    const response = await request

    // Assert
    expect(response.status).toBe(401)
    expect(callsTo('/auth/refresh')).toBe(0)
    expect(callsTo('/api/projects')).toBe(1)
    expect(refreshTokensSentTo('/auth/refresh')).toEqual([])
    expect(bearerSentTo('/api/projects')).toEqual([`Bearer ${PAIR_B.accessToken}`])
    expect(await store.get()).toEqual(SIGNED_IN)
  })
})

describe('bearer mode — a read that begins while the store is changing', () => {
  it('reads the pair a sign-in is writing, not the one it replaces, and rotates nothing', async () => {
    /* The store still holds A while B is being written: the request waits for the write and sends B. */
    // Arrange
    const { store, hold } = heldStore()
    const authFetch = createBearerAuthFetch({ baseUrl: BASE, tokenStore: store })
    fetchSpy.mockImplementation(async (input) =>
      String(input).endsWith('/auth/refresh') ? json(200, ROTATED) : expired()
    )
    const release = hold('set')

    // Act
    const signIn = persistAuthResult(store, PAIR_B)
    const request = authFetch(`${BASE}/api/projects`)
    await settled()
    release()
    await signIn
    await request

    // Assert
    expect([...new Set(bearerSentTo('/api/projects'))]).toEqual([`Bearer ${PAIR_B.accessToken}`])
    expect(refreshTokensSentTo('/auth/refresh')).toEqual([])
    expect(await store.get()).toEqual({
      accessToken: PAIR_B.accessToken,
      refreshToken: PAIR_B.refreshToken
    })
  })

  it('sends no credential for a session whose clear is still under way', async () => {
    /* The store still holds A while it clears: the request waits for the clear and goes out unauthenticated. */
    // Arrange
    const { store, hold } = heldStore()
    const authFetch = createBearerAuthFetch({ baseUrl: BASE, tokenStore: store })
    fetchSpy.mockImplementation(async (input) =>
      String(input).endsWith('/auth/refresh') ? json(200, ROTATED) : expired()
    )
    const release = hold('clear')

    // Act
    const clearing = clearTokens(store)
    const request = authFetch(`${BASE}/api/projects`)
    await settled()
    release()
    await clearing
    const response = await request

    // Assert
    expect(response.status).toBe(401)
    expect(bearerSentTo('/api/projects')).toEqual([null])
    expect(callsTo('/auth/refresh')).toBe(0)
    expect(await store.get()).toBeNull()
  })

  it('sends the refresh token a sign-in is writing, not the one it replaces', async () => {
    /* A refresh that begins while B is being written waits for the write and presents B's token. */
    // Arrange
    const { store, hold } = heldStore()
    const client = createBearerAuthClient({ baseUrl: BASE, tokenStore: store })
    fetchSpy.mockImplementation(async () => json(200, ROTATED))
    const release = hold('set')

    // Act
    const signIn = persistAuthResult(store, PAIR_B)
    const refreshing = client.refresh()
    await settled()
    release()
    await signIn
    await refreshing

    // Assert
    expect(refreshTokensSentTo('/auth/refresh')).toEqual([PAIR_B.refreshToken])
    expect(bearerSentTo('/auth/refresh')).toEqual([null])
  })

  it('sends the pair a sign-in is writing to the logout, not the one it replaces', async () => {
    /* A logout that begins while B is being written waits for the write and ends B's session. */
    // Arrange
    const { store, hold } = heldStore()
    const client = createBearerAuthClient({ baseUrl: BASE, tokenStore: store })
    fetchSpy.mockImplementation(async () => new Response(null, { status: 204 }))
    const release = hold('set')

    // Act
    const signIn = persistAuthResult(store, PAIR_B)
    const loggingOut = client.logout()
    await settled()
    release()
    await signIn
    await loggingOut

    // Assert
    expect(refreshTokensSentTo('/auth/logout')).toEqual([PAIR_B.refreshToken])
  })

  it('writes a sign-in only after the clear under way has landed', async () => {
    /* A clear that landed after the write would take the new pair with it. */
    // Arrange
    const { store, hold } = heldStore()
    const release = hold('clear')

    // Act
    const clearing = clearTokens(store)
    const signIn = persistAuthResult(store, PAIR_B)
    await settled()
    release()
    await clearing
    await signIn

    // Assert
    expect(await store.get()).toEqual({
      accessToken: PAIR_B.accessToken,
      refreshToken: PAIR_B.refreshToken
    })
  })

  it('reads the store anyway when the change it waited for failed', async () => {
    /* The clear rejects: its caller is told, and a request that waited for it is not failed with it. */
    // Arrange
    const inner = createMemoryTokenStore(PAIR_A)
    const store: AuthTokenStore = {
      get: () => inner.get(),
      set: (tokens) => inner.set(tokens),
      clear: async () => {
        throw new Error('keychain locked')
      }
    }
    const authFetch = createBearerAuthFetch({ baseUrl: BASE, tokenStore: store })
    fetchSpy.mockImplementation(async () => json(200, {}))

    // Act
    const clearing = clearTokens(store).then(
      () => 'cleared',
      () => 'failed'
    )
    const response = await authFetch(`${BASE}/api/projects`)

    // Assert
    expect(await clearing).toBe('failed')
    expect(response.status).toBe(200)
    expect(new Headers(fetchSpy.mock.calls[0]?.[1]?.headers).get('authorization')).toBe(
      'Bearer access-a'
    )
  })
})

describe('bearer mode — store changes land in the order they began', () => {
  it('leaves the store empty when a clear began after a sign-in whose write is still pending', async () => {
    /* The sign-in write lands last if the clear does not wait for it, and the logout would not log out. */
    // Arrange
    const { store, release } = firstWriteHeldStore()

    // Act
    const signIn = persistAuthResult(store, PAIR_B)
    await settled()
    const clearing = clearTokens(store)
    await settled()
    release()
    await signIn
    await clearing

    // Assert
    expect(await store.get()).toBeNull()
  })

  it('leaves the new pair when a sign-in began after a rotation whose write is still pending', async () => {
    /* The rotated pair of the old session lands last if the sign-in does not wait for it. */
    // Arrange
    const { store, release } = firstWriteHeldStore()
    const client = createBearerAuthClient({ baseUrl: BASE, tokenStore: store })
    fetchSpy.mockImplementation(async () => json(200, ROTATED))

    // Act
    const refreshing = client.refresh().catch(() => undefined)
    await settled()
    const signIn = persistAuthResult(store, PAIR_B)
    await settled()
    release()
    await refreshing
    await signIn

    // Assert
    expect(await store.get()).toEqual({
      accessToken: PAIR_B.accessToken,
      refreshToken: PAIR_B.refreshToken
    })
  })

  it('leaves the store empty when a clear began after a rotation whose write is still pending', async () => {
    /* The rotated pair lands after the clear if the clear does not wait for it. */
    // Arrange
    const { store, release } = firstWriteHeldStore()
    const client = createBearerAuthClient({ baseUrl: BASE, tokenStore: store })
    fetchSpy.mockImplementation(async () => json(200, ROTATED))

    // Act
    const refreshing = client.refresh().catch(() => undefined)
    await settled()
    const clearing = clearTokens(store)
    await settled()
    release()
    await refreshing
    await clearing

    // Assert
    expect(await store.get()).toBeNull()
  })
})

describe('bearer mode — a clear that follows an await leaves a session that signed in meanwhile', () => {
  const SIGNED_IN_B = { accessToken: PAIR_B.accessToken, refreshToken: PAIR_B.refreshToken }

  it('keeps the new session when the logout read fails after another account signed in', async () => {
    /* The logout read is pending when B signs in; the read then fails: the clear it queues spares B. */
    // Arrange
    const inner = createMemoryTokenStore(PAIR_A)
    const gate = deferred()
    const store: AuthTokenStore = {
      get: async () => {
        await gate.promise
        throw new Error('read failed')
      },
      set: (tokens) => inner.set(tokens),
      clear: () => inner.clear()
    }
    const client = createBearerAuthClient({ baseUrl: BASE, tokenStore: store })

    // Act
    const loggingOut = client.logout().catch((err: unknown) => err)
    await settled()
    await persistAuthResult(store, PAIR_B)
    gate.resolve()
    const failure = await loggingOut

    // Assert
    expect(failure).toEqual(new Error('read failed'))
    expect(await inner.get()).toEqual(SIGNED_IN_B)
  })

  it('keeps the new session when the write of a rotated pair fails after another account signed in', async () => {
    /* The rotated pair is refused by the store after B signed in: the clear that answers it spares B. */
    // Arrange
    const inner = createMemoryTokenStore(PAIR_A)
    const gate = deferred()
    let writes = 0
    const store: AuthTokenStore = {
      get: () => inner.get(),
      set: async (tokens) => {
        writes += 1
        if (writes === 1) {
          await gate.promise
          throw new Error('write refused')
        }
        await inner.set(tokens)
      },
      clear: () => inner.clear()
    }
    const authFetch = createBearerAuthFetch({ baseUrl: BASE, tokenStore: store })
    fetchSpy.mockImplementation(async (input) =>
      String(input).endsWith('/auth/refresh') ? json(200, ROTATED) : expired()
    )

    // Act
    const request = authFetch(`${BASE}/api/projects`).catch((err: unknown) => err)
    await settled()
    const signIn = persistAuthResult(store, PAIR_B)
    gate.resolve()
    await request
    await signIn

    // Assert
    expect(await inner.get()).toEqual(SIGNED_IN_B)
  })

  it('keeps the new session when a refusal of the refresh arrives after another account signed in', async () => {
    /* The server refuses the old session after B signed in: B is neither cleared nor reported as ended. */
    // Arrange
    const store = createMemoryTokenStore(PAIR_A)
    const onSessionExpired = jest.fn()
    const authFetch = createBearerAuthFetch({ baseUrl: BASE, tokenStore: store, onSessionExpired })
    const refusal = deferred<Response>()
    fetchSpy.mockImplementation(async (input) =>
      String(input).endsWith('/auth/refresh') ? refusal.promise : expired()
    )

    // Act
    const request = authFetch(`${BASE}/api/projects`)
    await settled()
    await persistAuthResult(store, PAIR_B)
    refusal.resolve(json(401))
    await request

    // Assert
    expect(onSessionExpired).not.toHaveBeenCalled()
    expect(await store.get()).toEqual(SIGNED_IN_B)
  })
})
