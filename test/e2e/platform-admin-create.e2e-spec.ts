/**
 * @fileoverview Creating a platform administrator through the service, on the real modules: a taken
 * address changes nothing, two concurrent creates leave one row, the new account is active without a
 * second factor, a session refreshed under `'required'` stays enrolment-only, and a repository without
 * the optional methods still signs administrators in.
 *
 * @layer Test
 */

import type { INestApplication } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import request from 'supertest'

import {
  BYMAX_AUTH_EMAIL_PROVIDER,
  BYMAX_AUTH_HOOKS,
  BYMAX_AUTH_PLATFORM_USER_REPOSITORY,
  BYMAX_AUTH_REDIS_CLIENT,
  BYMAX_AUTH_USER_REPOSITORY
} from '../../src/server/bymax-auth.constants'
import { BymaxAuthModule } from '../../src/server/bymax-auth.module'
import { AUTH_ERROR_CODES } from '../../src/server/errors/auth-error-codes'
import { AuthException } from '../../src/server/errors/auth-exception'
import { NoOpAuthHooks } from '../../src/server/hooks/no-op-auth.hooks'
import type { IPlatformUserRepository } from '../../src/server/interfaces/platform-user-repository.interface'
import { PasswordService } from '../../src/server/services/password.service'
import { PlatformAdminService } from '../../src/admin/platform-admin.service'
import { BymaxAuthAdminModule } from '../../src/admin/bymax-auth-admin.module'
import { createInMemoryPlatformUserStore } from '../../src/testing/in-memory-platform-user-store'
import {
  JWT_SECRET,
  MFA_ENCRYPTION_KEY,
  createMockEmailProvider,
  createMockPlatformUserRepository,
  createMockRedis,
  createMockUserRepository,
  expectAuthError
} from './setup'

const FIRST = 'First-Password-0001!'
const SECOND = 'Second-Password-0002!'
const SYSTEM = { system: true, name: 'cli:create-platform-admin' } as const
const EMAIL = 'ops@platform.test'

/** The store the host binds: every optional method of the port, and a taken address refused as the library does. */
const newStore = () =>
  createInMemoryPlatformUserStore({
    emailTaken: () => new AuthException(AUTH_ERROR_CODES.EMAIL_ALREADY_EXISTS)
  })

