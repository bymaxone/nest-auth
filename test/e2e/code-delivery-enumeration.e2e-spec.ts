/**
 * End-to-end check that the three routes which mail a code answer the same for every address.
 *
 * `POST /resend-verification`, `POST /password/forgot-password` and `POST /password/resend-otp`
 * tell a caller how long the code lasts and when another may be asked for. If any of that varied
 * with the account behind the address, the route would answer "does this address have an account,
 * is it verified, is it locked" for anyone who can send a request. Each route is asked about five
 * addresses: none registered, registered and unverified, verified, locked by failed logins, and
 * blocked by status, on an address of its own per route, because the routes share one cooldown key
 * per address. Every answer, the first and the one given while the cooldown runs, carries the same
 * status, the same headers and the same body bytes: the cooldown is told as its nominal length, and
 * the remaining time is enforced without being reported. Registration starts the verification
 * cooldown of every address it registers, so the cooldowns are cleared once the addresses are
 * arranged: the first ask then takes the path that sends, and the second the path that waits.
 */

import type { INestApplication } from '@nestjs/common'
import type { Redis } from 'ioredis'
import request from 'supertest'

import { bootstrapTestApp } from './setup'
import type { MockUserRepository } from './setup'

const TENANT = 'tenant-1'
const PASSWORD = 'EnumSecret123!-xyz'

const CASES = ['unknown', 'unverified', 'verified', 'locked', 'blocked'] as const

type Case = (typeof CASES)[number]

const ROUTES = ['resend-verification', 'password/forgot-password', 'password/resend-otp'] as const

/** The address of a case on a route; each route has its own, so each starts a cooldown of its own. */
function addressOf(route: string, name: Case): string {
  return `${name}-${route.replace('/', '-')}@example.com`
}

interface Answer {
  status: number
  text: string
  headers: Record<string, unknown>
}

/** Headers that differ per request whatever the account, and so cannot tell addresses apart. */
const VOLATILE_HEADERS = new Set(['date', 'x-request-id', 'x-correlation-id', 'request-id'])

describe('the code routes answer every address alike (E2E)', () => {
  let app: INestApplication
  let repo: MockUserRepository
  let redis: Redis

  /** Rewrites the stored account of an address, as the host's own back office would. */
  function amend(email: string, change: { emailVerified?: boolean; status?: string }): void {
    for (const [id, user] of repo.users) {
      if (user.email === email) repo.users.set(id, { ...user, ...change })
    }
  }

  async function register(email: string): Promise<void> {
    const res = await request(app.getHttpServer())
      .post('/register')
      .send({ email, password: PASSWORD, name: 'Enumeration User', tenantId: TENANT })
    expect(res.status).toBe(201)
  }

  /** Registers the accounts of a route's addresses and puts each in the state its name says. */
  async function arrange(route: string): Promise<void> {
    for (const name of CASES.filter((each) => each !== 'unknown')) {
      await register(addressOf(route, name))
    }
    amend(addressOf(route, 'verified'), { emailVerified: true })
    amend(addressOf(route, 'blocked'), { status: 'BANNED' })

    const locked = addressOf(route, 'locked')
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const failed = await request(app.getHttpServer())
        .post('/login')
        .send({ email: locked, password: 'WrongPassword!!!', tenantId: TENANT })
      expect(failed.status).toBe(401)
    }
    const refused = await request(app.getHttpServer())
      .post('/login')
      .send({ email: locked, password: PASSWORD, tenantId: TENANT })
    expect(refused.status).toBe(429)
  }

  /** Removes every resend cooldown, which registration started for the addresses it registered. */
  async function clearCooldowns(): Promise<void> {
    const prefix = redis.options.keyPrefix ?? ''
    const keys = await redis.keys('*resend:*')
    expect(keys.length).toBeGreaterThan(0)
    await redis.del(...keys.map((key) => key.slice(prefix.length)))
    expect(await redis.keys('*resend:*')).toEqual([])
  }

  beforeAll(async () => {
    const bootstrap = await bootstrapTestApp({
      tokenDelivery: 'bearer',
      emailVerification: { required: true },
      passwordReset: { method: 'otp', otpLength: 6, otpTtlSeconds: 600 }
    })
    app = bootstrap.app
    repo = bootstrap.repo
    redis = bootstrap.redis
    for (const route of ROUTES) await arrange(route)
    await clearCooldowns()
  })

  afterAll(async () => {
    await app?.close()
  })

  async function ask(route: string, email: string): Promise<Answer> {
    const res = await request(app.getHttpServer())
      .post(`/${route}`)
      .send({ email, tenantId: TENANT })
    const headers = Object.fromEntries(
      Object.entries(res.headers).filter(([name]) => !VOLATILE_HEADERS.has(name))
    )
    return { status: res.status, text: res.text, headers }
  }

  // Scenario: each address is asked about, then asked about again while its cooldown runs.
  // Expected: all ten answers on a route carry one status, one set of headers and one body, the
  // nominal timing, so neither the send path nor the time left on a cooldown tells an address apart.
  it.each(ROUTES)('%s answers the five addresses with one status and one body', async (route) => {
    const answers: Answer[] = []
    for (const name of CASES) answers.push(await ask(route, addressOf(route, name)))
    for (const name of CASES) answers.push(await ask(route, addressOf(route, name)))

    expect(answers[0]).toMatchObject({
      status: 200,
      text: JSON.stringify({ expiresInSeconds: 600, resendAvailableInSeconds: 60 })
    })
    expect(Object.keys(answers[0]?.headers ?? {})).toContain('content-type')
    for (const answer of answers) expect(answer).toEqual(answers[0])
  })
})
