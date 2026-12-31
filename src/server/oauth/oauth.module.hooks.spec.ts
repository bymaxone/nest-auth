/**
 * @fileoverview `OAuthModule.register` used on its own hands `OAuthService` the hooks the host bound, or none.
 *
 * @layer Test
 */

import { Global, Module } from '@nestjs/common'
import type { Provider } from '@nestjs/common'
import { Test } from '@nestjs/testing'

import {
  BYMAX_AUTH_HOOKS,
  BYMAX_AUTH_OPTIONS,
  BYMAX_AUTH_USER_REPOSITORY
} from '../bymax-auth.constants'
import type { ResolvedOptions } from '../config/resolved-options'
import type { IAuthHooks } from '../interfaces/auth-hooks.interface'
import { AuthRedisService } from '../redis/auth-redis.service'
import { SessionService } from '../services/session.service'
import { TokenDeliveryService } from '../services/token-delivery.service'
import { TokenManagerService } from '../services/token-manager.service'
import { AuthHooksRef } from '../utils/auth-hooks-ref'
import { OAuthModule } from './oauth.module'

/** Resolves the hooks reference of a standalone OAuth module whose host binds `extra` next to the services. */
async function hooksRefWith(extra: Provider[]): Promise<AuthHooksRef> {
  const provided: Provider[] = [
    { provide: BYMAX_AUTH_USER_REPOSITORY, useValue: {} },
    { provide: BYMAX_AUTH_OPTIONS, useValue: {} },
    { provide: AuthRedisService, useValue: {} },
    { provide: TokenManagerService, useValue: {} },
    { provide: SessionService, useValue: {} },
    { provide: TokenDeliveryService, useValue: {} },
    ...extra
  ]

  @Global()
  @Module({
    providers: provided,
    exports: provided.map((p) => (p as { provide: symbol }).provide)
  })
  class HostModule {}

  const moduleRef = await Test.createTestingModule({
    imports: [HostModule, OAuthModule.register({} as ResolvedOptions)]
  }).compile()
  await moduleRef.init()
  const ref = moduleRef.get(AuthHooksRef, { strict: false })
  await moduleRef.close()
  return ref
}

describe('OAuthModule.register hooks', () => {
  it('reads the hooks the host bound', async () => {
    const hooks: IAuthHooks = {}
    const ref = await hooksRefWith([{ provide: BYMAX_AUTH_HOOKS, useValue: hooks }])

    expect(ref.get()).toBe(hooks)
  })

  it('reads no hooks when the host binds none', async () => {
    const ref = await hooksRefWith([])

    expect(ref.get()).toBeNull()
  })
})
