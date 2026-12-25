/**
 * End-to-end checks of the platform plane with `platform.tokenDelivery: 'cookie'`.
 *
 * The request helpers send the cookies by hand (`Cookie` header) so every attribute the server set
 * can be asserted on the `Set-Cookie` line itself, whatever path the cookie was scoped to.
 */

import * as crypto from 'node:crypto'

import type { INestApplication } from '@nestjs/common'
import request from 'supertest'

import { AuthRedisService } from '../../src/server/redis/auth-redis.service'
import { PasswordService } from '../../src/server/services/password.service'
import { bootstrapTestApp, expectAuthError, freezeClock, restoreClock } from './setup'

const EMAIL = 'admin@platform.test'
const PASSWORD = 'PlatformPass123!'
const ORIGIN = 'https://admin.example.com'
const ACCESS = 'platform_access_token'
const REFRESH = 'platform_refresh_token'
const TEMP = 'platform_mfa_temp_token'

type Boot = Awaited<ReturnType<typeof bootstrapTestApp>>

/** One `Set-Cookie` line, parsed into its name, value and attribute set. */
interface Cookie {
  readonly name: string
  readonly value: string
  readonly attributes: Readonly<Record<string, string | true>>
}

function setCookies(res: request.Response): Cookie[] {
  const raw: unknown = res.headers['set-cookie']
  const lines = Array.isArray(raw) ? raw.filter((l): l is string => typeof l === 'string') : []
  return lines.map((line) => {
    const [pair = '', ...rest] = line.split(';').map((part) => part.trim())
    const eq = pair.indexOf('=')
    const attributes: Record<string, string | true> = {}
    for (const part of rest) {
      const at = part.indexOf('=')
      attributes[(at < 0 ? part : part.slice(0, at)).toLowerCase()] =
        at < 0 ? true : part.slice(at + 1)
    }
    return { name: pair.slice(0, eq), value: pair.slice(eq + 1), attributes }
  })
}

function cookieNamed(res: request.Response, name: string): Cookie | undefined {
  return setCookies(res).find((cookie) => cookie.name === name)
}

/** The `Cookie` header that replays the live cookies of a response. */
function jar(...responses: request.Response[]): string {
  const live = new Map<string, string>()
  for (const res of responses) {
    for (const cookie of setCookies(res)) {
      if (cookie.value === '') live.delete(cookie.name)
      else live.set(cookie.name, cookie.value)
    }
  }
  return [...live].map(([name, value]) => `${name}=${value}`).join('; ')
}

