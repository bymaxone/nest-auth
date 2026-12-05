/**
 * @fileoverview Invitation accept: the invited account is created, then a revocation of that
 * account lands before its session is issued.
 *
 * @layer Test
 */
import request from 'supertest'

import type { InviteData } from '../../src/server/interfaces/email-provider.interface'
import { AuthService } from '../../src/server/services/auth.service'
import { TokenManagerService } from '../../src/server/services/token-manager.service'
import { bootstrapTestApp } from './setup'
import type { BootstrappedTestApp } from './setup'

const TENANT = 'tenant-1'

describe('invitation accept vs a revocation landing mid-accept (E2E)', () => {
  let boot: BootstrappedTestApp
  beforeEach(async () => {
    boot = await bootstrapTestApp(
      { invitations: { enabled: true, tokenTtlSeconds: 3600 } },
      {
        controllers: {
          auth: true,
          mfa: true,
          passwordReset: true,
          sessions: true,
          invitations: true
        }
      }
    )
  })
  afterEach(async () => {
    await boot.app.close()
  })
  const srv = () => boot.app.getHttpServer()

  async function invite(): Promise<string> {
    let token = ''
    Object.assign(boot.email, {
      sendInvitation: async (_t: string, _to: string, d: InviteData) => {
        token = d.inviteToken
      }
    })
    await request(srv()).post('/register').send({
      email: 'admin@example.com',
      password: 'AdminSecret123!',
      name: 'Admin',
      tenantId: TENANT
    })
    for (const u of boot.repo.users.values()) {
      if (u.email === 'admin@example.com') boot.repo.users.set(u.id, { ...u, role: 'ADMIN' })
    }
    const login = await request(srv())
      .post('/login')
      .send({ email: 'admin@example.com', password: 'AdminSecret123!', tenantId: TENANT })
    await request(srv())
      .post('/invitations')
      .set('Authorization', `Bearer ${(login.body as { accessToken: string }).accessToken}`)
      .send({ email: 'invitee@example.com', role: 'MEMBER' })
      .expect(204)
    for (let i = 0; i < 400 && token === ''; i++) await new Promise((r) => setTimeout(r, 10))
    return token
  }

  // Scenario: every session of the invited account is revoked after the account exists and before
  // accept issues its first session. Expected: accept is refused and no token is usable. Why: the
  // session is written under the epoch read before the revocation, so the write is refused.
  it('leaves no usable session when a revocation lands before the first session is issued', async () => {
    const token = await invite()
    const tokens = boot.app.get(TokenManagerService)
    const issue = tokens.issueTokens.bind(tokens)
    jest.spyOn(tokens, 'issueTokens').mockImplementationOnce(async (...a) => {
      await boot.app.get(AuthService).revokeAllSessions({ userId: a[0].id, tenantId: TENANT })
      return issue(...a)
    })
    const res = await request(srv())
      .post('/invitations/accept')
      .send({ token, name: 'Invitee', password: 'StrongPass123!-xyz' })
    const t = (res.body as { accessToken?: string }).accessToken ?? ''
    const me = await request(srv()).get('/me').set('Authorization', `Bearer ${t}`)
    expect({ accept: res.status, me: me.status }).toEqual({ accept: 400, me: 401 })
  })
})
