/**
 * @fileoverview `platform.mfa: 'required'` and the per-request guard checks, on the real app.
 *
 * An administrator who has not enrolled signs in, reads `GET /platform/me` (which says so) and is
 * refused everywhere else except the two enrolment routes; an enrolled session that never cleared
 * its challenge is refused on every guarded route under either policy; and `POST /platform/mfa/disable`
 * is closed while the policy is `'required'`.
 *
 * @layer Test
 */

import { randomUUID } from 'node:crypto'

import { JwtService } from '@nestjs/jwt'
import request from 'supertest'

import { PasswordService } from '../../src/server/services/password.service'
import { bootstrapTestApp, expectAuthError, JWT_SECRET } from './setup'
import type { BootstrappedTestApp } from './setup'

const EMAIL = 'policy-admin@platform.test'
const PASSWORD = 'PlatformPass123!'
const ID = 'platform-admin-policy'

/** Every guarded platform route that is not an enrolment route. */
const CLOSED_ROUTES = [
  ['post', '/platform/ws-ticket'],
  ['delete', '/platform/sessions'],
  ['post', '/platform/mfa/disable'],
  ['post', '/platform/mfa/recovery-codes']
] as const

/** Every guarded platform route. */
const GUARDED_ROUTES = [
  ['get', '/platform/me'],
  ['post', '/platform/mfa/setup'],
  ['post', '/platform/mfa/verify-enable'],
  ...CLOSED_ROUTES
] as const

describe("platform.mfa 'required' (E2E)", () => {
  let boot: BootstrappedTestApp

  beforeEach(async () => {
    boot = await bootstrapTestApp(
      { platform: { enabled: true, mfa: 'required' } },
      {
        controllers: { auth: true, mfa: true, passwordReset: true, sessions: true, platform: true }
      }
    )
    boot.platformRepo.seed({
      id: ID,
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

  /** Signs an access token with the claims a platform administrator's token carries. */
  function signed(claims: Record<string, unknown>): string {
    return boot.app.get(JwtService).sign(
      {
        jti: randomUUID(),
        sub: ID,
        type: 'platform',
        role: 'SUPER_ADMIN',
        epoch: 0,
        mfaEnabled: false,
        mfaVerified: false,
        ...claims
      },
      { secret: JWT_SECRET, expiresIn: '5m' }
    )
  }

  /** Calls a route with a bearer token and a body that passes validation. */
  function call(method: 'get' | 'post' | 'delete', path: string, token: string): request.Test {
    return request(boot.app.getHttpServer())
      [method](path)
      .set('Authorization', `Bearer ${token}`)
      .send(method === 'get' ? undefined : { code: '123456' })
  }

  // Scenario: an administrator who has not enrolled signs in, then reads `me`. Expected: both
  // answers say `mfaEnrollmentRequired: true`. Why: the client routes to enrolment from it, and the
  // token carries no claim for it.
  it('tells an unenrolled administrator to enrol at login and on me', async () => {
    const login = await request(boot.app.getHttpServer())
      .post('/platform/login')
      .send({ email: EMAIL, password: PASSWORD })
      .expect(200)
    expect(login.body).toMatchObject({ mfaEnrollmentRequired: true })

    const me = await call(
      'get',
      '/platform/me',
      (login.body as { accessToken: string }).accessToken
    )

    expect(me.status).toBe(200)
    expect(me.body).toMatchObject({ id: ID, mfaEnrollmentRequired: true })
  })

  // Scenario: the unenrolled administrator calls a route that is not an enrolment route. Expected:
  // 403 `auth.mfa_enrollment_required`. Why: access is enrolment-only until a factor is set up.
  it.each(CLOSED_ROUTES)('refuses an unenrolled administrator on %s %s', async (method, path) => {
    expectAuthError(await call(method, path, signed({})), 'auth.mfa_enrollment_required')
  })

  // Scenario: the unenrolled administrator reaches the enrolment routes. Expected: the guard lets the
  // request through, so the answer is not a policy refusal. Why: otherwise nobody could enrol.
  it.each([
    ['post', '/platform/mfa/setup'],
    ['post', '/platform/mfa/verify-enable']
  ] as const)('admits an unenrolled administrator on %s %s', async (method, path) => {
    const res = await call(method, path, signed({}))

    expect((res.body as { error?: { code?: string } }).error?.code).not.toBe(
      'auth.mfa_enrollment_required'
    )
    expect(res.status).not.toBe(403)
  })

  // Scenario: an enrolled session that never cleared its challenge, on every guarded route.
  // Expected: 403 `auth.mfa_required`. Why: the check is on under both policy values.
  it.each(GUARDED_ROUTES)(
    'refuses an unverified enrolled session on %s %s',
    async (method, path) => {
      const token = signed({ mfaEnabled: true, mfaVerified: false })

      expectAuthError(await call(method, path, token), 'auth.mfa_required')
    }
  )

  // Scenario: an enrolled, verified administrator asks to turn the factor off. Expected: 403
  // `auth.forbidden`. Why: the policy is `'required'`, so the factor cannot be removed.
  it('closes mfa/disable while the policy is required', async () => {
    const res = await call(
      'post',
      '/platform/mfa/disable',
      signed({ mfaEnabled: true, mfaVerified: true })
    )

    expectAuthError(res, 'auth.forbidden')
  })

  // Scenario: a blocked administrator holds a token that is still valid. Expected: the status code,
  // on the next request. Why: `platform.checkStatus` reads the stored status on every request.
  it('refuses a suspended administrator at once', async () => {
    const login = await request(boot.app.getHttpServer())
      .post('/platform/login')
      .send({ email: EMAIL, password: PASSWORD })
    await boot.platformRepo.updateStatus(ID, 'SUSPENDED')

    const me = await call(
      'get',
      '/platform/me',
      (login.body as { accessToken: string }).accessToken
    )

    expectAuthError(me, 'auth.account_suspended')
  })
})
