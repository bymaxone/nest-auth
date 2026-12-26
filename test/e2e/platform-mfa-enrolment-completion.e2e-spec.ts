/**
 * @fileoverview The state an administrator reaches after enrolling under `platform.mfa: 'required'`,
 * on the real app: the enrolment-only token is ended by `verify-enable`, and the session opened
 * through the challenge reaches a route that is closed to an enrolment-only session.
 *
 * @layer Test
 */

import request from 'supertest'

import { generateHotp } from '../../src/server/crypto/totp'
import { PasswordService } from '../../src/server/services/password.service'
import { bootstrapTestApp, expectAuthError } from './setup'
import type { BootstrappedTestApp } from './setup'

const EMAIL = 'enrol-admin@platform.test'
const PASSWORD = 'PlatformPass123!'
const STEP_SECONDS = 30

describe("enrolling under platform.mfa 'required' (E2E)", () => {
  let boot: BootstrappedTestApp

  beforeEach(async () => {
    boot = await bootstrapTestApp(
      { platform: { enabled: true, mfa: 'required' }, sessions: { enabled: true } },
      {
        controllers: { auth: true, mfa: true, passwordReset: true, sessions: true, platform: true }
      }
    )
    boot.platformRepo.seed({
      id: 'platform-admin-enrol',
      email: EMAIL,
      name: 'Platform Tester',
      passwordHash: await boot.app.get(PasswordService).hash(PASSWORD),
      role: 'SUPER_ADMIN',
      status: 'active',
      mfaEnabled: false,
      createdAt: new Date(),
      updatedAt: new Date(),
      lastLoginAt: null
    })
  })

  afterEach(async () => {
    await boot?.app.close()
  })

  // Scenario: an unenrolled administrator enrols, then signs in through the challenge. Expected: the
  // token issued before enrolment no longer opens `me`, and the challenged session reaches
  // `POST /platform/ws-ticket`, a route that answers 403 `auth.mfa_enrollment_required` to an
  // enrolment-only session. Why: completing enrolment must lift the restriction and end the old session.
  it('ends the enrolment-only session and opens the closed routes to the challenged one', async () => {
    const http = boot.app.getHttpServer()
    const login = await request(http)
      .post('/platform/login')
      .send({ email: EMAIL, password: PASSWORD })
      .expect(200)
    const bearer = `Bearer ${(login.body as { accessToken: string }).accessToken}`
    expectAuthError(
      await request(http).post('/platform/ws-ticket').set('Authorization', bearer).send({}),
      'auth.mfa_enrollment_required'
    )

    const setup = await request(http)
      .post('/platform/mfa/setup')
      .set('Authorization', bearer)
      .send({ password: PASSWORD })
    const secret = (setup.body as { secret: string }).secret
    const step = Math.floor(Date.now() / 1000 / STEP_SECONDS)
    await request(http)
      .post('/platform/mfa/verify-enable')
      .set('Authorization', bearer)
      .send({ code: generateHotp(secret, step) })
      .expect(204)

    expectAuthError(
      await request(http).get('/platform/me').set('Authorization', bearer),
      'auth.token_invalid'
    )
    const again = await request(http)
      .post('/platform/login')
      .send({ email: EMAIL, password: PASSWORD })
      .expect(200)
    const challenged = await request(http)
      .post('/platform/mfa/challenge')
      .send({
        mfaTempToken: (again.body as { mfaTempToken: string }).mfaTempToken,
        code: generateHotp(secret, step + 1)
      })
      .expect(200)
    const session = `Bearer ${(challenged.body as { accessToken: string }).accessToken}`

    const ticket = await request(http)
      .post('/platform/ws-ticket')
      .set('Authorization', session)
      .send({})
    expect(ticket.status).toBe(200)
    expect(ticket.body).toHaveProperty('ticket')
  })
})
