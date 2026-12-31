/**
 * @fileoverview Proves an administrator ends one session of an account by the `id` `getUser` reports: that
 * session's refresh token stops working and the account's other session keeps working, through the real
 * module and the real session service over an in-memory Redis (`ioredis-mock`), not a live server.
 *
 * @layer Test
 */

import { createHash } from 'node:crypto'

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

const PASSWORD = 'AdminRevokeId1!-xyz'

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
async function bootApp(
  repo: MockUserRepository,
  sessionsEnabled = true
): Promise<INestApplication> {
  const auth = BymaxAuthModule.registerAsync({
    useFactory: () => ({
      jwt: { secret: JWT_SECRET },
      roles: { hierarchy: { ADMIN: ['MEMBER'], MEMBER: [] } },
      tokenDelivery: 'bearer',
      sessions: { enabled: sessionsEnabled },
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

const PLATFORM = { plane: 'platform', userId: 'p1', role: 'SUPER' } as const

describe('administrative revocation of one session by its id (E2E)', () => {
  it("ends the session getUser names and leaves the account's other session working", async () => {
    const repo = createMockUserRepository()
    const app = await bootApp(repo)
    try {
      const http = app.getHttpServer()
      const email = 'target@example.com'
      const registered = await request(http)
        .post('/register')
        .send({ email, password: PASSWORD, name: 'Target', tenantId: 't1' })
        .expect(201)
      const first = registered.body as { refreshToken: string; user: { id: string } }
      const login = await request(http)
        .post('/login')
        .send({ email, password: PASSWORD, tenantId: 't1' })
        .expect(200)
      const second = login.body as { accessToken: string; refreshToken: string }

      const admin = app.get(AuthAccountAdminService, { strict: false })
      const ref = { tenantId: 't1', userId: first.user.id }
      const detail = await admin.getUser(ref, PLATFORM)
      const ids = (detail.sessions ?? []).map((s) => s.id)
      const firstHash = createHash('sha256').update(first.refreshToken).digest('hex')
      expect(ids).toHaveLength(2)
      expect(ids).toContain(firstHash.slice(0, 8))

      await admin.revokeUserSession(ref, PLATFORM, { sessionId: firstHash.slice(0, 8) })

      await request(http).post('/refresh').send({ refreshToken: first.refreshToken }).expect(401)
      await request(http).post('/refresh').send({ refreshToken: second.refreshToken }).expect(200)
      const after = await admin.getUser(ref, PLATFORM)
      expect((after.sessions ?? []).map((s) => s.id)).not.toContain(firstHash.slice(0, 8))
    } finally {
      await app.close()
    }
  })

  it('answers 404 for an id the session held before it refreshed, and ends it by the new id', async () => {
    const repo = createMockUserRepository()
    const app = await bootApp(repo)
    try {
      const http = app.getHttpServer()
      const registered = await request(http)
        .post('/register')
        .send({ email: 'target@example.com', password: PASSWORD, name: 'Target', tenantId: 't1' })
        .expect(201)
      const first = registered.body as { refreshToken: string; user: { id: string } }
      const admin = app.get(AuthAccountAdminService, { strict: false })
      const ref = { tenantId: 't1', userId: first.user.id }
      const oldId = createHash('sha256').update(first.refreshToken).digest('hex').slice(0, 8)
      expect(((await admin.getUser(ref, PLATFORM)).sessions ?? []).map((s) => s.id)).toEqual([
        oldId
      ])

      const refreshed = await request(http)
        .post('/refresh')
        .send({ refreshToken: first.refreshToken })
        .expect(200)
      const rotated = refreshed.body as { refreshToken: string }
      const newId = createHash('sha256').update(rotated.refreshToken).digest('hex').slice(0, 8)
      expect(newId).not.toBe(oldId)

      await expect(
        admin.revokeUserSession(ref, PLATFORM, { sessionId: oldId })
      ).rejects.toMatchObject({
        response: { error: { code: 'auth.session_not_found' } }
      })
      expect(((await admin.getUser(ref, PLATFORM)).sessions ?? []).map((s) => s.id)).toEqual([
        newId
      ])
      await admin.revokeUserSession(ref, PLATFORM, { sessionId: newId })
      await request(http).post('/refresh').send({ refreshToken: rotated.refreshToken }).expect(401)
    } finally {
      await app.close()
    }
  })

  it('answers 404 for the id of a live session when sessions are disabled', async () => {
    const repo = createMockUserRepository()
    const app = await bootApp(repo, false)
    try {
      const http = app.getHttpServer()
      const registered = await request(http)
        .post('/register')
        .send({ email: 'target@example.com', password: PASSWORD, name: 'Target', tenantId: 't1' })
        .expect(201)
      const first = registered.body as { refreshToken: string; user: { id: string } }
      const admin = app.get(AuthAccountAdminService, { strict: false })
      const ref = { tenantId: 't1', userId: first.user.id }
      const id = createHash('sha256').update(first.refreshToken).digest('hex').slice(0, 8)

      await expect(admin.revokeUserSession(ref, PLATFORM, { sessionId: id })).rejects.toMatchObject(
        {
          response: { error: { code: 'auth.session_not_found' } }
        }
      )
      await request(http).post('/refresh').send({ refreshToken: first.refreshToken }).expect(200)
    } finally {
      await app.close()
    }
  })
})
