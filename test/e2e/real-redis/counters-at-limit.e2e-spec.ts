/**
 * @fileoverview The counters, against a REAL Redis over its memory limit, with the per-address limiter ON.
 *
 * With `maxmemory` reached and `noeviction` the server refuses a command that adds data. The limiter
 * counts every request of a route before its handler runs, so a counter that is refused fails the
 * request before the handler does anything: a logout that would free memory never starts. The counters
 * of the failures that lock a sign-in out, and of the wrong guesses at a code, are refused the same
 * way, which leaves the guess free. The shared bootstrap turns the limiter off, so no other file here
 * sees it.
 *
 * @layer Test
 */

import Redis from 'ioredis'
import request from 'supertest'

import { BYMAX_AUTH_REDIS_CLIENT } from '../../../src/server/bymax-auth.constants'
import { OtpService } from '../../../src/server/services/otp.service'
import { PasswordService } from '../../../src/server/services/password.service'
import { bootstrapTestApp, type BootstrappedTestApp } from '../setup'
import { startRedisContainer, type StartedRedis } from './redis-container'

const PASSWORD = 'CounterLimit123!-xyz'
const TENANT = 'tenant-1'

interface Tokens {
  accessToken: string
  refreshToken: string
}

describe('the counters of a store over its memory limit (real Redis, limiter on)', () => {
  let store: StartedRedis
  let admin: Redis
  let client: Redis
  let boot: BootstrappedTestApp
  let sequence = 0

  beforeAll(async () => {
    store = await startRedisContainer()
    admin = new Redis(store.url)
  })

  afterAll(async () => {
    admin?.disconnect()
    await store?.container.stop()
  })

  beforeEach(async () => {
    await admin.flushall()
    client = new Redis(store.url)
    boot = await bootstrapTestApp(
      {
        platform: { enabled: true },
        sessions: { enabled: true },
        rateLimit: { enabled: true, clientIpSource: 'peer' as const }
      },
      {
        controllers: { auth: true, platform: true },
        mutateBuilder: (builder) =>
          builder.overrideProvider(BYMAX_AUTH_REDIS_CLIENT).useValue(client)
      }
    )
  })

  afterEach(async () => {
    await admin.config('SET', 'maxmemory', '0')
    await boot?.app.close()
    client?.disconnect()
  })

  const server = (): ReturnType<BootstrappedTestApp['app']['getHttpServer']> =>
    boot.app.getHttpServer()

  const fillMemory = async (): Promise<void> => {
    await admin.config('SET', 'maxmemory', '1')
    // The row proves nothing unless the server is refusing writes that add data.
    await expect(admin.set('oom-probe', '1')).rejects.toThrow(/^OOM /)
  }

  const freeMemory = async (): Promise<void> => {
    await admin.config('SET', 'maxmemory', '0')
  }

  async function register(): Promise<Tokens & { email: string }> {
    sequence += 1
    const email = `counter-${sequence}@example.com`
    const res = await request(server())
      .post('/register')
      .send({ email, password: PASSWORD, name: 'Counter', tenantId: TENANT })
    expect(res.status).toBe(201)
    return { ...(res.body as Tokens), email }
  }

  async function platformLogin(): Promise<Tokens> {
    const passwordHash = await boot.app.get(PasswordService).hash(PASSWORD)
    boot.platformRepo.seed({
      id: 'platform-admin-counter',
      email: 'counter-admin@example.com',
      name: 'Counter Admin',
      passwordHash,
      role: 'SUPER_ADMIN',
      status: 'active',
      mfaEnabled: false,
      createdAt: new Date(),
      updatedAt: new Date(),
      lastLoginAt: null
    })
    const res = await request(server())
      .post('/platform/login')
      .send({ email: 'counter-admin@example.com', password: PASSWORD })
    expect(res.status).toBe(200)
    return res.body as Tokens
  }

  const statusOf = async (path: string, tokens: Tokens): Promise<number> =>
    (await request(server()).get(path).set('Authorization', `Bearer ${tokens.accessToken}`)).status

  // Scenario: a logout while the store is out of memory, the limiter on. Expected: it succeeds and the
  // access token is refused afterwards. Why: the limiter's counter ran first, and a refused counter
  // failed the request before the removal that frees memory.
  it('ends a sign-in at the limit', async () => {
    const tokens = await register()

    await fillMemory()
    const res = await request(server())
      .post('/logout')
      .set('Authorization', `Bearer ${tokens.accessToken}`)
      .send({ refreshToken: tokens.refreshToken })
    await freeMemory()

    expect(res.status).toBe(204)
    expect(await statusOf('/me', tokens)).toBe(401)
  })

  // Scenario: the sign-out of every session of a platform admin while the store is out of memory, the
  // limiter on. Expected: 204, and the access token is refused afterwards. Why: the same counter.
  it('ends every session of a platform admin at the limit', async () => {
    const tokens = await platformLogin()

    await fillMemory()
    const res = await request(server())
      .delete('/platform/sessions')
      .set('Authorization', `Bearer ${tokens.accessToken}`)
    await freeMemory()

    expect(res.status).toBe(204)
    expect(await statusOf('/platform/me', tokens)).toBe(401)
  })

  // Scenario: a wrong password at the limit. Expected: 401 and the failure is counted. Why: a failure
  // the store refuses to count is a guess that costs nothing, so the lockout never comes.
  it('counts a failed login at the limit', async () => {
    const { email } = await register()

    await fillMemory()
    const res = await request(server())
      .post('/login')
      .send({ email, password: 'Wrong-Password-123!', tenantId: TENANT })
    await freeMemory()

    expect(res.status).toBe(401)
    const keys = await admin.keys('*lf:*')
    expect(keys).toHaveLength(1)
    expect(await admin.get(keys[0] as string)).toBe('1')
  })

  // Scenario: wrong codes at the limit. Expected: each is counted, the code is kept and its lifetime is
  // not extended, and the right code still verifies. Why: a refused count leaves the attempts at 0, so
  // the ceiling is never reached.
  it('counts a wrong code at the limit', async () => {
    const otp = boot.app.get(OtpService, { strict: false })
    await otp.store('reset', 'who', '123456', 60)
    const [key] = await admin.keys('*otp:reset:who')

    await fillMemory()
    for (let guess = 0; guess < 3; guess += 1) {
      await expect(otp.verify('reset', 'who', '000000')).rejects.toMatchObject({
        response: { error: { code: 'auth.otp_invalid' } }
      })
    }
    const attempts = await admin.hget(key as string, 'attempts')
    const ttl = await admin.ttl(key as string)
    await expect(otp.verify('reset', 'who', '123456')).resolves.toBeUndefined()

    expect(attempts).toBe('3')
    expect(ttl).toBeGreaterThan(50)
    expect(ttl).toBeLessThanOrEqual(60)
  })

  // Scenario: a refresh at the limit, the limiter on. Expected: the request is refused and the old
  // refresh token still works once memory is free. Why: the limiter now lets the request reach the
  // rotation, whose first write the store refuses; it must stop there, not answer with a token pair
  // whose records were never written.
  it('refuses a refresh at the limit without spending the refresh token', async () => {
    const tokens = await register()

    await fillMemory()
    const refused = await request(server())
      .post('/refresh')
      .set('Authorization', `Bearer ${tokens.accessToken}`)
      .send({ refreshToken: tokens.refreshToken })
    await freeMemory()
    const retried = await request(server())
      .post('/refresh')
      .set('Authorization', `Bearer ${tokens.accessToken}`)
      .send({ refreshToken: tokens.refreshToken })

    expect(refused.status).toBeGreaterThanOrEqual(500)
    expect(retried.status).toBe(200)
  })

  // Scenario: a password-reset request at the limit. Expected: it does not answer as if a code had
  // been stored. Why: the request records a cooldown and a code before it answers.
  it('refuses a password-reset request at the limit and stores no code', async () => {
    const { email } = await register()

    await fillMemory()
    const res = await request(server())
      .post('/password/forgot-password')
      .send({ email, tenantId: TENANT })
    await freeMemory()

    expect(res.status).toBeGreaterThanOrEqual(500)
    expect(await admin.keys('*reset*')).toEqual([])
  })

  // Scenario: a client rotated its refresh token and lost the answer, and the store is out of memory
  // when it retries inside the grace window. Expected: the retry gets a session that works. Why: the
  // rotation script consumes the grace pointer before the recovery script writes the session, and a
  // recovery whose first write is refused leaves a second retry to be read as a replay of the token.
  it.each([
    ['dashboard', '/refresh', register],
    ['platform', '/platform/refresh', platformLogin]
  ] as const)('recovers a session at the limit on the %s plane', async (plane, path, signIn) => {
    const first = await signIn()
    const rotated = await request(server())
      .post(path)
      .set('Authorization', `Bearer ${first.accessToken}`)
      .send({ refreshToken: first.refreshToken })
    expect(rotated.status).toBe(200)

    await fillMemory()
    const retried = await request(server())
      .post(path)
      .set('Authorization', `Bearer ${first.accessToken}`)
      .send({ refreshToken: first.refreshToken })
    await freeMemory()

    expect(retried.status).toBe(200)
    const recovered = retried.body as Tokens
    expect(await statusOf(plane === 'dashboard' ? '/me' : '/platform/me', recovered)).toBe(200)
  })
})
