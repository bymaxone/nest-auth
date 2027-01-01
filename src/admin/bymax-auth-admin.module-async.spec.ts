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
  BYMAX_AUTH_PLATFORM_USER_REPOSITORY,
  BYMAX_AUTH_REDIS_CLIENT,
  BYMAX_AUTH_USER_DIRECTORY_REPOSITORY,
  BYMAX_AUTH_USER_REPOSITORY,
  BymaxAuthModule
} from '@bymax-one/nest-auth'

import { completeEmailProvider } from '../server/__tests__/complete-email-provider'

import { BYMAX_AUTH_ADMIN_STATUSES } from './admin-options'
import { AuthAuditExportService } from './audit-export.service'
import { AuthEventsAdminService } from './auth-events-admin.service'
import { PlatformAdminService } from './platform-admin.service'
import { AuthAccountAdminService } from './account-admin.service'
import { AdminAuditRunner } from './admin-audit-runner'
import { AuthAdminService } from './auth-admin.service'
import { TenantAdminService } from './tenant-admin.service'
import { WorkspaceAdminService } from './workspace-admin.service'
import { BymaxAuthAdminModule } from './bymax-auth-admin.module'
import { BYMAX_AUTH_USER_DIRECTORY_REPOSITORY as ADMIN_ENTRY_DIRECTORY_TOKEN } from './index'
import type { BymaxAuthAdminResolvedOptions } from './bymax-auth-admin.module'
import {
  BYMAX_AUTH_ADMIN_PLATFORM_PROTECTED_ROLE,
  BYMAX_AUTH_ADMIN_PLATFORM_STATUSES
} from './platform-admin-options'
import { BYMAX_AUTH_ADMIN_PROTECTED_ROLE } from './protected-role'

/** A host configuration service whose values arrive late. */
@Injectable()
class LateConfig {
  async read(given: unknown): Promise<BymaxAuthAdminResolvedOptions> {
    await Promise.resolve()
    return given as BymaxAuthAdminResolvedOptions
  }
}

/** A token nothing provides, injected as an optional dependency. */
const ABSENT = Symbol('ABSENT')

@Module({ providers: [LateConfig], exports: [LateConfig] })
class LateConfigModule {}

/** What the boot helper can switch on in the main module. */
interface BootOptions {
  directory?: boolean
  blockedStatuses?: string[]
  optionalAbsent?: boolean
  platformHierarchy?: Record<string, string[]>
  platformRepository?: boolean
  planeOff?: boolean
}

