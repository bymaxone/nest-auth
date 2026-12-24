/**
 * End-to-end check of the platform refresh cookie's lifetime with the absolute session cap off.
 *
 * `jwt.absoluteSessionLifetimeDays: 0` switches the cap off, so the refresh cookie must live the
 * refresh lifetime. The cookie jar here drops a cookie whose `Max-Age` is not positive, as a
 * browser does, because a plain `request(app)` keeps no cookies, so the test carries them itself.
 */

import type { INestApplication } from '@nestjs/common'
import request from 'supertest'

import { PasswordService } from '../../src/server/services/password.service'
import { bootstrapTestApp, freezeClock, JWT_SECRET, restoreClock } from './setup'

const EMAIL = 'admin@platform.test'
const PASSWORD = 'PlatformPass123!'
const ORIGIN = 'https://admin.example.com'
const REFRESH = 'platform_refresh_token'
const REFRESH_DAYS = 7

/** The cookies of a response a browser would keep: a positive `Max-Age` and a non-empty value. */
function keptCookies(res: request.Response): Map<string, { value: string; maxAge: number }> {
  const raw: unknown = res.headers['set-cookie']
  const lines = Array.isArray(raw) ? raw.filter((l): l is string => typeof l === 'string') : []
  const kept = new Map<string, { value: string; maxAge: number }>()
  for (const line of lines) {
    const [pair = '', ...attributes] = line.split(';').map((part) => part.trim())
    const eq = pair.indexOf('=')
    const maxAgePart = attributes.find((part) => part.toLowerCase().startsWith('max-age='))
    const maxAge = Number(maxAgePart?.slice('max-age='.length))
    if (maxAge > 0 && eq > 0) kept.set(pair.slice(0, eq), { value: pair.slice(eq + 1), maxAge })
  }
  return kept
}

describe('platform refresh cookie lifetime with the absolute session cap off (E2E)', () => {
  let app: INestApplication
  let http: ReturnType<INestApplication['getHttpServer']>

  beforeAll(async () => {
    freezeClock()
    const boot = await bootstrapTestApp(
      {
        jwt: {
          secret: JWT_SECRET,
          refreshExpiresInDays: REFRESH_DAYS,
          absoluteSessionLifetimeDays: 0
        },
        platform: {
          enabled: true,
          tokenDelivery: 'cookie',
          trustedOrigins: [ORIGIN],
          cookies: {
            accessCookiePath: '/',
            refreshCookiePath: '/auth/platform',
            mfaTempCookiePath: '/auth/platform/mfa'
          }
        }
      },
      { controllers: { auth: true, platform: true } }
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

  // Scenario: login with the absolute session cap off, then refresh with the cookies a browser kept.
  // Expected: the refresh cookie's Max-Age is the refresh lifetime, so the browser keeps it and
  // the refresh answers 200.
  it('keeps the refresh cookie for the refresh lifetime and refreshes with it', async () => {
    const login = await request(http)
      .post('/platform/login')
      .set('Origin', ORIGIN)
      .send({ email: EMAIL, password: PASSWORD })
      .expect(200)

    const kept = keptCookies(login)
    expect(kept.get(REFRESH)?.maxAge).toBe(REFRESH_DAYS * 86_400)

    const cookie = [...kept].map(([name, { value }]) => `${name}=${value}`).join('; ')
    await request(http)
      .post('/platform/refresh')
      .set('Origin', ORIGIN)
      .set('Cookie', cookie)
      .expect(200)
  })
})
