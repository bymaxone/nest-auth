/**
 * @fileoverview The guard `@ServiceKey()` mounts reads the hooks bound in the auth module, even when
 * the module that holds the controller binds `BYMAX_AUTH_HOOKS` itself.
 *
 * @layer Test
 */

import { Controller, Get, Module } from '@nestjs/common'
import type { INestApplication } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import request from 'supertest'

import {
  BYMAX_AUTH_API_KEY_REPOSITORY,
  BYMAX_AUTH_HOOKS,
  BYMAX_AUTH_REDIS_CLIENT,
  BYMAX_AUTH_USER_REPOSITORY
} from './bymax-auth.constants'
import { BymaxAuthModule } from './bymax-auth.module'
import { ServiceKey } from './decorators/service-key.decorator'
import { MemoryApiKeyRepository, PEPPER } from './services/__tests__/api-key-fixtures'

const OPTIONS = {
  jwt: { secret: 'xY9!kL2@mN5#pQ8$rS1%tU4^vW7&zA0B' },
  roles: { hierarchy: { ADMIN: ['MEMBER'], MEMBER: [] } },
  rateLimit: { clientIpSource: 'peer' as const },
  apiKeys: { enabled: true, pepper: PEPPER, scopes: ['read'] }
}

async function boot(authHooks: object, featureHooks: object): Promise<INestApplication> {
  @Controller('machine')
  class Machine {
    @ServiceKey('read')
    @Get()
    list(): string {
      return 'ok'
    }
  }
  @Module({
    imports: [
      BymaxAuthModule.registerAsync({
        useFactory: () => OPTIONS as never,
        extraProviders: [
          {
            provide: BYMAX_AUTH_REDIS_CLIENT,
            useValue: { get: jest.fn(), set: jest.fn(), ping: jest.fn().mockResolvedValue('PONG') }
          },
          { provide: BYMAX_AUTH_USER_REPOSITORY, useValue: {} },
          { provide: BYMAX_AUTH_API_KEY_REPOSITORY, useValue: new MemoryApiKeyRepository() },
          { provide: BYMAX_AUTH_HOOKS, useValue: authHooks }
        ] as never
      })
    ],
    controllers: [Machine],
    providers: [{ provide: BYMAX_AUTH_HOOKS, useValue: featureHooks }]
  })
  class Feature {}
  const app = (
    await Test.createTestingModule({ imports: [Feature] }).compile()
  ).createNestApplication()
  await app.init()
  return app
}

describe('hooks seen by a guard mounted with @ServiceKey()', () => {
  // Scenario: the auth module and the feature module that holds the controller each bind
  // BYMAX_AUTH_HOOKS, and a request arrives without a key.
  // Expected: the denial is reported to the auth module's hook and never to the feature module's.
  it('reports to the hooks bound in the auth module', async () => {
    const onAuth = jest.fn()
    const onFeature = jest.fn()
    const app = await boot({ onApiKeyRequest: onAuth }, { onApiKeyRequest: onFeature })

    const res = await request(app.getHttpServer()).get('/machine')
    await app.close()

    expect(res.status).toBe(401)
    expect(onAuth).toHaveBeenCalledTimes(1)
    expect(onFeature).not.toHaveBeenCalled()
  })
})
