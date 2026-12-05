/**
 * @fileoverview An MFA temp token against a password reset: completed before the challenge, and
 * landing in the middle of it.
 *
 * @layer Test
 */
import request from 'supertest'

import { generateHotp } from '../../src/server/crypto/totp'
import { AuthService } from '../../src/server/services/auth.service'
import { TokenManagerService } from '../../src/server/services/token-manager.service'
import { bootstrapTestApp } from './setup'
import type { BootstrappedTestApp } from './setup'

const PASSWORD = 'ChallengeRace123!-xyz'
const NEW_PASSWORD = 'AfterReset456!-xyz'
const TENANT = 'tenant-1'

describe('MFA temp token vs a password reset (E2E)', () => {
  let boot: BootstrappedTestApp
  let n = 0
  beforeEach(async () => {
    boot = await bootstrapTestApp(
      { sessions: { enabled: true }, passwordReset: { method: 'token', tokenTtlSeconds: 3600 } },
      { controllers: { auth: true, mfa: true, sessions: true, passwordReset: true } }
    )
    Object.assign(boot.email, {
      sendPasswordResetToken: async (_t: string, to: string, token: string) => {
        boot.email.sentEmails.push({ to, subject: 'reset', html: `token=${token}` })
      }
    })
  })
  afterEach(async () => {
    await boot.app.close()
  })
  const srv = () => boot.app.getHttpServer()
  const code = (secret: string, step: number): string =>
    generateHotp(secret, Math.floor(Date.now() / 1000 / 30) + step)

  async function pending() {
    n += 1
    const email = `reset-${n}@example.com`
    const reg = await request(srv())
      .post('/register')
      .send({ email, password: PASSWORD, name: 'Reset', tenantId: TENANT })
      .expect(201)
    const body = reg.body as { accessToken: string; user: { id: string } }
    const setup = await request(srv())
      .post('/mfa/setup')
      .set('Authorization', `Bearer ${body.accessToken}`)
      .send({ password: PASSWORD })
    const { secret } = setup.body as { secret: string }
    await request(srv())
      .post('/mfa/verify-enable')
      .set('Authorization', `Bearer ${body.accessToken}`)
      .send({ code: code(secret, 0) })
      .expect(204)
    const login = await request(srv())
      .post('/login')
      .send({ email, password: PASSWORD, tenantId: TENANT })
      .expect(200)
    return {
      email,
      userId: body.user.id,
      secret,
      mfaTempToken: (login.body as { mfaTempToken: string }).mfaTempToken
    }
  }

  /** Runs a whole password reset for the account, through the mailed token. */
  async function resetPassword(email: string): Promise<void> {
    const f = await request(srv())
      .post('/password/forgot-password')
      .send({ email, tenantId: TENANT })
    expect(f.status).toBe(200)
    let token = ''
    for (let i = 0; i < 400 && token === ''; i++) {
      token =
        /token=([a-f0-9]+)/.exec(
          boot.email.sentEmails.find((m) => m.to === email && m.subject === 'reset')?.html ?? ''
        )?.[1] ?? ''
      if (token === '') await new Promise((r) => setTimeout(r, 10))
    }
    const r = await request(srv())
      .post('/password/reset-password')
      .send({ email, tenantId: TENANT, token, newPassword: NEW_PASSWORD })
    expect(r.status).toBe(204)
  }

  // Scenario: a reset completes between the password step and the code step. Expected: the temp
  // token is refused and nothing is issued. Why: the reset advanced the epoch the token carries.
  it('refuses a temp token minted before a completed password reset', async () => {
    const p = await pending()
    await resetPassword(p.email)
    const res = await request(srv())
      .post('/mfa/challenge')
      .send({ mfaTempToken: p.mfaTempToken, code: code(p.secret, 1) })
    expect({
      status: res.status,
      issued: (res.body as { accessToken?: string }).accessToken !== undefined
    }).toEqual({ status: 401, issued: false })
  })

  // Scenario: the reset completes while the challenge consumes its temp token. Expected: no usable
  // session. Why: the session write carries the epoch read before the reset.
  it('leaves no usable session when a reset lands while the temp token is consumed', async () => {
    const p = await pending()
    const tokens = boot.app.get(TokenManagerService)
    const consume = tokens.consumeMfaTempToken.bind(tokens)
    jest.spyOn(tokens, 'consumeMfaTempToken').mockImplementationOnce(async (jti: string) => {
      await resetPassword(p.email)
      return consume(jti)
    })
    const res = await request(srv())
      .post('/mfa/challenge')
      .send({ mfaTempToken: p.mfaTempToken, code: code(p.secret, 1) })
    const t = (res.body as { accessToken?: string }).accessToken ?? ''
    const me = await request(srv()).get('/me').set('Authorization', `Bearer ${t}`)
    expect({ challenge: res.status, me: me.status }).toEqual({ challenge: 401, me: 401 })
  })

  // Scenario: control — a revocation of all sessions lands before the challenge. Expected: refused.
  // Why: it separates "the token is checked" from "the write is checked" in the case above.
  it('refuses a temp token minted before a revocation of all sessions', async () => {
    const p = await pending()
    await boot.app.get(AuthService).revokeAllSessions({ userId: p.userId, tenantId: TENANT })
    const res = await request(srv())
      .post('/mfa/challenge')
      .send({ mfaTempToken: p.mfaTempToken, code: code(p.secret, 1) })
    expect(res.status).toBe(401)
  })
})
