/**
 * End-to-end coverage of `AuthAdminService.createUser` beside a real `BymaxAuthModule`.
 *
 * The unit specs prove each piece; this one proves the pieces meet: the account the admin service
 * creates signs in through the library's own route, no session or token is issued by the creation,
 * the registration hooks run, the role is the one asked for, and a trail that cannot record the call
 * leaves no account behind.
 */

import type { INestApplication } from '@nestjs/common'
import type { Redis } from 'ioredis'
import { Test } from '@nestjs/testing'
import request from 'supertest'

import { AuthAdminService, BymaxAuthAdminModule } from '../../src/admin'
import {
  BYMAX_AUTH_EMAIL_PROVIDER,
  BYMAX_AUTH_HOOKS,
  BYMAX_AUTH_PLATFORM_USER_REPOSITORY,
  BYMAX_AUTH_REDIS_CLIENT,
  BYMAX_AUTH_USER_REPOSITORY
} from '../../src/server/bymax-auth.constants'
import { BymaxAuthModule } from '../../src/server/bymax-auth.module'
import type { AdminAuditEvent } from '../../src/server/interfaces/admin-audit.interface'
import type { IAuthHooks } from '../../src/server/interfaces/auth-hooks.interface'
import { SessionService } from '../../src/server/services/session.service'
import {
  JWT_SECRET,
  applyTestMiddleware,
  createMockEmailProvider,
  createMockPlatformUserRepository,
  createMockRedis,
  createMockUserRepository
} from './setup'
import { initAndListen } from '../support/init-and-listen'

const SYSTEM = { system: true, name: 'e2e-seed' } as const
const TENANT_ADMIN = {
  plane: 'dashboard',
  userId: 'a1',
  role: 'ADMIN',
  tenantId: 'tenant-1'
} as const
const PASSWORD = 'AdminMade-Pass-123!x'

interface Fixture {
  app: INestApplication
  admin: AuthAdminService
  repo: ReturnType<typeof createMockUserRepository>
  events: AdminAuditEvent[]
  hooks: string[]
}

function makeHooks(
  audit: 'works' | 'fails' | 'absent',
  events: AdminAuditEvent[],
  hooks: string[]
): IAuthHooks {
  return {
    beforeRegister: async () => {
      hooks.push('beforeRegister')
      return { allowed: true }
    },
    afterRegister: async () => {
      hooks.push('afterRegister')
    },
    ...(audit === 'absent'
      ? {}
      : {
          onAdminAction: async (event: AdminAuditEvent) => {
            if (audit === 'fails') throw new Error('trail down')
            events.push(event)
          }
        })
  }
}

