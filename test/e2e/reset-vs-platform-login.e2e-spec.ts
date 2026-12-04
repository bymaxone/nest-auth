/**
 * @fileoverview Platform login: every session of the admin is revoked between the account read and
 * the token issue.
 *
 * @layer Test
 */
import request from 'supertest'

import { PlatformAuthService } from '../../src/server/services/platform-auth.service'
import { PasswordService } from '../../src/server/services/password.service'
import { TokenManagerService } from '../../src/server/services/token-manager.service'
import { bootstrapTestApp } from './setup'
import type { BootstrappedTestApp } from './setup'

const EMAIL = 'admin@platform.test'
const PASSWORD = 'PlatformPass123!'
const ADMIN_ID = 'platform-admin-1'

describe('platform login vs a reset landing mid-login (E2E)', () => {
  let boot: BootstrappedTestApp

  beforeEach(async () => {
    boot = await bootstrapTestApp(
      { platform: { enabled: true } },
      {
        controllers: { auth: true, mfa: true, passwordReset: true, sessions: true, platform: true }
      }
    )
    const hash = await boot.app.get(PasswordService).hash(PASSWORD)
    boot.platformRepo.seed({
      id: ADMIN_ID,
      email: EMAIL,
      name: 'Admin',
      passwordHash: hash,
      role: 'SUPER_ADMIN',
      status: 'active',
      mfaEnabled: false,
      createdAt: new Date(),
      updatedAt: new Date(),
      lastLoginAt: null
    })
  })

  afterEach(async () => {
    await boot.app.close()
  })

  function beforeIssue(act: () => Promise<void>): void {
    const tokens = boot.app.get(TokenManagerService)
    const issue = tokens.issuePlatformTokens.bind(tokens)
    jest.spyOn(tokens, 'issuePlatformTokens').mockImplementationOnce(async (...args) => {
      await act()
      return issue(...args)
    })
  }

  const login = (): request.Test =>
    request(boot.app.getHttpServer())
      .post('/platform/login')
      .send({ email: EMAIL, password: PASSWORD })
  const me = (t: string): request.Test =>
    request(boot.app.getHttpServer()).get('/platform/me').set('Authorization', `Bearer ${t}`)

  // Scenario: all platform sessions are revoked after the login read the account and before it
  // issues tokens. Expected: no access or refresh token from that login is usable. Why: the
  // session write carries the epoch read first, and the revocation advanced it.
  it('leaves no usable session when a revocation lands before the tokens are issued', async () => {
    beforeIssue(() => boot.app.get(PlatformAuthService).revokeAllPlatformSessions(ADMIN_ID))
    const res = await login()
    const t = (res.body as { accessToken?: string }).accessToken ?? ''
    const refresh = (res.body as { refreshToken?: string }).refreshToken ?? ''
    const meRes = await me(t)
    const rf = await request(boot.app.getHttpServer())
      .post('/platform/refresh')
      .send({ refreshToken: refresh })
    expect({ login: res.status, me: meRes.status, refresh: rf.status }).toEqual({
      login: 401,
      me: 401,
      refresh: 400
    })
  })
})
