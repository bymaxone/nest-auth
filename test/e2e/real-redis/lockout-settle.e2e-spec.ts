/**
 * @fileoverview Parallel guesses against one lockout counter, on a REAL Redis, for the two sign-in
 * flows that settle their verdict against it: the dashboard login and the platform login.
 *
 * The per-address limiter is off so the account's own counter is the only bound under test. Every
 * assertion is on counts, never on timing: of any number of simultaneous guesses at most
 * `maxAttempts` are answered as ordinary failures, and every one after them is answered as locked.
 *
 * @layer Test
 */

import request from 'supertest'

import { PasswordService } from '../../../src/server/services/password.service'
import { bootstrapTestApp, type BootstrappedTestApp } from '../setup'

const PASSWORD = 'RaceSecret123!-x'
const TENANT = 'tenant-1'
const MAX = 5
const PARALLEL = 50

interface Answer {
  status: number
  code: string
  retryAfterSeconds: unknown
}

const answer = (res: request.Response): Answer => {
  const body = res.body as { error?: { code?: string; details?: { retryAfterSeconds?: unknown } } }
  return {
    status: res.status,
    code: body.error?.code ?? '',
    retryAfterSeconds: body.error?.details?.retryAfterSeconds
  }
}

const count = (answers: Answer[], code: string): number =>
  answers.filter((a) => a.code === code).length

describe('lockout verdict under parallel guesses (real Redis)', () => {
  let boot: BootstrappedTestApp
  let sequence = 0

  beforeAll(async () => {
    boot = await bootstrapTestApp(
      { rateLimit: { enabled: false }, platform: { enabled: true } },
      { controllers: { auth: true, platform: true } }
    )
  })

  afterAll(async () => {
    await boot?.app.close()
  })

  const server = (): ReturnType<BootstrappedTestApp['app']['getHttpServer']> =>
    boot.app.getHttpServer()

  async function register(): Promise<string> {
    const email = `settle-${++sequence}@example.com`
    const res = await request(server())
      .post('/register')
      .send({ email, password: PASSWORD, name: 'Racer', tenantId: TENANT })
    expect(res.status).toBe(201)
    return email
  }

  async function seedAdmin(): Promise<string> {
    const email = `settle-admin-${++sequence}@platform.test`
    boot.platformRepo.seed({
      id: `platform-settle-${sequence}`,
      email,
      name: 'Settle Admin',
      passwordHash: await boot.app.get(PasswordService).hash(PASSWORD),
      role: 'SUPER_ADMIN',
      status: 'active',
      mfaEnabled: false,
      createdAt: new Date(),
      updatedAt: new Date(),
      lastLoginAt: null
    })
    return email
  }

  const dashboard = (email: string, password: string): Promise<Answer> =>
    request(server()).post('/login').send({ email, password, tenantId: TENANT }).then(answer)

  const platform = (email: string, password: string): Promise<Answer> =>
    request(server()).post('/platform/login').send({ email, password }).then(answer)

  describe.each([
    ['dashboard login', register, dashboard],
    ['platform login', seedAdmin, platform]
  ] as const)('%s', (_name, enroll, signIn) => {
    // Scenario: PARALLEL wrong passwords arrive together. Expected: exactly `maxAttempts` are
    // answered as invalid credentials and every other one as locked. Why: a verdict read before
    // the count lets every one of them be evaluated.
    it('answers no more than the limit as ordinary failures', async () => {
      const email = await enroll()

      const answers = await Promise.all(
        Array.from({ length: PARALLEL }, (_, i) => signIn(email, `Wrong-pass-${i}-xyz!`))
      )

      expect(count(answers, 'auth.invalid_credentials')).toBe(MAX)
      expect(count(answers, 'auth.account_locked')).toBe(PARALLEL - MAX)
    })

    // Scenario: a flood of wrong passwords, then the right one. Expected: refused as locked, and
    // the answer has the shape of the locked answers the flood got.
    it('refuses the right password after the flood, in the same words', async () => {
      const email = await enroll()
      const flood = await Promise.all(
        Array.from({ length: PARALLEL }, (_, i) => signIn(email, `Wrong-pass-${i}-xyz!`))
      )
      const lockedDuring = flood.find((a) => a.code === 'auth.account_locked')

      const after = await signIn(email, PASSWORD)

      expect(after.code).toBe('auth.account_locked')
      expect(after.status).toBe(lockedDuring?.status)
      expect(lockedDuring).toBeDefined()
      expect(after.retryAfterSeconds).toBeGreaterThan(0)
      expect(lockedDuring?.retryAfterSeconds).toBeGreaterThan(0)
    })

    // Scenario: the account sits at the limit and the right password arrives together with wrong
    // ones. Expected: not one of them signs in. Why: a right answer must not undo a lock.
    it('lets no right password through an account that is at the limit', async () => {
      const email = await enroll()
      for (let i = 0; i < MAX; i++) await signIn(email, `Wrong-pass-${i}-xyz!`)

      const answers = await Promise.all([
        ...Array.from({ length: 20 }, () => signIn(email, PASSWORD)),
        ...Array.from({ length: 20 }, (_, i) => signIn(email, `Wrong-again-${i}-xyz!`))
      ])

      expect(count(answers, 'auth.account_locked')).toBe(40)
    })

    // Scenario: the same right password sent PARALLEL times on a clean account. Expected: all of
    // them sign in. Why: the settle must not turn a right guess into a failure.
    it('signs every right password in when nothing was counted', async () => {
      const email = await enroll()

      const answers = await Promise.all(Array.from({ length: 20 }, () => signIn(email, PASSWORD)))

      expect(answers.map((a) => a.status)).toEqual(Array.from({ length: 20 }, () => 200))
    })
  })
})
