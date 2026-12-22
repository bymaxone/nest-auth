/**
 * @fileoverview `BymaxAuthAdminModule.forRootAsync`: the statuses and the protected role come from a
 * factory that waits on an injected provider, and are held to the boot checks of `forRoot`.
 *
 * @layer Admin
 */

import { Injectable, Module } from '@nestjs/common'
import { Test } from '@nestjs/testing'

import {
  BYMAX_AUTH_EMAIL_PROVIDER,
  BYMAX_AUTH_HOOKS,
  BYMAX_AUTH_REDIS_CLIENT,
  BYMAX_AUTH_USER_REPOSITORY,
  BymaxAuthModule
} from '@bymax-one/nest-auth'

import { completeEmailProvider } from '../server/__tests__/complete-email-provider'

import { BYMAX_AUTH_ADMIN_STATUSES } from './admin-options'
import { AuthAccountAdminService } from './account-admin.service'
import { BymaxAuthAdminModule } from './bymax-auth-admin.module'
import type { BymaxAuthAdminResolvedOptions } from './bymax-auth-admin.module'
import { BYMAX_AUTH_ADMIN_PROTECTED_ROLE } from './protected-role'

/** A host configuration service whose values arrive late. */
@Injectable()
class LateConfig {
  async read(given: BymaxAuthAdminResolvedOptions): Promise<BymaxAuthAdminResolvedOptions> {
    await Promise.resolve()
    return given
  }
}

@Module({ providers: [LateConfig], exports: [LateConfig] })
class LateConfigModule {}

/** Boots both modules, the admin one with its options read from `LateConfig`. */
function boot(given: BymaxAuthAdminResolvedOptions, hierarchy: Record<string, string[]>) {
  const auth = BymaxAuthModule.registerAsync({
    useFactory: () => ({
      jwt: { secret: 'xY9!kL2@mN5#pQ8$rS1%tU4^vW7&zA0B' },
      roles: { hierarchy },
      rateLimit: { enabled: false }
    }),
    extraProviders: [
      { provide: BYMAX_AUTH_REDIS_CLIENT, useValue: {} },
      { provide: BYMAX_AUTH_USER_REPOSITORY, useValue: {} },
      { provide: BYMAX_AUTH_EMAIL_PROVIDER, useValue: completeEmailProvider() },
      { provide: BYMAX_AUTH_HOOKS, useValue: {} }
    ]
  })
  return Test.createTestingModule({
    imports: [
      auth,
      BymaxAuthAdminModule.forRootAsync({
        auth,
        imports: [LateConfigModule],
        inject: [LateConfig],
        useFactory: (config: LateConfig) => config.read(given)
      })
    ]
  }).compile()
}

describe('BymaxAuthAdminModule.forRootAsync', () => {
  // Scenario: statuses and the protected role come from a factory that awaits an injected provider.
  // Expected: the resolved values are the ones the services read.
  it('resolves the statuses and the protected role from the factory', async () => {
    const moduleRef = await boot(
      { statuses: { active: ' enabled ' }, protectedRole: 'ADMIN' },
      { OWNER: ['ADMIN'], ADMIN: [] }
    )

    expect(moduleRef.get(BYMAX_AUTH_ADMIN_STATUSES)).toEqual({
      active: 'enabled',
      suspended: 'suspended'
    })
    expect(moduleRef.get(BYMAX_AUTH_ADMIN_PROTECTED_ROLE)).toBe('ADMIN')
    expect(moduleRef.get(AuthAccountAdminService)).toBeInstanceOf(AuthAccountAdminService)
    await moduleRef.close()
  })

  // Scenario: no protected role given, one role includes every other. Expected: the same default as forRoot.
  it('defaults the protected role to the role that includes every other', async () => {
    const moduleRef = await boot({}, { OWNER: ['ADMIN'], ADMIN: [] })

    expect(moduleRef.get(BYMAX_AUTH_ADMIN_PROTECTED_ROLE)).toBe('OWNER')
    await moduleRef.close()
  })

  // Scenario: the factory returns a blank status, and a role outside the hierarchy. Expected: boot fails
  // with the messages forRoot gives.
  it.each([
    [{ statuses: { active: '  ' } }, /statuses\.active must be a non-blank string/],
    [{ protectedRole: 'ROOT' }, /not a role of roles.hierarchy/]
  ])('refuses to boot for %j', async (given, refusal) => {
    await expect(boot(given, { OWNER: ['ADMIN'], ADMIN: [] })).rejects.toThrow(refusal)
  })
})