/** Boots the real authentication and admin modules over `repository`, with an audit hook and the given MFA policy. */
async function boot(
  repository: IPlatformUserRepository,
  mfa: 'optional' | 'required' = 'optional'
): Promise<INestApplication> {
  const auth = BymaxAuthModule.registerAsync({
    useFactory: () => ({
      jwt: { secret: JWT_SECRET },
      roles: { hierarchy: { MEMBER: [] }, platformHierarchy: { SUPER: ['SUPPORT'], SUPPORT: [] } },
      platform: { enabled: true, mfa },
      tokenDelivery: 'bearer',
      sessions: { enabled: true },
      mfa: { encryptionKey: MFA_ENCRYPTION_KEY, issuer: 'TestApp' },
      environment: 'test',
      secureCookies: false,
      rateLimit: { enabled: false }
    }),
    controllers: { auth: true, mfa: true, passwordReset: true, sessions: true, platform: true },
    extraProviders: [
      { provide: BYMAX_AUTH_USER_REPOSITORY, useValue: createMockUserRepository() },
      { provide: BYMAX_AUTH_PLATFORM_USER_REPOSITORY, useValue: repository },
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

/** Signs an administrator in over HTTP and answers the response. */
const login = (app: INestApplication, password: string): request.Test =>
  request(app.getHttpServer()).post('/platform/login').send({ email: EMAIL, password })

describe('createAdministrator on the real modules (E2E)', () => {
  let app: INestApplication
  let store: ReturnType<typeof newStore>

  beforeEach(async () => {
    store = newStore()
    app = await boot(store)
  })

  afterEach(async () => {
    await app.close()
  })

  const service = (): PlatformAdminService => app.get(PlatformAdminService, { strict: false })
  const input = { email: EMAIL, name: 'Ops One', password: FIRST, role: 'SUPER' }

  // Scenario: the account is created. Expected: it is active and has no second factor. Why: the
  // issue's first behaviour; enrolment is the administrator's own step, never the creator's.
  it('stores the account active, without a second factor', async () => {
    const created = await service().createAdministrator(input, SYSTEM)

    expect(created.created).toBe(true)
    expect(await store.findByEmail(EMAIL)).toMatchObject({ status: 'active', mfaEnabled: false })
  })

  // Scenario: a second create for the same address with another password, name and role. Expected:
  // `created: false`, the stored row untouched, and only the first password signs in. Why: a repeated
  // bootstrap run must never replace a credential.
  it('answers created:false for a taken address and keeps the first password', async () => {
    await service().createAdministrator(input, SYSTEM)
    const before = await store.findByEmail(EMAIL)

    const again = await service().createAdministrator(
      { email: EMAIL, name: 'Other Name', password: SECOND, role: 'SUPPORT' },
      SYSTEM
    )

    expect(again.created).toBe(false)
    expect(await store.findByEmail(EMAIL)).toEqual(before)
    await login(app, FIRST).expect(200)
    await login(app, SECOND).expect(401)
  })

  // Scenario: two creates for one address started together. Expected: both resolve, exactly one says
  // `created: true`, and the store holds one row. Why: the store arbitrates, not the caller's read.
  it('leaves one row and one winner when two creates race', async () => {
    const answers = await Promise.all([
      service().createAdministrator(input, SYSTEM),
      service().createAdministrator({ ...input, password: SECOND }, SYSTEM)
    ])

    expect(answers.filter((answer) => answer.created)).toHaveLength(1)
    expect((await store.count?.())?.total).toBe(1)
  })
})

describe("a session refreshed under platform.mfa 'required' (E2E)", () => {
  // Scenario: an unenrolled administrator signs in, refreshes, and calls a closed route and `me`.
  // Expected: the refreshed token is still enrolment-only, so the closed route answers 403
  // `auth.mfa_enrollment_required` and `me` is admitted. Why: refresh must not lift the policy.
  it('stays enrolment-only after the refresh', async () => {
    const store = newStore()
    const app = await boot(store, 'required')
    try {
      await app
        .get(PlatformAdminService, { strict: false })
        .createAdministrator(
          { email: EMAIL, name: 'Ops One', password: FIRST, role: 'SUPER' },
          SYSTEM
        )
      const signedIn = await login(app, FIRST).expect(200)
      const refreshed = await request(app.getHttpServer())
        .post('/platform/refresh')
        .send({ refreshToken: (signedIn.body as { refreshToken: string }).refreshToken })
        .expect(200)
      const bearer = `Bearer ${(refreshed.body as { accessToken: string }).accessToken}`

      expectAuthError(
        await request(app.getHttpServer()).post('/platform/ws-ticket').set('Authorization', bearer),
        'auth.mfa_enrollment_required'
      )
      await request(app.getHttpServer())
        .get('/platform/me')
        .set('Authorization', bearer)
        .expect(200)
    } finally {
      await app.close()
    }
  })
})

describe('a platform repository with none of the optional methods (E2E)', () => {
  /** The error body an `AuthException` carries. */
  const bodyOf = (error: unknown): unknown => (error as AuthException).getResponse()

  // Scenario: the host binds the six required methods only. Expected: the application boots, an
  // administrator signs in, management reports itself unconfigured, and a read and a write answer 501.
  // Why: sign-in must not depend on the management port.
  it('boots, signs in, and answers 501 where a method is missing', async () => {
    const bare = createMockPlatformUserRepository()
    const app = await boot(bare)
    try {
      bare.seed({
        id: 'p1',
        email: EMAIL,
        name: 'Ops One',
        passwordHash: await app.get(PasswordService).hash(FIRST),
        role: 'SUPER',
        status: 'active',
        mfaEnabled: false,
        createdAt: new Date(),
        updatedAt: new Date(),
        lastLoginAt: null
      })
      const service = app.get(PlatformAdminService, { strict: false })

      await login(app, FIRST).expect(200)
      expect(service.describeConfig().isManagementConfigured).toBe(false)
      for (const run of [
        () => service.countAdministrators(SYSTEM),
        () =>
          service.createAdministrator(
            { email: 'a@platform.test', name: 'Ab', password: FIRST, role: 'SUPER' },
            SYSTEM
          )
      ]) {
        const error = await run().then(
          () => undefined,
          (thrown: unknown) => thrown
        )
        expect((error as AuthException).getStatus()).toBe(501)
        expect(bodyOf(error)).toMatchObject({
          error: { code: AUTH_ERROR_CODES.FEATURE_NOT_CONFIGURED }
        })
      }
    } finally {
      await app.close()
    }
  })
})
