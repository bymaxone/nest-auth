/**
 * @fileoverview The first administrator created from a standalone context: no HTTP adapter, a host
 * module that binds the repositories and an `onAdminAction` hook, the service resolved by class and
 * called as a system actor. This is the shape of a one-off provisioning script.
 *
 * @layer Test
 */

import { Module } from '@nestjs/common'
import { NestFactory } from '@nestjs/core'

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
import { PlatformAdminService } from '../../src/admin/platform-admin.service'
import { BymaxAuthAdminModule } from '../../src/admin/bymax-auth-admin.module'
import { createInMemoryPlatformUserStore } from '../../src/testing/in-memory-platform-user-store'
import {
  JWT_SECRET,
  createMockEmailProvider,
  createMockRedis,
  createMockUserRepository
} from './setup'

const store = createInMemoryPlatformUserStore({
  emailTaken: () => new AuthException(AUTH_ERROR_CODES.EMAIL_ALREADY_EXISTS)
})

const auth = BymaxAuthModule.registerAsync({
  useFactory: () => ({
    jwt: { secret: JWT_SECRET },
    roles: { hierarchy: { MEMBER: [] }, platformHierarchy: { SUPER: [] } },
    platform: { enabled: true },
    environment: 'test',
    rateLimit: { enabled: false }
  }),
  extraProviders: [
    { provide: BYMAX_AUTH_USER_REPOSITORY, useValue: createMockUserRepository() },
    { provide: BYMAX_AUTH_PLATFORM_USER_REPOSITORY, useValue: store },
    { provide: BYMAX_AUTH_EMAIL_PROVIDER, useValue: createMockEmailProvider() },
    { provide: BYMAX_AUTH_REDIS_CLIENT, useValue: createMockRedis() },
    {
      provide: BYMAX_AUTH_HOOKS,
      useValue: Object.assign(new NoOpAuthHooks(), { onAdminAction: () => undefined })
    }
  ]
})

@Module({ imports: [auth, BymaxAuthAdminModule.forRoot({ auth })] })
class ScriptModule {}

describe('createAdministrator from a standalone application context', () => {
  // Scenario: a script builds the context with no HTTP adapter, resolves the service and creates the
  // first administrator as a system actor. Expected: the row is stored, active and without a factor,
  // and the context closes. Why: no HTTP route creates the first administrator, so this is the way in.
  it('creates the first administrator and closes', async () => {
    const context = await NestFactory.createApplicationContext(ScriptModule, { logger: false })
    try {
      const service = context.get(PlatformAdminService, { strict: false })

      const created = await service.createAdministrator(
        {
          email: 'first@platform.test',
          name: 'First Admin',
          password: 'Script-Password-01!',
          role: 'SUPER'
        },
        { system: true, name: 'cli:create-platform-admin' }
      )

      expect(created.created).toBe(true)
      expect(await store.findByEmail('first@platform.test')).toMatchObject({
        role: 'SUPER',
        status: 'active',
        mfaEnabled: false
      })
    } finally {
      await context.close()
    }
  })
})
