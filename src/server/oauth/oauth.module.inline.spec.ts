/**
 * @fileoverview The providers and controllers of `OAuthModule` spread into a module of the host's own:
 * `OAuthService` resolves, and it reads the hooks the host bound, or none.
 *
 * @layer Test
 */

import { Module } from '@nestjs/common'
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
import { OAuthService } from './oauth.service'

/** Compiles a plain module that spreads the pieces of `OAuthModule` next to `extra`, and resolves what it built. */
async function resolveInline(
  extra: Provider[]
): Promise<{ service: OAuthService; ref: AuthHooksRef }> {
  const options = {} as ResolvedOptions

  @Module({
    providers: [
      ...OAuthModule.getOAuthProviders(options),
      { provide: BYMAX_AUTH_USER_REPOSITORY, useValue: {} },
      { provide: BYMAX_AUTH_OPTIONS, useValue: options },
      { provide: AuthRedisService, useValue: {} },
      { provide: TokenManagerService, useValue: {} },
      { provide: SessionService, useValue: {} },
      { provide: TokenDeliveryService, useValue: {} },
      ...extra
    ],
    controllers: [...OAuthModule.getOAuthControllers()]
  })
  class HostModule {}

  const moduleRef = await Test.createTestingModule({ imports: [HostModule] }).compile()
  await moduleRef.init()
  const resolved = { service: moduleRef.get(OAuthService), ref: moduleRef.get(AuthHooksRef) }
  await moduleRef.close()
  return resolved
}

describe('OAuthModule pieces spread into a host module', () => {
  // Scenario: the host binds hooks. Expected: OAuthService resolves and its reference reads them.
  it('resolves OAuthService and reads the hooks the host bound', async () => {
    const hooks: IAuthHooks = {}
    const { service, ref } = await resolveInline([{ provide: BYMAX_AUTH_HOOKS, useValue: hooks }])

    expect(service).toBeInstanceOf(OAuthService)
    expect(ref.get()).toBe(hooks)
  })

  // Scenario: the host binds no hooks. Expected: OAuthService resolves and its reference reads none.
  it('resolves OAuthService and reads no hooks when the host binds none', async () => {
    const { service, ref } = await resolveInline([])

    expect(service).toBeInstanceOf(OAuthService)
    expect(ref.get()).toBeNull()
  })
})
