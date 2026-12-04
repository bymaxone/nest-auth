/**
 * @fileoverview A password `login` whose password was proved before a password reset finished, and
 * that issues its session after it.
 *
 * `login` loads the account, runs the slow password comparison against the hash it loaded, and then
 * issues tokens. A password reset that completes while the comparison runs ends every session and
 * advances the token epoch, so the session `login` issues afterwards is stamped with the NEW epoch
 * and nothing ends it. Expected: a login whose proof the reset has already replaced does not leave a
 * usable session. Observed on main: it does.
 *
 * @layer Test
 */

import request from 'supertest'

import { PasswordService } from '../../src/server/services/password.service'
import { bootstrapTestApp } from './setup'
import type { BootstrappedTestApp, CapturedEmail } from './setup'

const OLD_PASSWORD = 'OldSecret123!-xyz'
const NEW_PASSWORD = 'NewSecret456!-xyz'
const EMAIL = 'login-race@example.com'
const TENANT = 'tenant-1'

describe('a password login that proved the old password before a reset finished (E2E)', () => {
  let boot: BootstrappedTestApp

  beforeEach(async () => {
    boot = await bootstrapTestApp(
      { tokenDelivery: 'bearer', passwordReset: { method: 'token', tokenTtlSeconds: 3_600 } },
      { controllers: { auth: true, passwordReset: true } }
    )
  })

  afterEach(async () => {
    await boot.app.close()
  })

  const server = (): ReturnType<BootstrappedTestApp['app']['getHttpServer']> =>
    boot.app.getHttpServer()

  /** Registers the account and returns the reset token the provider was handed. */
  async function resetToken(): Promise<string> {
    const sent: CapturedEmail[] = boot.email.sentEmails
    ;(
      boot.email as { sendPasswordResetToken: (t: string, to: string, token: string) => unknown }
    ).sendPasswordResetToken = async (_tenantId: string, to: string, token: string) => {
      sent.push({ to, subject: 'Password reset', html: `?token=${token}` })
    }
    await request(server())
      .post('/register')
      .send({ email: EMAIL, password: OLD_PASSWORD, name: 'Race', tenantId: TENANT })
      .expect(201)
    await request(server())
      .post('/password/forgot-password')
      .send({ email: EMAIL, tenantId: TENANT })
    for (let i = 0; i < 200 && sent.length === 0; i++) {
      await new Promise((resolve) => setTimeout(resolve, 5))
    }
    const found = /token=([a-f0-9]+)/i.exec(sent[0]?.html ?? '')
    return found?.[1] ?? ''
  }

  // Scenario: the password comparison of a login is in flight, and a password reset completes in
  // that window. Expected: the session the login then issues is not usable, because the credential
  // that proved it has been replaced. Why: the reset's sweep ended the sessions that existed, and
  // issueTokens reads the epoch the reset just advanced, so the new session carries a valid stamp.
  it('does not leave a session proved with a password a reset has replaced', async () => {
    const token = await resetToken()
    const passwords = boot.app.get(PasswordService)
    const compare = passwords.compare.bind(passwords)
    jest.spyOn(passwords, 'compare').mockImplementationOnce(async (plain, hash) => {
      await request(server())
        .post('/password/reset-password')
        .send({ email: EMAIL, tenantId: TENANT, token, newPassword: NEW_PASSWORD })
        .expect(204)
      return compare(plain, hash)
    })

    const login = await request(server())
      .post('/login')
      .send({ email: EMAIL, password: OLD_PASSWORD, tenantId: TENANT })
    const issued = login.body as { accessToken?: string }
    const me = await request(server())
      .get('/me')
      .set('Authorization', `Bearer ${issued.accessToken ?? 'none'}`)

    const control = await request(server())
      .post('/login')
      .send({ email: EMAIL, password: OLD_PASSWORD, tenantId: TENANT })
    expect({ login: login.status, me: me.status, oldPasswordNow: control.status }).toEqual({
      login: 401,
      me: 401,
      oldPasswordNow: 401
    })
  })
})
