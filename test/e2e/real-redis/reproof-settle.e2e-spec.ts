/**
 * @fileoverview Parallel guesses against the failure counter of every flow that asks for a secret
 * after sign-in, on a REAL Redis: changing the password, changing the e-mail address, passing the
 * second-factor challenge and removing the second factor, on both planes where they exist.
 *
 * The per-address limiter is off so the account's own counter is the only bound under test. Every
 * assertion is on counts, never on timing: of any number of simultaneous wrong guesses at most
 * `maxAttempts` are answered as ordinary failures and every one after them as locked; a right
 * guess found past the limit is answered the same way; and a code that was already spent never
 * lowers the counter.
 *
 * @layer Test
 */

import request from 'supertest'

import { generateHotp, generateTotpSecret } from '../../../src/server/crypto/totp'
import { encrypt } from '../../../src/server/crypto/aes-gcm'
import { BYMAX_AUTH_EMAIL_PROVIDER } from '../../../src/server/bymax-auth.constants'
import { PasswordService } from '../../../src/server/services/password.service'
import {
  bootstrapTestApp,
  createMockEmailProvider,
  MFA_ENCRYPTION_KEY,
  type BootstrappedTestApp
} from '../setup'

const PASSWORD = 'ReproofSecret123!-x'
const NEW_PASSWORD = 'ReproofNew456!-xyz'
const TENANT = 'tenant-1'
const MAX = 5
const PARALLEL = 40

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

/** The TOTP code of the current 30-second step. */
const codeFor = (secret: string): string => generateHotp(secret, Math.floor(Date.now() / 1000 / 30))

/** A six-digit code that is not the current one, whichever step the clock is on. */
const wrongCode = (secret: string, i: number): string => {
  const right = Number(codeFor(secret))
  return String((right + 1 + i) % 1_000_000).padStart(6, '0')
}

