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
  BYMAX_AUTH_USER_DIRECTORY_REPOSITORY,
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

/** A token nothing provides, injected as an optional dependency. */
const ABSENT = Symbol('ABSENT')

@Module({ providers: [LateConfig], exports: [LateConfig] })
class LateConfigModule {}

/** Boots both modules, the admin one with its options read from `LateConfig`. */
function boot(
  given: BymaxAuthAdminResolvedOptions,
  hierarchy: Record<string, string[]>,
  opts: { directory?: boolean; blockedStatuses?: string[]; optionalAbsent?: boolean } = {}
) {
  const auth = BymaxAuthModule.registerAsync({
    useFactory: () => ({
      jwt: { secret: 'xY9!kL2@mN5#pQ8$rS1%tU4^vW7&zA0B' },
      roles: { hierarchy },
      rateLimit: { enabled: false },
      ...(opts.blockedStatuses === undefined ? {} : { blockedStatuses: opts.blockedStatuses })
    }),
    extraProviders: [
      { provide: BYMAX_AUTH_REDIS_CLIENT, useValue: {} },
      { provide: BYMAX_AUTH_USER_REPOSITORY, useValue: {} },
      { provide: BYMAX_AUTH_EMAIL_PROVIDER, useValue: completeEmailProvider() },
      { provide: BYMAX_AUTH_HOOKS, useValue: {} },
      ...(opts.directory === true
        ? [
            {
              provide: BYMAX_AUTH_USER_DIRECTORY_REPOSITORY,
              useValue: { list: jest.fn(), count: jest.fn() }
            }
          ]
        : [])
    ]
  })
  return Test.createTestingModule({
    imports: [
      auth,
      BymaxAuthAdminModule.forRootAsync({
        auth,
        imports: [LateConfigModule],
        inject: [LateConfig, { token: ABSENT, optional: true }],
        useFactory: (config: LateConfig, absent: unknown) =>
          config.read(opts.optionalAbsent === true && absent !== undefined ? {} : given)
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

  // Scenario: the factory returns a suspended status the authentication module does not block. Expected: it
  // refuses to boot once a user directory is bound, and boots without one.
  it.each([
    [
      'refuses to boot with a directory bound',
      true,
      /statuses\.suspended \('held'\) is not in blockedStatuses/
    ],
    ['boots with no directory', false, null]
  ])('%s when suspended is not in blockedStatuses', async (_name, directory, refusal) => {
    const booted = boot(
      { statuses: { suspended: 'held' } },
      { OWNER: [] },
      { directory, blockedStatuses: ['BANNED'] }
    )

    if (refusal !== null) {
      await expect(booted).rejects.toThrow(refusal)
      return
    }
    await (await booted).close()
  })

  // Scenario: no role includes every other and none is given. Expected: boot fails, as with forRoot.
  it('refuses to boot when no single role includes the others and none is given', async () => {
    await expect(boot({}, { A: [], B: [] })).rejects.toThrow(/protectedRole is not set/)
  })

  // Scenario: an optional dependency of the factory is not provided. Expected: the factory receives
  // undefined and the module boots.
  it('boots with an optional dependency that is absent', async () => {
    const moduleRef = await boot(
      { protectedRole: 'ADMIN' },
      { ADMIN: [] },
      { optionalAbsent: true }
    )

    expect(moduleRef.get(BYMAX_AUTH_ADMIN_PROTECTED_ROLE)).toBe('ADMIN')
    await moduleRef.close()
  })

  // Scenario: neither imports nor inject is given and the factory is self-contained. Expected: it boots and
  // the factory's values are the ones the services read.
  it('boots with a factory that declares no imports and no inject', async () => {
    const auth = BymaxAuthModule.registerAsync({
      useFactory: () => ({
        jwt: { secret: 'xY9!kL2@mN5#pQ8$rS1%tU4^vW7&zA0B' },
        roles: { hierarchy: { ADMIN: [] } },
        rateLimit: { enabled: false }
      }),
      extraProviders: [
        { provide: BYMAX_AUTH_REDIS_CLIENT, useValue: {} },
        { provide: BYMAX_AUTH_USER_REPOSITORY, useValue: {} },
        { provide: BYMAX_AUTH_EMAIL_PROVIDER, useValue: completeEmailProvider() },
        { provide: BYMAX_AUTH_HOOKS, useValue: {} }
      ]
    })
    const moduleRef = await Test.createTestingModule({
      imports: [
        auth,
        BymaxAuthAdminModule.forRootAsync({ auth, useFactory: () => ({ protectedRole: 'ADMIN' }) })
      ]
    }).compile()

    expect(moduleRef.get(BYMAX_AUTH_ADMIN_PROTECTED_ROLE)).toBe('ADMIN')
    await moduleRef.close()
  })
})
