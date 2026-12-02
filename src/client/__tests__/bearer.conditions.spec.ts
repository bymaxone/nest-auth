/**
 * The three conditions the bearer client ships under, each pinned on its own: no token reaches a
 * log line or an error message, the memory store is the only store the library ships and no
 * storage API is touched, and a refresh is single-flight however it is started.
 */

import type { BearerAuthResult } from '@bymax-one/nest-auth/shared'

import * as client from '../index'
import { createBearerAuthClient, createMemoryTokenStore, persistAuthResult } from '../index'

type FetchSpy = jest.Mock<Promise<Response>, [RequestInfo | URL, RequestInit?]>

const BASE = 'https://api.example.com'
const ACCESS = 'access-SECRET-a1'
const REFRESH = 'refresh-SECRET-r1'
const NEXT = {
  user: { id: 'u1' },
  accessToken: 'access-SECRET-a2',
  refreshToken: 'refresh-SECRET-r2'
}
const TOKENS = [ACCESS, REFRESH, NEXT.accessToken, NEXT.refreshToken]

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

/** Everything a caught value could print: its string, its stack and its JSON form. */
function textOf(value: unknown): string {
  if (value instanceof Error)
    return `${String(value)} ${value.stack ?? ''} ${JSON.stringify(value)}`
  return typeof value === 'string' ? value : JSON.stringify(value)
}

/** The rejection of `run`, as text; an empty string when it resolves. */
async function failureOf(run: () => Promise<unknown>): Promise<string> {
  try {
    await run()
    return ''
  } catch (err: unknown) {
    return textOf(err)
  }
}

/** A client over a store holding the first pair, with callbacks that throw. */
function setup(): ReturnType<typeof createBearerAuthClient> {
  const boom = (): never => {
    throw new Error('callback failed')
  }
  return createBearerAuthClient({
    baseUrl: BASE,
    tokenStore: createMemoryTokenStore({ accessToken: ACCESS, refreshToken: REFRESH }),
    onRefreshFailed: boom,
    onSessionExpired: boom
  })
}

describe('bearer mode — no token in a log line or an error', () => {
  it('prints no token on any failing flow', async () => {
    /* Every console method and every error message the failing flows produce is searched. */
    // Arrange
    const printed: unknown[] = []
    for (const method of ['log', 'info', 'warn', 'error', 'debug'] as const) {
      jest.spyOn(console, method).mockImplementation((...args: unknown[]) => {
        printed.push(...args)
      })
    }
    const messages: string[] = []

    // Act
    fetchSpy.mockResolvedValueOnce(json(503))
    messages.push(await failureOf(() => setup().refresh()))
    fetchSpy.mockRejectedValueOnce(new TypeError('Network request failed'))
    messages.push(await failureOf(() => setup().refresh()))
    fetchSpy.mockResolvedValueOnce(expired()).mockResolvedValueOnce(json(401))
    const rejected = await setup().authFetch('/api/me')
    fetchSpy.mockResolvedValueOnce(json(503, { message: 'down' }))
    messages.push(await failureOf(() => setup().logout()))
    fetchSpy.mockRejectedValueOnce(new TypeError('Network request failed'))
    messages.push(await failureOf(() => setup().logout()))
    messages.push(
      await failureOf(() =>
        persistAuthResult(createMemoryTokenStore(), {
          ...NEXT,
          refreshToken: ''
        } as BearerAuthResult)
      )
    )
    await new Promise((resolve) => setImmediate(resolve))

    // Assert
    const everything = [...messages, ...printed.map(textOf)].join('\n')
    expect(messages.filter((message) => message.length > 0)).toHaveLength(5)
    expect(rejected.status).toBe(401)
    expect(printed.length).toBeGreaterThan(0)
    for (const token of TOKENS) expect(everything).not.toContain(token)
  })
})

describe('bearer mode — the memory store is the only store', () => {
  it('ships no store but the memory store', () => {
    /* A persistent store is the host's choice; the library offers none. */
    // Arrange
    const names = Object.keys(client)

    // Act
    // The timeout error of a store call is named after the store but is not one.
    const stores = names.filter((name) => /store/i.test(name) && !name.endsWith('Error'))

    // Assert
    expect(stores).toEqual(['createMemoryTokenStore'])
  })

  it('touches no storage API through a whole session', async () => {
    /* Each storage global is trapped, so a read of any of them is recorded. */
    // Arrange
    const scope = globalThis as Record<string, unknown>
    const touched: string[] = []
    const names = ['localStorage', 'sessionStorage', 'indexedDB', 'document', 'caches']
    for (const name of names) {
      Object.defineProperty(scope, name, {
        configurable: true,
        get: () => {
          touched.push(name)
          return undefined
        }
      })
    }
    const auth = createBearerAuthClient({ baseUrl: BASE, tokenStore: createMemoryTokenStore() })
    fetchSpy
      .mockResolvedValueOnce(json(201, NEXT))
      .mockResolvedValueOnce(expired())
      .mockResolvedValueOnce(
        json(200, { ...NEXT, accessToken: 'access-3', refreshToken: 'refresh-3' })
      )
      .mockResolvedValueOnce(json(200, { id: 'u1' }))
      .mockResolvedValueOnce(new Response(null, { status: 204 }))

    // Act
    try {
      await auth.register({ email: 'a@example.com', password: 'pw', name: 'A', tenantId: 't' })
      await auth.getMe()
      await auth.logout()
    } finally {
      for (const name of names) Reflect.deleteProperty(scope, name)
    }

    // Assert
    // Five sends: register, the expired getMe, the refresh, the retried getMe and logout.
    expect(fetchSpy).toHaveBeenCalledTimes(5)
    expect(touched).toEqual([])
  })
})

describe('bearer mode — a single-flight refresh', () => {
  it('sends one refresh for an explicit refresh and a concurrent expired request', async () => {
    /* `refresh()` starts the rotation; the 401 retry joins it instead of starting another. */
    // Arrange
    const auth = setup()
    let answer: (response: Response) => void = () => undefined
    let refreshes = 0
    let me = 0
    fetchSpy.mockImplementation((input) => {
      if (String(input).endsWith('/auth/refresh')) {
        refreshes += 1
        return new Promise<Response>((resolve) => {
          answer = resolve
        })
      }
      me += 1
      return Promise.resolve(me === 1 ? expired() : json(200, { id: 'u1' }))
    })

    // Act
    const refreshed = auth.refresh()
    const request = auth.authFetch(`${BASE}/api/me`)
    await new Promise((resolve) => setImmediate(resolve))
    answer(json(200, NEXT))
    const [session, response] = await Promise.all([refreshed, request])

    // Assert
    expect(refreshes).toBe(1)
    expect(session).toEqual(NEXT)
    expect(response.status).toBe(200)
    const retry = fetchSpy.mock.calls.at(-1)?.[1]
    expect(new Headers(retry?.headers).get('authorization')).toBe(`Bearer ${NEXT.accessToken}`)
  })
})