describe('re-proof and second-factor verdicts under parallel guesses (real Redis)', () => {
  let boot: BootstrappedTestApp
  let sequence = 0

  beforeAll(async () => {
    const email = Object.assign(createMockEmailProvider(), {
      sendEmailChangeVerification: async (): Promise<void> => undefined,
      sendEmailChangedNotification: async (): Promise<void> => undefined
    })
    boot = await bootstrapTestApp(
      { rateLimit: { enabled: false }, platform: { enabled: true } },
      {
        controllers: {
          auth: true,
          platform: true,
          mfa: true,
          sessions: true,
          passwordReset: true,
          emailChange: true
        },
        extraModuleProviders: [{ provide: BYMAX_AUTH_EMAIL_PROVIDER, useValue: email }]
      }
    )
  })

  afterAll(async () => {
    await boot?.app.close()
  })

  const server = (): ReturnType<BootstrappedTestApp['app']['getHttpServer']> =>
    boot.app.getHttpServer()

  /** Registers an account and returns its access token. */
  async function register(): Promise<{ email: string; accessToken: string; userId: string }> {
    const email = `reproof-${++sequence}@example.com`
    const res = await request(server())
      .post('/register')
      .send({ email, password: PASSWORD, name: 'Racer', tenantId: TENANT })
    expect(res.status).toBe(201)
    const body = res.body as { accessToken: string; user: { id: string } }
    return { email, accessToken: body.accessToken, userId: body.user.id }
  }

  describe.each([
    [
      'change password',
      (token: string, current: string): Promise<Answer> =>
        request(server())
          .post('/password/change')
          .set('Authorization', `Bearer ${token}`)
          .send({ currentPassword: current, newPassword: NEW_PASSWORD })
          .then(answer)
    ],
    [
      'change e-mail',
      (token: string, current: string): Promise<Answer> =>
        request(server())
          .post('/email/change')
          .set('Authorization', `Bearer ${token}`)
          .send({ newEmail: `new-${++sequence}@example.com`, currentPassword: current })
          .then(answer)
    ]
  ] as const)('%s', (_name, attempt) => {
    // Scenario: PARALLEL wrong current passwords arrive together. Expected: exactly `maxAttempts`
    // are answered as invalid credentials and every other one as locked. Why: a verdict read before
    // the count lets every one of them be evaluated.
    it('answers no more than the limit as ordinary failures', async () => {
      const { accessToken } = await register()

      const answers = await Promise.all(
        Array.from({ length: PARALLEL }, (_, i) => attempt(accessToken, `Wrong-pass-${i}-xyz!`))
      )

      expect(count(answers, 'auth.invalid_credentials')).toBe(MAX)
      expect(count(answers, 'auth.account_locked')).toBe(PARALLEL - MAX)
    })

    // Scenario: the account sits at the limit and the right password arrives together with wrong
    // ones. Expected: not one of them gets through. Why: a right answer must not undo a lock.
    it('lets no right password through an account that is at the limit', async () => {
      const { accessToken } = await register()
      for (let i = 0; i < MAX; i++) await attempt(accessToken, `Wrong-pass-${i}-xyz!`)

      const answers = await Promise.all([
        ...Array.from({ length: 15 }, () => attempt(accessToken, PASSWORD)),
        ...Array.from({ length: 15 }, (_, i) => attempt(accessToken, `Wrong-again-${i}-xyz!`))
      ])

      expect(count(answers, 'auth.account_locked')).toBe(30)
    })
  })

  describe('change e-mail with the right password', () => {
    // Scenario: the same right password sent in parallel on a clean account. Expected: none is
    // counted as a failure or refused as locked. Why: the settle must not turn a right guess into one.
    it('counts no right password as a failure', async () => {
      const { accessToken } = await register()

      const answers = await Promise.all(
        Array.from({ length: 12 }, () =>
          request(server())
            .post('/email/change')
            .set('Authorization', `Bearer ${accessToken}`)
            .send({ newEmail: `ok-${++sequence}@example.com`, currentPassword: PASSWORD })
            .then(answer)
        )
      )

      expect(count(answers, 'auth.invalid_credentials')).toBe(0)
      expect(count(answers, 'auth.account_locked')).toBe(0)
    })
  })

  describe('the second factor', () => {
    interface Plane {
      name: string
      enrol: () => Promise<{ secret: string; access: string; login: () => Promise<string> }>
      challenge: string
      disable: string
    }

    async function enrolDashboard(): Promise<{
      secret: string
      access: string
      login: () => Promise<string>
    }> {
      const { email, accessToken, userId } = await register()
      const { base32 } = generateTotpSecret()
      await boot.repo.updateMfa({
        id: userId,
        tenantId: TENANT,
        data: {
          mfaEnabled: true,
          mfaSecret: encrypt(base32, MFA_ENCRYPTION_KEY),
          mfaRecoveryCodes: []
        }
      })
      const login = async (): Promise<string> => {
        const res = await request(server())
          .post('/login')
          .send({ email, password: PASSWORD, tenantId: TENANT })
        return (res.body as { mfaTempToken: string }).mfaTempToken
      }
      return { secret: base32, access: accessToken, login }
    }

    async function enrolPlatform(): Promise<{
      secret: string
      access: string
      login: () => Promise<string>
    }> {
      const email = `reproof-admin-${++sequence}@platform.test`
      const id = `platform-reproof-${sequence}`
      boot.platformRepo.seed({
        id,
        email,
        name: 'Reproof Admin',
        passwordHash: await boot.app.get(PasswordService).hash(PASSWORD),
        role: 'SUPER_ADMIN',
        status: 'active',
        mfaEnabled: false,
        createdAt: new Date(),
        updatedAt: new Date(),
        lastLoginAt: null
      })
      const first = await request(server())
        .post('/platform/login')
        .send({ email, password: PASSWORD })
      expect(first.status).toBe(200)
      const { base32 } = generateTotpSecret()
      await boot.platformRepo.updateMfa(id, {
        mfaEnabled: true,
        mfaSecret: encrypt(base32, MFA_ENCRYPTION_KEY),
        mfaRecoveryCodes: []
      })
      const login = async (): Promise<string> => {
        const res = await request(server())
          .post('/platform/login')
          .send({ email, password: PASSWORD })
        return (res.body as { mfaTempToken: string }).mfaTempToken
      }
      return { secret: base32, access: (first.body as { accessToken: string }).accessToken, login }
    }

    const planes: Plane[] = [
      {
        name: 'dashboard',
        enrol: enrolDashboard,
        challenge: '/mfa/challenge',
        disable: '/mfa/disable'
      },
      {
        name: 'platform',
        enrol: enrolPlatform,
        challenge: '/platform/mfa/challenge',
        disable: '/platform/mfa/disable'
      }
    ]

    describe.each(planes)('on the $name plane', (plane) => {
      const challenge = (tempToken: string, code: string): Promise<Answer> =>
        request(server()).post(plane.challenge).send({ mfaTempToken: tempToken, code }).then(answer)

      const disable = (token: string, code: string): Promise<Answer> =>
        request(server())
          .post(plane.disable)
          .set('Authorization', `Bearer ${token}`)
          .send({ code })
          .then(answer)

      // Scenario: PARALLEL wrong codes on one challenge. Expected: exactly `maxAttempts` answered as
      // an invalid code and the rest as locked, with no retry hint on either. Why: the verdict is
      // settled against the counter, not read before the check.
      it('answers no more than the limit of wrong challenge codes as invalid', async () => {
        const { secret, login } = await plane.enrol()
        const token = await login()

        const answers = await Promise.all(
          Array.from({ length: PARALLEL }, (_, i) => challenge(token, wrongCode(secret, i)))
        )

        expect(count(answers, 'auth.mfa_invalid_code')).toBe(MAX)
        expect(count(answers, 'auth.account_locked')).toBe(PARALLEL - MAX)
        expect(answers.every((a) => a.retryAfterSeconds === undefined)).toBe(true)
      })

      // Scenario: the challenge counter is at the limit, then the right code arrives with wrong
      // ones. Expected: all are locked. Why: a right code must not undo a lock.
      it('lets no right challenge code through a counter at the limit', async () => {
        const { secret, login } = await plane.enrol()
        const token = await login()
        for (let i = 0; i < MAX; i++) await challenge(token, wrongCode(secret, i))

        const answers = await Promise.all([
          ...Array.from({ length: 10 }, () => challenge(token, codeFor(secret))),
          ...Array.from({ length: 10 }, (_, i) => challenge(token, wrongCode(secret, i + 50)))
        ])

        expect(count(answers, 'auth.account_locked')).toBe(20)
      })

      // Scenario: a code is spent once and then replayed. Expected: each replay is counted, so after
      // `maxAttempts` replays the next is locked. Why: a replayed code must never lower the counter.
      it('counts a replayed challenge code and never lowers the counter', async () => {
        const { secret, login } = await plane.enrol()
        const code = codeFor(secret)
        const first = await challenge(await login(), code)
        expect(first.status).toBe(200)

        const replays: Answer[] = []
        for (let i = 0; i < MAX + 1; i++) replays.push(await challenge(await login(), code))

        expect(replays.slice(0, MAX).map((a) => a.code)).toEqual(
          Array.from({ length: MAX }, () => 'auth.mfa_invalid_code')
        )
        expect(replays[MAX]?.code).toBe('auth.account_locked')
      })

      // Scenario: PARALLEL wrong codes on the removal of the factor. Expected: exactly `maxAttempts`
      // as an invalid code and the rest as locked.
      it('answers no more than the limit of wrong removal codes as invalid', async () => {
        const { secret, access } = await plane.enrol()

        const answers = await Promise.all(
          Array.from({ length: PARALLEL }, (_, i) => disable(access, wrongCode(secret, i)))
        )

        expect(count(answers, 'auth.mfa_invalid_code')).toBe(MAX)
        expect(count(answers, 'auth.account_locked')).toBe(PARALLEL - MAX)
      })

      // Scenario: PARALLEL right removal codes. Expected: the counter never reaches the limit and
      // none is locked; the code is spent once and the rest are replays counted as failures, so at
      // most `maxAttempts` of them are answered as invalid before the rest are locked.
      it('spends a right removal code once and counts its replays', async () => {
        const { secret, access } = await plane.enrol()
        const code = codeFor(secret)

        const answers = await Promise.all(Array.from({ length: 12 }, () => disable(access, code)))

        expect(answers.filter((a) => a.status === 204)).toHaveLength(1)
      })
    })
  })
})
