/**
 * End-to-end check of the platform plane in cookie delivery under a Nest global prefix.
 *
 * The library cannot see `app.setGlobalPrefix`, so the cookie paths are the host's to write in full.
 * The jar below sends a cookie only to a request path its `Path` attribute covers, as a browser does.
 */

import type { INestApplication } from '@nestjs/common'
import request from 'supertest'

import { PasswordService } from '../../src/server/services/password.service'
import { bootstrapTestApp, freezeClock, restoreClock } from './setup'

const EMAIL = 'admin@platform.test'
const PASSWORD = 'PlatformPass123!'
const ORIGIN = 'https://admin.example.com'
const ACCESS = 'platform_access_token'
const REFRESH = 'platform_refresh_token'

/** One live cookie of a response: its value and the `Path` it was scoped to. */
interface Held {
  readonly value: string
  readonly path: string
}

function hold(res: request.Response, into: Map<string, Held>): void {
  const raw: unknown = res.headers['set-cookie']
  const lines = Array.isArray(raw) ? raw.filter((l): l is string => typeof l === 'string') : []
  for (const line of lines) {
    const [pair = '', ...rest] = line.split(';').map((part) => part.trim())
    const eq = pair.indexOf('=')
    const path = rest.find((part) => part.toLowerCase().startsWith('path='))?.slice(5) ?? '/'
    const [name, value] = [pair.slice(0, eq), pair.slice(eq + 1)]
    if (value === '') into.delete(name)
    else into.set(name, { value, path })
  }
}

/** The `Cookie` header a browser would send to `requestPath`. */
function cookiesFor(held: Map<string, Held>, requestPath: string): string {
  const sent: string[] = []
  for (const [name, { value, path }] of held) {
    const isCovered =
      requestPath === path ||
      (requestPath.startsWith(path) && (path.endsWith('/') || requestPath[path.length] === '/'))
    if (isCovered) sent.push(`${name}=${value}`)
  }
  return sent.join('; ')
}

describe('platform plane, cookie delivery under a global prefix (E2E)', () => {
  let app: INestApplication
  let http: ReturnType<INestApplication['getHttpServer']>

  beforeAll(async () => {
    freezeClock()
    const boot = await bootstrapTestApp(
      {
        platform: {
          enabled: true,
          tokenDelivery: 'cookie',
          trustedOrigins: [ORIGIN],
          cookies: {
            accessCookiePath: '/',
            refreshCookiePath: '/api/auth/platform',
            mfaTempCookiePath: '/api/auth/platform/mfa'
          }
        }
      },
      {
        controllers: { auth: true, mfa: true, passwordReset: true, sessions: true, platform: true },
        beforeInit: (nest) => nest.setGlobalPrefix('api/auth')
      }
    )
    app = boot.app
    http = app.getHttpServer()
    boot.platformRepo.seed({
      id: 'platform-admin-1',
      email: EMAIL,
      name: 'Platform Tester',
      passwordHash: await app.get(PasswordService).hash(PASSWORD),
      role: 'SUPER_ADMIN',
      status: 'active',
      mfaEnabled: false,
      createdAt: new Date('2026-01-01T00:00:00.000Z'),
      updatedAt: new Date('2026-01-01T00:00:00.000Z'),
      lastLoginAt: null
    })
  })

  afterAll(async () => {
    await app?.close()
    restoreClock()
  })

  // Scenario: the paths the host wrote for the prefix. Expected: the app boots, and a jar that
  // honours each Path reaches `me` with the access cookie and `refresh` and `logout` with the
  // refresh cookie, so the whole session works.
  it('runs a full cookie session when each cookie goes only where its Path says', async () => {
    const held = new Map<string, Held>()
    const login = await request(http)
      .post('/api/auth/platform/login')
      .set('Origin', ORIGIN)
      .send({ email: EMAIL, password: PASSWORD })
      .expect(200)
    hold(login, held)
    expect(held.get(REFRESH)?.path).toBe('/api/auth/platform')
    expect(cookiesFor(held, '/api/auth/platform/me')).toContain(`${ACCESS}=`)
    expect(cookiesFor(held, '/api/other')).not.toContain(`${REFRESH}=`)

    await request(http)
      .get('/api/auth/platform/me')
      .set('Cookie', cookiesFor(held, '/api/auth/platform/me'))
      .expect(200)
    const refreshed = await request(http)
      .post('/api/auth/platform/refresh')
      .set('Origin', ORIGIN)
      .set('Cookie', cookiesFor(held, '/api/auth/platform/refresh'))
      .expect(200)
    hold(refreshed, held)
    await request(http)
      .post('/api/auth/platform/logout')
      .set('Origin', ORIGIN)
      .set('Cookie', cookiesFor(held, '/api/auth/platform/logout'))
      .expect(204)
  })
})
