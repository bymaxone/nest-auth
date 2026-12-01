/**
 * @jest-environment @stryker-mutator/jest-runner/jest-env/jsdom
 */

/**
 * `AuthProvider` over a bearer client — the React stance of native apps.
 *
 * The provider takes any `AuthClient`, and `createBearerAuthClient` returns one, so a React Native
 * tree uses the same provider and hooks. These tests run the real bearer client under the
 * provider, with only `fetch` replaced: the session read carries the stored token, a sign-in
 * through the provider fills the store, and a sign-out empties it.
 */

import { runInThisContext } from 'node:vm'

import { act, renderHook } from '@testing-library/react'
import { useContext, type ReactNode } from 'react'

import { createBearerAuthClient, createMemoryTokenStore } from '../../client'
import { AuthProvider } from '../AuthProvider'
import { AuthContext, type AuthContextValue } from '../context'

import { MOCK_USER } from './_testHelpers'

type FetchSpy = jest.Mock<Promise<Response>, [RequestInfo | URL, RequestInit | undefined]>

const BASE = 'https://api.example.com'

/*
 * The jsdom environment has `Headers` but no `Response`, which React Native and Node both provide.
 * The worker's own Node realm has one, and the client only reads what a `Response` exposes.
 */
const NodeResponse = runInThisContext('Response') as typeof Response

/** A JSON response, `undefined` for no body. */
function json(status: number, body?: unknown): Response {
  return new NodeResponse(body === undefined ? null : JSON.stringify(body), { status })
}

/** Renders the provider over `client` and lets the initial session read settle. */
async function render(
  client: ReturnType<typeof createBearerAuthClient>
): Promise<{ current: AuthContextValue | null }> {
  const rendered = renderHook<AuthContextValue | null, unknown>(() => useContext(AuthContext), {
    wrapper: ({ children }: { children: ReactNode }) => (
      <AuthProvider client={client}>{children}</AuthProvider>
    )
  })
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0))
  })
  return rendered.result
}

describe('AuthProvider with a bearer client', () => {
  let fetchSpy: FetchSpy

  beforeEach(() => {
    fetchSpy = jest.fn()
    globalThis.fetch = fetchSpy as unknown as typeof fetch
  })

  it('reads the session with the stored token and signs out by emptying the store', async () => {
    /* A stored pair is a session on start-up; logout revokes it and leaves nothing behind. */
    // Arrange
    const store = createMemoryTokenStore({ accessToken: 'a1', refreshToken: 'r1' })
    const client = createBearerAuthClient({ baseUrl: BASE, tokenStore: store })
    fetchSpy.mockResolvedValueOnce(json(200, MOCK_USER)).mockResolvedValueOnce(json(204))

    // Act
    const result = await render(client)
    const before = result.current?.status
    await act(async () => {
      await result.current?.logout()
    })

    // Assert
    expect(before).toBe('authenticated')
    expect(new Headers(fetchSpy.mock.calls[0]?.[1]?.headers).get('authorization')).toBe('Bearer a1')
    expect(result.current?.status).toBe('unauthenticated')
    expect(store.get()).toBeNull()
  })

  it('fills the store when the user signs in through the provider', async () => {
    /* The provider's login calls the client's, which writes the pair before resolving. */
    // Arrange
    const store = createMemoryTokenStore()
    const client = createBearerAuthClient({ baseUrl: BASE, tokenStore: store })
    fetchSpy
      .mockResolvedValueOnce(json(401, { error: { code: 'auth.token_invalid' } }))
      .mockResolvedValueOnce(json(200, { user: MOCK_USER, accessToken: 'a1', refreshToken: 'r1' }))

    // Act
    const result = await render(client)
    const before = result.current?.status
    await act(async () => {
      await result.current?.login(MOCK_USER.email, 'pw', { tenantId: 'tenant-1' })
    })

    // Assert
    expect(before).toBe('unauthenticated')
    expect(result.current?.status).toBe('authenticated')
    expect(store.get()).toEqual({ accessToken: 'a1', refreshToken: 'r1' })
  })
})
