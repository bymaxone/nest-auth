/**
 * @fileoverview Proves a role change ends the old access tokens of that one account, keeps its refresh
 * session, and stamps the new role on the next refresh.
 *
 * The role is changed the way the administrative action does it: the directory row is rewritten, then
 * `AccountStatusService.invalidateAccessTokens` advances the token epoch.
 *
 * @layer Test
 */

import request from 'supertest'

import { PasswordService } from '../../src/server/services/password.service'
import { AccountStatusService } from '../../src/server/services/account-status.service'
import { bootstrapTestApp } from './setup'
import type { BootstrappedTestApp } from './setup'

const PASSWORD = 'RoleEpoch123!-xyz'

interface Account {
  accessToken: string
  refreshToken: string
  userId: string
  tenantId: string
}

function roleOf(accessToken: string): unknown {
  const payload = accessToken.split('.')[1] ?? ''
  return (JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as { role?: string }).role
}

describe('role change and the token epoch (E2E)', () => {
  let boot: BootstrappedTestApp
  let sequence = 0

  beforeEach(async () => {
    boot = await bootstrapTestApp({ sessions: { enabled: true } })
  })
  afterEach(async () => {
    jest.restoreAllMocks()
    await boot.app.close()
  })

  async function register(tenantId: string): Promise<Account> {
    sequence += 1
    const res = await request(boot.app.getHttpServer())
      .post('/register')
      .send({ email: `epoch-${sequence}@example.com`, password: PASSWORD, name: 'Epoch', tenantId })
      .expect(201)
    const body = res.body as { accessToken: string; refreshToken: string; user: { id: string } }
    return { ...body, userId: body.user.id, tenantId }
  }

  const me = (token: string) =>
    request(boot.app.getHttpServer()).get('/me').set('Authorization', `Bearer ${token}`)

  /** Rewrites the stored role the way the directory port would, so a refresh reads it back. */
  function storeRole(account: Account, role: string): void {
    const find = boot.repo.findById.bind(boot.repo)
    jest.spyOn(boot.repo, 'findById').mockImplementation(async (params) => {
      const row = await find(params)
      return row !== null && row.id === account.userId ? { ...row, role } : row
    })
  }

  it('answers 401 to the old access token, keeps the refresh session and stamps the new role', async () => {
    const account = await register('tenant-1')
    await me(account.accessToken).expect(200)

    storeRole(account, 'ADMIN')
    await boot.app
      .get(AccountStatusService)
      .invalidateAccessTokens({ userId: account.userId, tenantId: account.tenantId })

    await me(account.accessToken).expect(401)
    const refreshed = await request(boot.app.getHttpServer())
      .post('/refresh')
      .send({ refreshToken: account.refreshToken })
      .expect(200)
    const next = (refreshed.body as { accessToken: string }).accessToken
    expect(roleOf(next)).toBe('ADMIN')
    await me(next).expect(200)
  })

  it('leaves the same-tenant neighbour and another tenant account untouched', async () => {
    const target = await register('tenant-1')
    const neighbour = await register('tenant-1')
    const stranger = await register('tenant-2')

    await boot.app
      .get(AccountStatusService)
      .invalidateAccessTokens({ userId: target.userId, tenantId: target.tenantId })

    await me(target.accessToken).expect(401)
    await me(neighbour.accessToken).expect(200)
    await me(stranger.accessToken).expect(200)
  })

  it('does not reach an account of another tenant that shares the user id', async () => {
    const stranger = await register('tenant-2')

    await boot.app
      .get(AccountStatusService)
      .invalidateAccessTokens({ userId: stranger.userId, tenantId: 'tenant-1' })

    await me(stranger.accessToken).expect(200)
  })

  it('leaves a platform token alone', async () => {
    await boot.app.close()
    boot = await bootstrapTestApp(
      { sessions: { enabled: true }, platform: { enabled: true } },
      { controllers: { auth: true, platform: true } }
    )
    boot.platformRepo.seed({
      id: 'platform-epoch',
      email: 'epoch-admin@example.com',
      name: 'Epoch Admin',
      passwordHash: await boot.app.get(PasswordService).hash(PASSWORD),
      role: 'SUPER_ADMIN',
      status: 'active',
      mfaEnabled: false,
      createdAt: new Date(),
      updatedAt: new Date(),
      lastLoginAt: null
    })
    const login = await request(boot.app.getHttpServer())
      .post('/platform/login')
      .send({ email: 'epoch-admin@example.com', password: PASSWORD })
      .expect(200)
    const token = (login.body as { accessToken: string }).accessToken

    await boot.app
      .get(AccountStatusService)
      .invalidateAccessTokens({ userId: 'platform-epoch', tenantId: 'tenant-1' })

    await request(boot.app.getHttpServer())
      .get('/platform/me')
      .set('Authorization', `Bearer ${token}`)
      .expect(200)
  })
})