describe('platform plane, cookie delivery (E2E)', () => {
  let boot: Boot
  let app: INestApplication
  let http: ReturnType<INestApplication['getHttpServer']>

  beforeAll(async () => {
    freezeClock()
    boot = await bootstrapTestApp(
      {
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
      {
        controllers: {
          auth: true,
          mfa: true,
          passwordReset: true,
          sessions: true,
          platform: true
        }
      }
    )
    app = boot.app
    http = app.getHttpServer()
    const passwordHash = await app.get(PasswordService).hash(PASSWORD)
    boot.platformRepo.seed({
      id: 'platform-admin-1',
      email: EMAIL,
      name: 'Platform Tester',
      passwordHash,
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

  const login = (): request.Test =>
    request(http)
      .post('/platform/login')
      .set('Origin', ORIGIN)
      .send({ email: EMAIL, password: PASSWORD })

  // Scenario: a full cookie session. Expected: login answers the admin and no token, sets both
  // cookies HttpOnly, SameSite=Strict and host-only; the cookie alone authenticates; refresh
  // rotates both; logout answers 204 and clears each cookie with the attributes it was set with.
  // Login, me and refresh answer `Cache-Control: no-store`, since a response that sets or
  // depends on a credential must not be kept by a cache.
  it('runs login, me, refresh and logout on cookies, with no token in a body', async () => {
    const issued = await login().expect(200)

    expect(Object.keys(issued.body as object)).toEqual(['admin', 'mfaEnrollmentRequired'])
    expect(issued.headers['cache-control']).toBe('no-store')
    expect(JSON.stringify(issued.body)).not.toMatch(/token/iu)
    for (const name of [ACCESS, REFRESH]) {
      const cookie = cookieNamed(issued, name)
      expect(cookie?.attributes).toMatchObject({ httponly: true, samesite: 'Strict' })
      expect(cookie?.attributes).not.toHaveProperty('domain')
      expect(cookie?.attributes['max-age']).toEqual(expect.any(String))
    }

    const me = await request(http).get('/platform/me').set('Cookie', jar(issued)).expect(200)
    expect(me.body).toHaveProperty('email', EMAIL)
    expect(me.headers['cache-control']).toBe('no-store')

    const refreshed = await request(http)
      .post('/platform/refresh')
      .set('Origin', ORIGIN)
      .set('Cookie', jar(issued))
      .expect(200)
    expect(Object.keys(refreshed.body as object)).toEqual(['admin', 'mfaEnrollmentRequired'])
    expect(refreshed.headers['cache-control']).toBe('no-store')
    expect(cookieNamed(refreshed, REFRESH)?.value).not.toBe(cookieNamed(issued, REFRESH)?.value)

    const live = jar(issued, refreshed)
    const loggedOut = await request(http)
      .post('/platform/logout')
      .set('Origin', ORIGIN)
      .set('Cookie', live)
      .expect(204)
    for (const name of [ACCESS, REFRESH, TEMP]) {
      const cleared = cookieNamed(loggedOut, name)
      const set = cookieNamed(name === ACCESS ? issued : refreshed, name)
      expect(cleared?.value).toBe('')
      if (set !== undefined) expect(cleared?.attributes['path']).toBe(set.attributes['path'])
    }

    const after = await request(http).get('/platform/me').set('Cookie', live)
    expectAuthError(after, 'auth.token_invalid')
  })

  // Scenario: the credential arrives in a header or a body instead of a cookie. Expected: it is
  // ignored, and the request answers as if it carried none.
  it('ignores an Authorization header and a body refresh token', async () => {
    const issued = await login().expect(200)

    const header = await request(http)
      .get('/platform/me')
      .set('Authorization', `Bearer ${cookieNamed(issued, ACCESS)?.value}`)
    const body = await request(http)
      .post('/platform/refresh')
      .set('Origin', ORIGIN)
      .send({ refreshToken: cookieNamed(issued, REFRESH)?.value })

    expectAuthError(header, 'auth.token_invalid')
    expectAuthError(body, 'auth.refresh_token_invalid')
  })

  // Scenario: the realtime ticket route in cookie delivery. Expected: the access cookie from a listed
  // origin mints a ticket and sets no cookie; a request with no Origin, an unlisted one or a cross-site one
  // is refused with 403 auth.untrusted_origin before the cookie is read; no cookie, or only an
  // Authorization header, is refused as a missing token; no body is required (the route is unchecked).
  it('mints a ticket from the access cookie and refuses what the origin guard refuses', async () => {
    const issued = await login().expect(200)
    const cookie = jar(issued)

    const minted = await request(http)
      .post('/platform/ws-ticket')
      .set('Origin', ORIGIN)
      .set('Cookie', cookie)
      .expect(200)
    expect(Object.keys(minted.body as object).sort()).toEqual(['expiresIn', 'ticket'])
    expect(setCookies(minted)).toEqual([])

    const refuse = (res: request.Response): void => expectAuthError(res, 'auth.untrusted_origin')
    refuse(await request(http).post('/platform/ws-ticket').set('Cookie', cookie))
    refuse(
      await request(http)
        .post('/platform/ws-ticket')
        .set('Cookie', cookie)
        .set('Origin', 'https://evil.example')
    )
    refuse(
      await request(http)
        .post('/platform/ws-ticket')
        .set('Cookie', cookie)
        .set('Origin', ORIGIN)
        .set('Sec-Fetch-Site', 'cross-site')
    )
    expectAuthError(
      await request(http).post('/platform/ws-ticket').set('Origin', ORIGIN),
      'auth.token_invalid'
    )
    expectAuthError(
      await request(http)
        .post('/platform/ws-ticket')
        .set('Origin', ORIGIN)
        .set('Authorization', `Bearer ${cookieNamed(issued, ACCESS)?.value}`),
      'auth.token_invalid'
    )
  })

  // Scenario: a write with no Origin and no Referer, from an unlisted origin, and with each
  // Sec-Fetch-Site value a browser can send. Expected: 403 auth.untrusted_origin whatever the
  // cookies, except same-origin, which is the one a browser sets for the application itself.
  it('refuses a write that is not from a listed origin, cookies or not', async () => {
    const issued = await login().expect(200)
    const cookie = jar(issued)
    const refuse = (res: request.Response): void => expectAuthError(res, 'auth.untrusted_origin')

    refuse(await request(http).post('/platform/refresh').set('Cookie', cookie))
    refuse(
      await request(http)
        .post('/platform/refresh')
        .set('Cookie', cookie)
        .set('Origin', 'https://evil.example')
    )
    refuse(
      await request(http)
        .post('/platform/refresh')
        .set('Cookie', cookie)
        .set('Origin', ORIGIN)
        .set('Sec-Fetch-Site', 'cross-site')
    )
    refuse(await request(http).post('/platform/login').send({ email: EMAIL, password: PASSWORD }))
    await request(http)
      .post('/platform/refresh')
      .set('Cookie', cookie)
      .set('Sec-Fetch-Site', 'same-origin')
      .expect(200)
  })

  // Scenario: a same-site request (a sibling subdomain of the console) whose Origin is listed, and
  // one whose Referer origin is listed with no Origin. Expected: both pass; the list is what
  // lets a same-site caller in. A cross-site request with the same listed Origin stays refused.
  it('accepts a same-site request from a listed origin', async () => {
    const issued = await login().expect(200)

    const byOrigin = await request(http)
      .post('/platform/refresh')
      .set('Cookie', jar(issued))
      .set('Origin', ORIGIN)
      .set('Sec-Fetch-Site', 'same-site')
      .expect(200)
    await request(http)
      .post('/platform/refresh')
      .set('Cookie', jar(issued, byOrigin))
      .set('Referer', `${ORIGIN}/console`)
      .set('Sec-Fetch-Site', 'same-site')
      .expect(200)
    expectAuthError(
      await request(http)
        .post('/platform/refresh')
        .set('Cookie', jar(issued, byOrigin))
        .set('Origin', ORIGIN)
        .set('Sec-Fetch-Site', 'cross-site'),
      'auth.untrusted_origin'
    )
  })

  // Scenario: a cross-site HTML form post, and a same-site sibling subdomain that is not listed.
  // Expected: both are refused, and no session is rotated by either.
  it('refuses a cross-site form post and an unlisted same-site sibling request', async () => {
    const issued = await login().expect(200)
    const cookie = jar(issued)

    const form = await request(http)
      .post('/platform/logout')
      .set('Cookie', cookie)
      .set('Origin', 'https://evil.example')
      .set('Sec-Fetch-Site', 'cross-site')
      .type('form')
      .send({ x: '1' })
    const sibling = await request(http)
      .post('/platform/logout')
      .set('Cookie', cookie)
      .set('Origin', 'https://sibling.example.com')
      .set('Sec-Fetch-Site', 'same-site')
      .send({})

    expectAuthError(form, 'auth.untrusted_origin')
    expectAuthError(sibling, 'auth.untrusted_origin')
    await request(http).get('/platform/me').set('Cookie', cookie).expect(200)
  })

  // Scenario: a listed origin posts a form body. Expected: 415, because a browser sends a form
  // without a preflight.
  it('refuses a body that is not JSON from a listed origin', async () => {
    const res = await request(http)
      .post('/platform/login')
      .set('Origin', ORIGIN)
      .type('form')
      .send({ email: EMAIL, password: PASSWORD })

    expect(res.status).toBe(415)
  })

  // Scenario: the two planes' credentials are swapped. Expected: neither plane accepts the other.
  it('keeps the dashboard and the platform apart, both ways', async () => {
    const issued = await login().expect(200)
    const register = await request(http)
      .post('/register')
      .send({ email: 'user@example.com', password: PASSWORD, name: 'User', tenantId: 't1' })
    const dashboardToken = register.body.accessToken as string

    const platformOnDashboard = await request(http)
      .get('/me')
      .set('Authorization', `Bearer ${cookieNamed(issued, ACCESS)?.value}`)
    const dashboardOnPlatform = await request(http)
      .get('/platform/me')
      .set('Cookie', `${ACCESS}=${dashboardToken}`)

    expect(platformOnDashboard.status).toBe(401)
    expect(dashboardOnPlatform.status).toBe(401)
  })

  // Scenario: every platform route that changes state is walked with a bare request. Expected: no
  // GET route is among them: a GET never needs the origin check because it writes nothing.
  it('has no GET route that writes', async () => {
    const issued = await login().expect(200)
    const before = jar(issued)

    await request(http).get('/platform/me').set('Cookie', before).expect(200)
    const logout = await request(http).get('/platform/logout').set('Cookie', before)
    const sessions = await request(http).get('/platform/sessions').set('Cookie', before)

    expect([logout.status, sessions.status]).toEqual([404, 404])
    await request(http).get('/platform/me').set('Cookie', before).expect(200)
  })

  describe('a refused request does not end the session', () => {
    const OTHER = 'second-admin@platform.test'
    let secret = ''

    const sessionOf = async (): Promise<request.Response> => {
      const res = await request(http)
        .post('/platform/login')
        .set('Origin', ORIGIN)
        .send({ email: OTHER, password: PASSWORD })
        .expect(200)
      return res
    }
    const post = (path: string, cookies: string, body: object): request.Test =>
      request(http).post(path).set('Origin', ORIGIN).set('Cookie', cookies).send(body)
    /** A refused request answers no Set-Cookie at all, and the session still answers `me`. */
    const expectKept = async (res: request.Response, cookies: string): Promise<void> => {
      expect(res.headers['set-cookie']).toBeUndefined()
      await request(http).get('/platform/me').set('Cookie', cookies).expect(200)
    }

    beforeAll(async () => {
      boot.platformRepo.seed({
        id: 'platform-admin-2',
        email: OTHER,
        name: 'Second Tester',
        passwordHash: await app.get(PasswordService).hash(PASSWORD),
        role: 'SUPER_ADMIN',
        status: 'active',
        mfaEnabled: false,
        createdAt: new Date('2026-01-01T00:00:00.000Z'),
        updatedAt: new Date('2026-01-01T00:00:00.000Z'),
        lastLoginAt: null
      })
    })

    afterEach(() => {
      jest.restoreAllMocks()
    })

    // Scenario: a wrong code, then a body the DTO refuses, on verify-enable. Expected: each is
    // refused and no cookie is touched, so the still-live session keeps working; the right code ends it.
    it('keeps the cookies on a wrong or malformed verify-enable code', async () => {
      const issued = await sessionOf()
      const cookies = jar(issued)
      const setup = await post('/platform/mfa/setup', cookies, { password: PASSWORD }).expect(201)
      secret = setup.body.secret as string

      const wrong = await post('/platform/mfa/verify-enable', cookies, { code: '000000' })
      expectAuthError(wrong, 'auth.mfa_invalid_code')
      await expectKept(wrong, cookies)
      const malformed = await post('/platform/mfa/verify-enable', cookies, { code: 'abc' })
      expect(malformed.status).toBe(400)
      await expectKept(malformed, cookies)

      const enabled = await post('/platform/mfa/verify-enable', cookies, {
        code: generateTotp(secret)
      }).expect(204)
      expect(cookieNamed(enabled, ACCESS)?.value).toBe('')
    })

    // Scenario: a wrong temp-cookie challenge code, then a forged temp token. Expected: the wrong
    // code keeps the temp cookie (retry inside its lifetime); the dead token clears it.
    it('keeps the temp cookie on a wrong code and clears it on a dead token', async () => {
      const challenge = await sessionOf()
      expect(challenge.body).toEqual({ mfaRequired: true })
      const cookies = jar(challenge)

      const wrong = await post('/platform/mfa/challenge', cookies, { code: '000000' })
      expectAuthError(wrong, 'auth.mfa_invalid_code')
      expect(wrong.headers['set-cookie']).toBeUndefined()

      const dead = await post('/platform/mfa/challenge', `${TEMP}=forged.token.value`, {
        code: '000000'
      })
      expectAuthError(dead, 'auth.mfa_temp_token_invalid')
      expect(cookieNamed(dead, TEMP)?.value).toBe('')
    })

    // Scenario: a wrong code on disable. Expected: refused, cookies untouched, the session lives on.
    it('keeps the cookies on a wrong disable code', async () => {
      const challenge = await sessionOf()
      const done = await post('/platform/mfa/challenge', jar(challenge), {
        code: generateTotp(secret, Date.now() + 30_000)
      }).expect(200)
      const cookies = jar(done)

      const wrong = await post('/platform/mfa/disable', cookies, { code: '000000' })

      expectAuthError(wrong, 'auth.mfa_invalid_code')
      await expectKept(wrong, cookies)
    })

    // Scenario: the store refuses the revocation write of a logout. Expected: a 5xx and no cookie
    // cleared, so the client retries with the same cookies; the retry answers 204 and clears them.
    // A logout whose session is already gone also answers 204 and clears (the issue's edge case 9).
    it('keeps the cookies when the logout write fails, and clears them on the retry', async () => {
      const issued = await login().expect(200)
      const cookies = jar(issued)
      const redis = app.get(AuthRedisService)
      const write = redis.setRevocation.bind(redis)
      let failed = false
      jest.spyOn(redis, 'setRevocation').mockImplementation(async (key, value, ttl) => {
        if (key.startsWith('rv:') && !failed) {
          failed = true
          throw new Error('ECONNRESET')
        }
        return write(key, value, ttl)
      })

      const refused = await post('/platform/logout', cookies, {})
      expect(refused.status).toBeGreaterThanOrEqual(500)
      expect(refused.headers['set-cookie']).toBeUndefined()

      const retried = await post('/platform/logout', cookies, {}).expect(204)
      expect(cookieNamed(retried, REFRESH)?.value).toBe('')
      const again = await post('/platform/logout', cookies, {}).expect(204)
      expect(cookieNamed(again, ACCESS)?.value).toBe('')
    })
  })

  describe('with a second factor', () => {
    let secret = ''

    // Scenario: the admin enables MFA over cookies. Expected: verify-enable ends the session
    // (the cookies are cleared) and the next login answers mfaRequired with the temp cookie only.
    it('answers a challenge with a temp cookie and completes it from that cookie', async () => {
      const issued = await login().expect(200)
      const setup = await request(http)
        .post('/platform/mfa/setup')
        .set('Origin', ORIGIN)
        .set('Cookie', jar(issued))
        .send({ password: PASSWORD })
        .expect(201)
      secret = setup.body.secret as string
      const enabled = await request(http)
        .post('/platform/mfa/verify-enable')
        .set('Origin', ORIGIN)
        .set('Cookie', jar(issued))
        .send({ code: generateTotp(secret) })
        .expect(204)
      expect(cookieNamed(enabled, ACCESS)?.value).toBe('')

      const challenge = await login().expect(200)
      expect(challenge.body).toEqual({ mfaRequired: true })
      expect(cookieNamed(challenge, TEMP)?.attributes).toMatchObject({
        httponly: true,
        samesite: 'Strict'
      })
      expect(cookieNamed(challenge, ACCESS)).toBeUndefined()

      const code = generateTotp(secret, Date.now() + 30_000)
      const done = await request(http)
        .post('/platform/mfa/challenge')
        .set('Origin', ORIGIN)
        .set('Cookie', jar(challenge))
        .send({ code })
        .expect(200)

      expect(Object.keys(done.body as object)).toEqual(['admin', 'mfaEnrollmentRequired'])
      expect(cookieNamed(done, TEMP)?.value).toBe('')
      expect(cookieNamed(done, ACCESS)?.value).toEqual(expect.any(String))
    })

    // Scenario: a platform temp token is posted, with a valid code, to the dashboard route. Expected:
    // auth.mfa_temp_token_invalid, no token in the body, no cookie set, and the same token and code
    // still complete on the platform route. Why: the dashboard route answers a session's tokens in
    // the body, which cookie delivery forbids, and a refusal must spend nothing.
    it('refuses a platform temp token at the dashboard route and spends nothing', async () => {
      const challenge = await login().expect(200)
      const tempToken = cookieNamed(challenge, TEMP)?.value as string
      const code = generateTotp(secret, Date.now() - 30_000)

      const refused = await request(http)
        .post('/mfa/challenge')
        .send({ mfaTempToken: tempToken, code })

      expectAuthError(refused, 'auth.mfa_temp_token_invalid')
      expect(JSON.stringify(refused.body)).not.toMatch(/accessToken|refreshToken/)
      expect(setCookies(refused)).toEqual([])
      const done = await request(http)
        .post('/platform/mfa/challenge')
        .set('Origin', ORIGIN)
        .set('Cookie', jar(challenge))
        .send({ code })
        .expect(200)
      expect(Object.keys(done.body as object)).toEqual(['admin', 'mfaEnrollmentRequired'])
      expect(cookieNamed(done, ACCESS)?.value).toEqual(expect.any(String))
    })

    // Scenario: the temp token is also put in the body. Expected: 400 auth.validation, whatever the cookie.
    it('refuses a temp token in the body', async () => {
      const challenge = await login().expect(200)

      const res = await request(http)
        .post('/platform/mfa/challenge')
        .set('Origin', ORIGIN)
        .set('Cookie', jar(challenge))
        .send({ code: '123456', mfaTempToken: cookieNamed(challenge, TEMP)?.value })

      expectAuthError(res, 'auth.validation')
    })
  })
})

const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'

function generateTotp(base32Secret: string, time: number = Date.now()): string {
  const bytes: number[] = []
  let bits = 0
  let value = 0
  for (const c of base32Secret.replace(/=+$/, '').toUpperCase()) {
    const idx = BASE32_ALPHABET.indexOf(c)
    if (idx < 0) continue
    value = (value << 5) | idx
    bits += 5
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 0xff)
      bits -= 8
    }
  }
  const buf = Buffer.alloc(8)
  buf.writeBigUInt64BE(BigInt(Math.floor(time / 1000 / 30)))
  const hmac = crypto.createHmac('sha1', Buffer.from(bytes)).update(buf).digest()
  const offset = (hmac[hmac.length - 1] as number) & 0x0f
  const code =
    (((hmac[offset] as number) & 0x7f) << 24) |
    (((hmac[offset + 1] as number) & 0xff) << 16) |
    (((hmac[offset + 2] as number) & 0xff) << 8) |
    ((hmac[offset + 3] as number) & 0xff)
  return (code % 10 ** 6).toString().padStart(6, '0')
}
