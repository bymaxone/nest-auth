/**
 * @fileoverview Proves `PlatformAuthService.invalidatePlatformAccessTokens` through the real guard, the real
 * Redis epoch and the real refresh route: the access token held before the call answers 401, the refresh
 * session survives, and the next refresh signs the role the row holds by then.
 *
 * @layer Test
 */

import request from 'supertest'

import { PasswordService } from '../../src/server/services/password.service'
import { PlatformAuthService } from '../../src/server/services/platform-auth.service'
import { bootstrapTestApp } from './setup'

const EMAIL = 'admin@platform.test'
const PASSWORD = 'PlatformPass123!'
const ID = 'platform-admin-1'

/** The `role` claim of a JWT, read without verifying it: the guard has already done that. */
function roleOf(token: string): unknown {
  const payload = token.split('.')[1] ?? ''
  return (JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as { role: unknown }).role
}

type Boot = Awaited<ReturnType<typeof bootstrapTestApp>>

/** Boots the app with the platform plane and a seeded super administrator. */
async function bootWithAdmin(): Promise<Boot> {
  const boot = await bootstrapTestApp(
    { platform: { enabled: true } },
    { controllers: { auth: true, platform: true } }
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
  return boot
}

/** Moves the stored role to SUPPORT, as a role change would, then ends the access tokens. */
async function demoteAndInvalidate(boot: Boot): Promise<void> {
  const held = boot.platformRepo.users.get(ID)
  if (held === undefined) throw new Error('row missing')
  boot.platformRepo.users.set(ID, { ...held, role: 'SUPPORT' })
  await boot.app.get(PlatformAuthService).invalidatePlatformAccessTokens(ID)
}

describe('platform access-token invalidation (E2E)', () => {
  it('ends the access token, keeps the session and re-stamps the role on the next refresh', async () => {
    const boot = await bootWithAdmin()
    try {
      const http = boot.app.getHttpServer()
      const login = await request(http)
        .post('/platform/login')
        .send({ email: EMAIL, password: PASSWORD })
      const { accessToken, refreshToken } = login.body as {
        accessToken: string
        refreshToken: string
      }
      await request(http)
        .get('/platform/me')
        .set('Authorization', `Bearer ${accessToken}`)
        .expect(200)
      expect(roleOf(accessToken)).toBe('SUPER_ADMIN')

      await demoteAndInvalidate(boot)

      await request(http)
        .get('/platform/me')
        .set('Authorization', `Bearer ${accessToken}`)
        .expect(401)
      const refreshed = await request(http)
        .post('/platform/refresh')
        .send({ refreshToken })
        .expect(200)
      const next = (refreshed.body as { accessToken: string }).accessToken
      expect(roleOf(next)).toBe('SUPPORT')
      await request(http).get('/platform/me').set('Authorization', `Bearer ${next}`).expect(200)
    } finally {
      await boot.app.close()
    }
  })
})
