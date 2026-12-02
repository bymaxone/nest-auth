/**
 * The bearer client against the real server: register, an authenticated call, an automatic
 * rotation on an expired access token, an explicit refresh, and logout, over HTTP on loopback
 * with the runtime's own `fetch`.
 *
 * The unit specs pin what the client sends; this one proves the server accepts it: the refresh
 * token in the body of `/refresh` and `/logout`, the access token in the header, and the pair the
 * server answers with being the one the client stores.
 */

import type { INestApplication } from '@nestjs/common'
import type { AddressInfo } from 'node:net'

import {
  type AuthTokens,
  createBearerAuthClient,
  createMemoryTokenStore
} from '../../src/client/index'

import { bootstrapTestApp } from './setup'

describe('bearer client round-trip (E2E)', () => {
  let app: INestApplication
  let baseUrl: string

  beforeAll(async () => {
    const boot = await bootstrapTestApp({ tokenDelivery: 'bearer' })
    app = boot.app
    const { port } = (app.getHttpServer() as { address(): AddressInfo }).address()
    baseUrl = `http://127.0.0.1:${port}`
  })

  afterAll(async () => {
    await app.close()
  })

  it('registers, calls, rotates, refreshes and logs out, ending with a refused refresh token', async () => {
    /* Every step a native app takes, against the routes that serve it. */
    // Arrange
    const store = createMemoryTokenStore()
    const onSessionExpired = jest.fn()
    const auth = createBearerAuthClient({
      baseUrl,
      tokenStore: store,
      routePrefix: '',
      onSessionExpired
    })

    // Act
    const registered = await auth.register({
      email: 'native@example.com',
      password: 'NativeSecret123!',
      name: 'Native',
      tenantId: 'tenant-1'
    })
    const me = await auth.getMe()
    const signedIn = store.get() as AuthTokens | null
    // An access token the server no longer accepts, as after its expiry.
    await store.set({ accessToken: 'expired.access.token', refreshToken: registered.refreshToken })
    const rotatedMe = await auth.getMe()
    const rotated = store.get() as AuthTokens | null
    const refreshed = await auth.refresh()
    const lastRefreshToken = refreshed.refreshToken
    await auth.logout()
    const afterLogout = store.get()
    const replay = await fetch(`${baseUrl}/refresh`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ refreshToken: lastRefreshToken })
    })

    // Assert
    expect(me.email).toBe('native@example.com')
    expect(signedIn?.refreshToken).toBe(registered.refreshToken)
    expect(rotatedMe.email).toBe('native@example.com')
    expect(rotated?.refreshToken).not.toBe(registered.refreshToken)
    expect(refreshed.refreshToken).not.toBe(rotated?.refreshToken)
    expect(afterLogout).toBeNull()
    expect(replay.status).toBe(401)
    expect(onSessionExpired).not.toHaveBeenCalled()
  })
})
