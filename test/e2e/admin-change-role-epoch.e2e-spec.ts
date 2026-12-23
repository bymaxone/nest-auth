/**
 * @fileoverview Proves an administrative role change ends the access token the target holds: the token is
 * accepted before the change and answers 401 after it, through the real guard and the real module.
 *
 * @layer Test
 */

import type { INestApplication } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import request from 'supertest'

import {
  BYMAX_AUTH_EMAIL_PROVIDER,
  BYMAX_AUTH_HOOKS,
  BYMAX_AUTH_REDIS_CLIENT,
  BYMAX_AUTH_USER_DIRECTORY_REPOSITORY,
  BYMAX_AUTH_USER_REPOSITORY
} from '../../src/server/bymax-auth.constants'
import { BymaxAuthModule } from '../../src/server/bymax-auth.module'
import { NoOpAuthHooks } from '../../src/server/hooks/no-op-auth.hooks'
import type { IUserDirectoryRepository } from '../../src/server/interfaces/user-directory-repository.interface'
import { AuthAccountAdminService } from '../../src/admin/account-admin.service'
import { BymaxAuthAdminModule } from '../../src/admin/bymax-auth-admin.module'
import {
  JWT_SECRET,
  createMockEmailProvider,
  createMockRedis,
  createMockUserRepository,
  type MockUserRepository
} from './setup'

const PASSWORD = 'AdminRoleEpoch1!-xyz'

/** The slice of the directory port `changeUserRole` requires and writes through, over the repository the guard reads. */
function directoryOver(repo: MockUserRepository): IUserDirectoryRepository {
  return {
    list: () => Promise.resolve({ items: [], nextCursor: null }),
    count: () =>
      Promise.resolve({ total: 0, byStatus: {}, byRole: {}, emailUnverified: 0, mfaEnabled: 0 }),
    updateRole: (params) => {
      const row = repo.users.get(params.userId)
      if (row === undefined || row.tenantId !== params.tenantId) return Promise.resolve('not_found')
      if (row.role !== params.expectedRole || row.status !== params.expectedStatus) {
        return Promise.resolve('role_changed')
      }
      repo.users.set(row.id, { ...row, role: params.role })
      return Promise.resolve('ok')
    },
    updateStatusGuarded: () => Promise.resolve('not_found')
  }
}

/** Boots the real authentication and admin modules over the one repository the guard and the directory both read. */
async function bootApp(repo: MockUserRepository): Promise<INestApplication> {
  const auth = BymaxAuthModule.registerAsync({
    useFactory: () => ({
      jwt: { secret: JWT_SECRET },
      roles: { hierarchy: { ADMIN: ['MEMBER'], MEMBER: [] } },
      tokenDelivery: 'bearer',
      emailVerification: { required: false },
      environment: 'test',
      secureCookies: false,
      rateLimit: { enabled: false }
    }),
    controllers: { auth: true },
    extraProviders: [
      { provide: BYMAX_AUTH_USER_REPOSITORY, useValue: repo },
      { provide: BYMAX_AUTH_USER_DIRECTORY_REPOSITORY, useValue: directoryOver(repo) },
      { provide: BYMAX_AUTH_EMAIL_PROVIDER, useValue: createMockEmailProvider() },
      { provide: BYMAX_AUTH_REDIS_CLIENT, useValue: createMockRedis() },
      {
        provide: BYMAX_AUTH_HOOKS,
        useValue: Object.assign(new NoOpAuthHooks(), { onAdminAction: () => undefined })
      }
    ]
  })
  const moduleRef = await Test.createTestingModule({
    imports: [auth, BymaxAuthAdminModule.forRoot({ auth })]
  })
    .setLogger({
      log: () => undefined,
      error: () => undefined,
      warn: () => undefined,
      debug: () => undefined,
      verbose: () => undefined
    })
    .compile()
  const app = moduleRef.createNestApplication()
  await app.init()
  return app
}

describe('administrative role change and the token epoch (E2E)', () => {
  it('answers 401 to an access token the target held before the change', async () => {
    const repo = createMockUserRepository()
    const app = await bootApp(repo)
    try {
      const http = app.getHttpServer()
      const registered = await request(http)
        .post('/register')
        .send({ email: 'target@example.com', password: PASSWORD, name: 'Target', tenantId: 't1' })
        .expect(201)
      const { accessToken, user } = registered.body as { accessToken: string; user: { id: string } }
      await request(http).get('/me').set('Authorization', `Bearer ${accessToken}`).expect(200)

      await app
        .get(AuthAccountAdminService, { strict: false })
        .changeUserRole(
          { tenantId: 't1', userId: user.id },
          { plane: 'platform', userId: 'p1', role: 'SUPER' },
          { role: 'ADMIN' }
        )

      expect(repo.users.get(user.id)?.role).toBe('ADMIN')
      await request(http).get('/me').set('Authorization', `Bearer ${accessToken}`).expect(401)
    } finally {
      await app.close()
    }
  })
})