async function bootstrap(opts: { audit: 'works' | 'fails' | 'absent' }): Promise<Fixture> {
  const repo = createMockUserRepository()
  const events: AdminAuditEvent[] = []
  const hooks: string[] = []
  const hookObject = makeHooks(opts.audit, events, hooks)
  const auth = BymaxAuthModule.registerAsync({
    useFactory: () => ({
      jwt: { secret: JWT_SECRET },
      roles: { hierarchy: { BOSS: ['ADMIN', 'MEMBER'], ADMIN: ['MEMBER'], MEMBER: [] } },
      tokenDelivery: 'bearer',
      sessions: { enabled: true },
      rateLimit: { enabled: false },
      environment: 'test',
      secureCookies: false
    }),
    extraProviders: [
      { provide: BYMAX_AUTH_USER_REPOSITORY, useValue: repo },
      {
        provide: BYMAX_AUTH_PLATFORM_USER_REPOSITORY,
        useValue: createMockPlatformUserRepository()
      },
      { provide: BYMAX_AUTH_EMAIL_PROVIDER, useValue: createMockEmailProvider() },
      { provide: BYMAX_AUTH_REDIS_CLIENT, useValue: createMockRedis() },
      { provide: BYMAX_AUTH_HOOKS, useValue: hookObject }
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
  applyTestMiddleware(app)
  await initAndListen(app)
  return { app, admin: moduleRef.get(AuthAdminService), repo, events, hooks }
}

describe('AuthAdminService.createUser (E2E)', () => {
  describe('with a working audit trail', () => {
    let fixture: Fixture

    beforeAll(async () => {
      fixture = await bootstrap({ audit: 'works' })
    })

    afterAll(async () => {
      await fixture?.app.close()
    })

    // Scenario: an account created by the system caller, with a password and a role. Expected: it signs
    // in through the library's route; creating it issued nothing; the role is the one asked for; the
    // registration hooks and the audit pair ran.
    it('creates an account that signs in, with the role asked for, and issues no session', async () => {
      const created = await fixture.admin.createUser(
        {
          email: 'Made.By.Admin@Example.com',
          name: 'Made By Admin',
          password: PASSWORD,
          role: 'ADMIN',
          emailVerified: true
        },
        SYSTEM,
        'tenant-1'
      )
      await new Promise<void>((r) => setTimeout(r, 50))

      expect(created.user).toMatchObject({ email: 'made.by.admin@example.com', role: 'ADMIN' })
      expect(created).not.toHaveProperty('accessToken')
      expect(created).not.toHaveProperty('rawRefreshToken')
      expect(created.user).not.toHaveProperty('passwordHash')
      expect(fixture.hooks).toEqual(['beforeRegister', 'afterRegister'])
      expect(fixture.events.map((e) => e.outcome)).toEqual(['requested', 'succeeded'])

      // The invariant, read from the store and not from the return value: the account has no session, and
      // no refresh-token record exists, whichever path would have opened one.
      const sessions = await fixture.app
        .get(SessionService)
        .listSessions({ userId: created.user.id, tenantId: 'tenant-1' })
      expect(sessions).toEqual([])
      expect(await fixture.app.get<Redis>(BYMAX_AUTH_REDIS_CLIENT).keys('*rt:*')).toEqual([])

      const login = await request(fixture.app.getHttpServer())
        .post('/login')
        .send({ email: 'made.by.admin@example.com', password: PASSWORD, tenantId: 'tenant-1' })
      expect(login.status).toBe(200)
      expect((login.body as { user: { role: string } }).user.role).toBe('ADMIN')
    })

    // Scenario: an account created with no password. Expected: it exists, and no password signs in to it.
    it('creates an account with no password that cannot sign in with one', async () => {
      await fixture.admin.createUser(
        { email: 'nopass@example.com', name: 'No Password' },
        SYSTEM,
        'tenant-1'
      )

      const login = await request(fixture.app.getHttpServer())
        .post('/login')
        .send({ email: 'nopass@example.com', password: PASSWORD, tenantId: 'tenant-1' })

      expect(login.status).toBe(401)
    })

    // Scenario: a password the registration refuses (7 characters, under the DTO floor, and 14, under the
    // default policy of 15). Expected: createUser refuses it exactly as POST /register does, and no
    // account is left behind, so the same address is still free for a good password.
    it.each([7, 14])(
      'refuses a password of %i characters as the registration does, and creates nothing',
      async (length) => {
        const fields = { email: `short${String(length)}@example.com`, name: 'Short Pass' }
        const registered = await request(fixture.app.getHttpServer())
          .post('/register')
          .send({ ...fields, password: 'p'.repeat(length), tenantId: 'tenant-1' })

        await expect(
          fixture.admin.createUser({ ...fields, password: 'p'.repeat(length) }, SYSTEM, 'tenant-1')
        ).rejects.toMatchObject({ status: registered.status })
        expect(registered.status).toBe(400)

        const kept = await fixture.admin.createUser(
          { ...fields, password: PASSWORD },
          SYSTEM,
          'tenant-1'
        )
        expect(kept.user.email).toBe(fields.email)
      }
    )

    // Scenario: a dashboard administrator (ADMIN) names a role. Expected: their own role is accepted, one
    // above is refused 403 and an unknown one 400, with no account created for either refusal.
    it.each([
      ['their own role', 'ADMIN', 201],
      ['a role one above theirs', 'BOSS', 403],
      ['a role the hierarchy does not name', 'OWNER', 400]
    ])('holds a dashboard administrator naming %s', async (_name, role, status) => {
      const email = `ceiling-${role.toLowerCase()}@example.com`
      const call = fixture.admin.createUser(
        { email, name: 'Ceiling', role },
        TENANT_ADMIN,
        'tenant-1'
      )

      if (status === 201) {
        await expect(call).resolves.toMatchObject({ user: { role } })
      } else {
        await expect(call).rejects.toMatchObject({ status })
        await expect(
          fixture.admin.createUser({ email, name: 'Ceiling', role: 'MEMBER' }, SYSTEM, 'tenant-1')
        ).resolves.toMatchObject({ user: { email } })
      }
    })

    // Scenario: a role the hierarchy does not name, and a taken address. Expected: refused with no account.
    it('refuses an unknown role and a taken address', async () => {
      await expect(
        fixture.admin.createUser(
          { email: 'r@example.com', name: 'Rolely', role: 'OWNER' },
          SYSTEM,
          'tenant-1'
        )
      ).rejects.toMatchObject({ status: 400 })
      await expect(
        fixture.admin.createUser({ email: 'nopass@example.com', name: 'Again' }, SYSTEM, 'tenant-1')
      ).rejects.toMatchObject({ status: 409 })
    })
  })

  describe.each([
    ['fails', 503],
    ['absent', 503]
  ] as const)('with a trail that %s', (audit, status) => {
    // Scenario: the trail cannot record `requested`. Expected: 503 and no account anywhere.
    it('answers 503 and creates nothing', async () => {
      const fixture = await bootstrap({ audit })
      try {
        await expect(
          fixture.admin.createUser(
            { email: 'ghost@example.com', name: 'Ghost User', password: PASSWORD },
            SYSTEM,
            'tenant-1'
          )
        ).rejects.toMatchObject({ status })

        expect(fixture.hooks).toEqual([])
        expect(
          await fixture.repo.findByEmail({ email: 'ghost@example.com', tenantId: 'tenant-1' })
        ).toBeNull()
      } finally {
        await fixture.app.close()
      }
    })
  })
})