/** The main module's registration for a boot case. */
function mainModule(hierarchy: Record<string, string[]>, opts: BootOptions) {
  const platform = opts.platformHierarchy
  return BymaxAuthModule.registerAsync({
    useFactory: () => ({
      jwt: { secret: 'xY9!kL2@mN5#pQ8$rS1%tU4^vW7&zA0B' },
      roles: { hierarchy, ...(platform === undefined ? {} : { platformHierarchy: platform }) },
      ...(platform === undefined ? {} : { platform: { enabled: opts.planeOff !== true } }),
      rateLimit: { enabled: false },
      ...(opts.blockedStatuses === undefined ? {} : { blockedStatuses: opts.blockedStatuses })
    }),
    extraProviders: [
      { provide: BYMAX_AUTH_REDIS_CLIENT, useValue: {} },
      { provide: BYMAX_AUTH_USER_REPOSITORY, useValue: {} },
      { provide: BYMAX_AUTH_EMAIL_PROVIDER, useValue: completeEmailProvider() },
      { provide: BYMAX_AUTH_HOOKS, useValue: {} },
      ...(opts.platformRepository === true
        ? [{ provide: BYMAX_AUTH_PLATFORM_USER_REPOSITORY, useValue: { findById: jest.fn() } }]
        : []),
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
}

/** Boots both modules, the admin one with its options read from `LateConfig`. */
function boot(given: unknown, hierarchy: Record<string, string[]>, opts: BootOptions = {}) {
  const auth = mainModule(hierarchy, opts)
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

/** The main module's registration, enough to build the admin module's metadata without booting it. */
function unbootedAuth() {
  return BymaxAuthModule.registerAsync({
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
    expect(moduleRef.get(AuthAuditExportService)).toBeInstanceOf(AuthAuditExportService)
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

  // Scenario: the factory returns something that is not an object, or an object with a key the module does
  // not read. Expected: boot fails with a BymaxAuthAdminModule message, and no value reaches it.
  it.each([
    ['null', null, /^BymaxAuthAdminModule: .*must return an object/],
    ['undefined', undefined, /^BymaxAuthAdminModule: .*must return an object/],
    ['a string', 'ADMIN', /^BymaxAuthAdminModule: .*must return an object/],
    ['a number', 7, /^BymaxAuthAdminModule: .*must return an object/],
    ['an array', [{ protectedRole: 'ADMIN' }], /^BymaxAuthAdminModule: .*must return an object/],
    [
      'a misspelled key',
      { protectedRoles: 'ADMIN' },
      /^BymaxAuthAdminModule: .*key 'protectedRoles'/
    ]
  ])('refuses to boot when the factory returns %s', async (_name, given, refusal) => {
    await expect(boot(given, { ADMIN: [] })).rejects.toThrow(refusal)
  })

  // Scenario: the two refusals, read whole. Expected: the exact messages, so neither half can be dropped.
  it('words each refusal in full', async () => {
    await expect(boot(null, { ADMIN: [] })).rejects.toMatchObject({
      message:
        'BymaxAuthAdminModule: the forRootAsync factory must return an object with the optional keys ' +
        '`statuses`, `protectedRole` and `platform`.'
    })
    await expect(boot({ protectedRoles: 'ADMIN' }, { ADMIN: [] })).rejects.toMatchObject({
      message:
        "BymaxAuthAdminModule: the forRootAsync factory returned an unknown key 'protectedRoles'; " +
        'it may return only `statuses`, `protectedRole` and `platform`.'
    })
  })

  // Scenario: a refusal names the key, and the value the factory gave stays out of the message.
  // Expected: the secret-looking value is absent.
  it('keeps the value of an unknown key out of the refusal', async () => {
    const refusal = boot({ token: 'value-that-must-not-print' }, { ADMIN: [] })

    await expect(refusal).rejects.toThrow(/key 'token'/)
    await expect(refusal).rejects.not.toThrow(/value-that-must-not-print/)
  })

  // Scenario: isGlobal true and omitted. Expected: the module is global only when asked.
  it.each([
    [true, true],
    [undefined, false]
  ])('sets global to the value of isGlobal %s', (isGlobal, expected) => {
    const auth = unbootedAuth()

    expect(
      BymaxAuthAdminModule.forRootAsync({
        auth,
        ...(isGlobal === undefined ? {} : { isGlobal }),
        useFactory: () => ({})
      }).global
    ).toBe(expected)
  })

  // Scenario: the late-options token is an internal provider. Expected: the module exports exactly the
  // seven services, so the token cannot leak.
  it('exports only the seven services', () => {
    const auth = unbootedAuth()

    expect(BymaxAuthAdminModule.forRootAsync({ auth, useFactory: () => ({}) }).exports).toEqual([
      AdminAuditRunner,
      AuthAdminService,
      AuthAccountAdminService,
      AuthAuditExportService,
      AuthEventsAdminService,
      PlatformAdminService,
      TenantAdminService,
      WorkspaceAdminService
    ])
  })

  // Scenario: the admin entry re-exports the directory token. Expected: the same value as the main entry.
  it('re-exports the directory token as the same value', () => {
    expect(ADMIN_ENTRY_DIRECTORY_TOKEN).toBe(BYMAX_AUTH_USER_DIRECTORY_REPOSITORY)
  })
})

describe('BymaxAuthAdminModule.forRootAsync platform option', () => {
  const HIERARCHY = { MEMBER: [] as string[] }

  // Scenario: the factory returns `platform` with a status and a role. Expected: the platform tokens carry the
  // resolved values and the account ones stay at their defaults.
  it('resolves the platform statuses and protected role from the factory', async () => {
    const moduleRef = await boot(
      { platform: { statuses: { active: ' on ' }, protectedRole: 'LOW' } },
      HIERARCHY,
      { platformHierarchy: { TOP: ['LOW'], LOW: [] } }
    )

    expect(moduleRef.get(BYMAX_AUTH_ADMIN_PLATFORM_STATUSES)).toEqual({
      active: 'on',
      suspended: 'suspended'
    })
    expect(moduleRef.get(BYMAX_AUTH_ADMIN_PLATFORM_PROTECTED_ROLE)).toBe('LOW')
    expect(moduleRef.get(BYMAX_AUTH_ADMIN_STATUSES)).toEqual({
      active: 'active',
      suspended: 'suspended'
    })
    await moduleRef.close()
  })

  // Scenario: no `platform` from the factory, one platform role includes every other. Expected: it is the default.
  it('defaults the platform protected role to the role that includes every other', async () => {
    const moduleRef = await boot({}, HIERARCHY, { platformHierarchy: { TOP: ['LOW'], LOW: [] } })

    expect(moduleRef.get(BYMAX_AUTH_ADMIN_PLATFORM_PROTECTED_ROLE)).toBe('TOP')
    await moduleRef.close()
  })

  // Scenario: the platform plane is off. Expected: boot succeeds and there is no platform protected role, even
  // though a role was named: a host that never enabled the plane must still boot.
  it('leaves the platform protected role unset when the plane is off', async () => {
    const moduleRef = await boot({ platform: { protectedRole: 'LOW' } }, HIERARCHY)

    expect(moduleRef.get(BYMAX_AUTH_ADMIN_PLATFORM_PROTECTED_ROLE)).toBeUndefined()
    await moduleRef.close()
  })

  // Scenario: the factory returns a platform status that is blank. Expected: boot fails naming
  // `platform.statuses`, not the account plane's `statuses`.
  it('names platform.statuses when the factory returns a blank platform status', async () => {
    await expect(boot({ platform: { statuses: { active: '  ' } } }, HIERARCHY)).rejects.toThrow(
      'BymaxAuthAdminModule: platform.statuses.active must be a non-blank string of at most 64 characters.'
    )
  })

  // Scenario: through the factory, the host's `blockedStatuses` lacks the platform plane's
  // default `suspended`. Expected: boot fails naming both options; the status in another letter case boots;
  // so does a host that binds no platform repository.
  it('refuses a platform suspended status the sign-in gate does not block', async () => {
    const plane = { platformHierarchy: { TOP: [] }, platformRepository: true }

    await expect(boot({}, HIERARCHY, { ...plane, blockedStatuses: ['held'] })).rejects.toThrow(
      "platform.statuses.suspended ('suspended') is not in blockedStatuses"
    )
    const cased = await boot({}, HIERARCHY, { ...plane, blockedStatuses: ['SUSPENDED'] })
    await cased.close()
    const unbound = await boot({}, HIERARCHY, {
      platformHierarchy: { TOP: [] },
      blockedStatuses: ['held']
    })
    await unbound.close()
  })

  // Scenario: the plane is off and its hierarchy has no single top role. Expected: it boots.
  it('boots with the plane off and no single top platform role', async () => {
    const moduleRef = await boot({}, HIERARCHY, {
      platformHierarchy: { A: [], B: [] },
      planeOff: true
    })

    expect(moduleRef.get(BYMAX_AUTH_ADMIN_PLATFORM_PROTECTED_ROLE)).toBeUndefined()
    await moduleRef.close()
  })

  // Scenario: a wrong role, an ambiguous hierarchy and a misspelled key. Expected: boot fails naming the platform.
  it.each([
    [
      { platform: { protectedRole: 'NOPE' } },
      { TOP: ['LOW'], LOW: [] },
      'platform.protectedRole "NOPE" is not a role of roles.platformHierarchy.'
    ],
    [
      {},
      { A: [], B: [] },
      'platform.protectedRole is not set and no single role of roles.platformHierarchy includes every other.'
    ],
    [
      { platform: { protectedRoles: 'x' } },
      { A: [] },
      "platform has an unknown key 'protectedRoles'"
    ]
  ])('refuses %j', async (given, platformHierarchy, message) => {
    await expect(boot(given, HIERARCHY, { platformHierarchy })).rejects.toThrow(message)
  })
})
