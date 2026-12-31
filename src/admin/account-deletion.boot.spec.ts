/**
 * @fileoverview An administrator's removal of an account, through the real modules, tells the host's
 * `onSessionsRevoked` hook.
 *
 * The removal ends the account's sessions through the library's account-removal provider, which reads
 * the hooks through the internal reference. A spec that builds that provider by hand cannot see
 * whether the container hands it the host's instance, so this one boots `BymaxAuthModule` beside
 * `BymaxAuthAdminModule` with a real hooks object and removes an account.
 *
 * @layer Test
 */

/// <reference path="../../test/e2e/ioredis-mock.d.ts" />

import { Test } from '@nestjs/testing'
import RedisMock from 'ioredis-mock'

import {
  BYMAX_AUTH_EMAIL_PROVIDER,
  BYMAX_AUTH_HOOKS,
  BYMAX_AUTH_REDIS_CLIENT,
  BYMAX_AUTH_USER_DIRECTORY_REPOSITORY,
  BYMAX_AUTH_USER_REPOSITORY,
  BymaxAuthModule
} from '@bymax-one/nest-auth'
import type { BymaxAuthModuleOptions, IAuthHooks } from '@bymax-one/nest-auth'

import { completeEmailProvider } from '../server/__tests__/complete-email-provider'
import { row } from './__tests__/account-deletion.fixtures'

import { AccountDeletionActions } from './account-deletion-actions'
import { BymaxAuthAdminModule } from './bymax-auth-admin.module'

const OPTIONS: BymaxAuthModuleOptions = {
  jwt: { secret: 'xY9!kL2@mN5#pQ8$rS1%tU4^vW7&zA0B' },
  roles: { hierarchy: { ADMIN: ['MEMBER'], MEMBER: [] } },
  rateLimit: { clientIpSource: 'peer' }
}

const ACTOR = { plane: 'dashboard', userId: 'a1', role: 'ADMIN', tenantId: 't1' } as const

async function boot(hooks: IAuthHooks) {
  const account = row()
  const auth = BymaxAuthModule.registerAsync({
    useFactory: () => OPTIONS,
    extraProviders: [
      {
        provide: BYMAX_AUTH_USER_REPOSITORY,
        useValue: { findById: jest.fn().mockResolvedValue(account), findByEmail: jest.fn() }
      },
      {
        provide: BYMAX_AUTH_USER_DIRECTORY_REPOSITORY,
        useValue: {
          list: jest.fn().mockResolvedValue({ items: [], nextCursor: null }),
          count: jest.fn(),
          deleteGuarded: jest.fn().mockResolvedValue('ok')
        }
      },
      { provide: BYMAX_AUTH_REDIS_CLIENT, useValue: new RedisMock() },
      { provide: BYMAX_AUTH_EMAIL_PROVIDER, useValue: completeEmailProvider() },
      { provide: BYMAX_AUTH_HOOKS, useValue: hooks }
    ]
  })
  return Test.createTestingModule({
    imports: [auth, BymaxAuthAdminModule.forRoot({ auth })]
  }).compile()
}

describe('removing an account through the real modules', () => {
  // Scenario: the host binds hooks with onSessionsRevoked and an administrator removes a member.
  // Expected: the hook the container hands the removal is the host's, told once for each sweep.
  it('tells the host onSessionsRevoked, before the row goes and again after', async () => {
    const onSessionsRevoked = jest.fn()
    const moduleRef = await boot({ onSessionsRevoked, onAdminAction: jest.fn() })
    await moduleRef.init()

    await moduleRef
      .get(AccountDeletionActions, { strict: false })
      .deleteUser({ tenantId: 't1', userId: 'u1' }, ACTOR)

    expect(onSessionsRevoked).toHaveBeenCalledTimes(2)
    expect(onSessionsRevoked).toHaveBeenCalledWith(
      expect.objectContaining({ userId: 'u1', tenantId: 't1', reason: 'account_deleted' })
    )
    await moduleRef.close()
  })
})
