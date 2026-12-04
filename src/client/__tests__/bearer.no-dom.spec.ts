/**
 * The bearer client in a runtime with no DOM, as on React Native: the whole flow runs with
 * `window`, `document` and `localStorage` absent, which a reference to any of them would turn into
 * a `ReferenceError`.
 */

import { createBearerAuthClient, createMemoryTokenStore } from '../index'

type FetchSpy = jest.Mock<Promise<Response>, [RequestInfo | URL, RequestInit?]>

/** A JSON response. */
function json(status: number, body?: unknown): Response {
  return new Response(body === undefined ? null : JSON.stringify(body), { status })
}

/** The globals a browser provides, which a native runtime does not. */
const DOM_GLOBALS = ['window', 'document', 'localStorage', 'sessionStorage'] as const

describe('bearer mode without a DOM', () => {
  // Node 25 and later define `localStorage` and `sessionStorage` on `globalThis` themselves, so the
  // runtime this spec describes has to be built here rather than assumed. Each global is removed
  // before the tests and put back, descriptor and all, afterwards.
  const removed = new Map<string, PropertyDescriptor>()

  beforeAll(() => {
    for (const name of DOM_GLOBALS) {
      const descriptor = Object.getOwnPropertyDescriptor(globalThis, name)
      if (descriptor === undefined) continue
      removed.set(name, descriptor)
      Reflect.deleteProperty(globalThis, name)
    }
  })

  afterAll(() => {
    for (const [name, descriptor] of removed) Object.defineProperty(globalThis, name, descriptor)
    removed.clear()
  })

  it('runs in an environment where window, document and localStorage do not exist', () => {
    /* Pins the environment itself, so the next test proves something. */
    // Arrange
    const scope = globalThis as Record<string, unknown>

    // Act
    const present = DOM_GLOBALS.filter((name) => typeof scope[name] !== 'undefined')

    // Assert
    expect(present).toEqual([])
  })

  it('signs in, calls the API, rotates the pair and signs out', async () => {
    /* Every bearer code path a native app hits, end to end, with no browser global to lean on. */
    // Arrange
    const fetchSpy: FetchSpy = jest.fn()
    globalThis.fetch = fetchSpy
    const store = createMemoryTokenStore()
    const auth = createBearerAuthClient({ baseUrl: 'https://api.example.com', tokenStore: store })
    const user = { id: 'u1' }
    fetchSpy
      .mockResolvedValueOnce(json(200, { user, accessToken: 'a1', refreshToken: 'r1' }))
      .mockResolvedValueOnce(json(401, { error: { code: 'auth.token_invalid' } }))
      .mockResolvedValueOnce(json(200, { user, accessToken: 'a2', refreshToken: 'r2' }))
      .mockResolvedValueOnce(json(200, { items: [] }))
      .mockResolvedValueOnce(json(204))

    // Act
    await auth.login({ email: 'a@example.com', password: 'pw', tenantId: 't' })
    const response = await auth.authFetch('/api/items')
    const rotated = store.get()
    await auth.logout()

    // Assert
    expect(response.status).toBe(200)
    expect(rotated).toEqual({ accessToken: 'a2', refreshToken: 'r2' })
    expect(store.get()).toBeNull()
  })
})
