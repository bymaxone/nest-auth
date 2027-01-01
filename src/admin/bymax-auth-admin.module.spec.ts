/**
 * @fileoverview `BymaxAuthAdminModule` — what it registers, and that it boots beside the main module.
 *
 * @layer Test
 */

import { Module } from '@nestjs/common'
import type { DynamicModule } from '@nestjs/common'
import { Test } from '@nestjs/testing'

import {
  AuthException,
  BYMAX_AUTH_EMAIL_PROVIDER,
  BYMAX_AUTH_HOOKS,
  BYMAX_AUTH_EVENT_REPOSITORY,
  BYMAX_AUTH_OPTIONS,
  BYMAX_AUTH_REDIS_CLIENT,
  BYMAX_AUTH_USER_DIRECTORY_REPOSITORY,
  BYMAX_AUTH_PLATFORM_USER_REPOSITORY,
  BYMAX_AUTH_USER_REPOSITORY,
  BYMAX_AUTH_WORKSPACE_REPOSITORY,
  BymaxAuthModule,
  MembershipService,
  WorkspaceAccessService,
  WorkspaceInvitationService,
  WorkspaceService
} from '@bymax-one/nest-auth'

import { completeEmailProvider } from '../server/__tests__/complete-email-provider'

import { AccountActions } from './account-actions'
import { AccountDeletionActions } from './account-deletion-actions'
import { AccountSecurityActions } from './account-security-actions'
import { AccountSessionActions } from './account-session-actions'
import { AuthAccountAdminService } from './account-admin.service'
import { AuthAuditExportService } from './audit-export.service'
import { AuthEventsAdminService } from './auth-events-admin.service'
import {
  BYMAX_AUTH_ADMIN_PLATFORM_PROTECTED_ROLE,
  BYMAX_AUTH_ADMIN_PLATFORM_STATUSES,
  BYMAX_AUTH_ADMIN_PLATFORM_USERS
} from './platform-admin-options'
import { PlatformAdminActions } from './platform-admin-actions'
import { PlatformAdminCredentials } from './platform-admin-credentials'
import { PlatformAdminService } from './platform-admin.service'
import { AdminAuditRunner } from './admin-audit-runner'
import {
  BYMAX_AUTH_ADMIN_DIRECTORY,
  BYMAX_AUTH_ADMIN_STATUSES,
  BYMAX_AUTH_ADMIN_USERS
} from './admin-options'
import { AuthAdminService } from './auth-admin.service'
import { BymaxAuthAdminModule } from './bymax-auth-admin.module'
import { BYMAX_AUTH_ADMIN_PROTECTED_ROLE } from './protected-role'
import { BYMAX_AUTH_ADMIN_WORKSPACES } from './workspace-admin-tokens'
import { TenantAdminActions } from './tenant-admin.actions'
import { TenantStatusActions } from './tenant-status.actions'
import { TenantAdminService } from './tenant-admin.service'
import { WorkspaceAdminService } from './workspace-admin.service'

@Module({})
class FakeAuthModule {}

/** The outcomes the hook of the booted module saw. */
const seen: string[] = []

/** Boots the admin module beside a main module with the given `blockedStatuses` and, optionally, a directory. */
function compileWith(blockedStatuses: string[] | undefined, bound: boolean) {
  const auth = BymaxAuthModule.registerAsync({
    useFactory: () => ({
      jwt: { secret: 'xY9!kL2@mN5#pQ8$rS1%tU4^vW7&zA0B' },
      roles: { hierarchy: { MEMBER: [] } },
      rateLimit: { enabled: false },
      ...(blockedStatuses === undefined ? {} : { blockedStatuses })
    }),
    extraProviders: [
      { provide: BYMAX_AUTH_REDIS_CLIENT, useValue: {} },
      { provide: BYMAX_AUTH_USER_REPOSITORY, useValue: {} },
      { provide: BYMAX_AUTH_EMAIL_PROVIDER, useValue: completeEmailProvider() },
      { provide: BYMAX_AUTH_HOOKS, useValue: {} },
      ...(bound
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
    imports: [auth, BymaxAuthAdminModule.forRoot({ auth })]
  }).compile()
}

/** The two providers of the workspace reads, as the module registers them. */
const WORKSPACE_PROVIDERS = [
  {
    provide: BYMAX_AUTH_ADMIN_WORKSPACES,
    useFactory: expect.any(Function),
    inject: [{ token: BYMAX_AUTH_WORKSPACE_REPOSITORY, optional: true }]
  },
  {
    provide: WorkspaceAdminService,
    useFactory: expect.any(Function),
    inject: [
      BYMAX_AUTH_OPTIONS,
      BYMAX_AUTH_ADMIN_WORKSPACES,
      BYMAX_AUTH_ADMIN_USERS,
      AdminAuditRunner,
      { token: MembershipService, optional: true },
      { token: WorkspaceService, optional: true },
      { token: WorkspaceAccessService, optional: true },
      { token: WorkspaceInvitationService, optional: true }
    ]
  }
]

/** The platform plane's status names and protected role, as `forRoot` registers them without `platform`. */
const PLATFORM_OPTION_PROVIDERS = [
  {
    provide: BYMAX_AUTH_ADMIN_PLATFORM_STATUSES,
    useValue: { active: 'active', suspended: 'suspended' }
  },
  {
    provide: BYMAX_AUTH_ADMIN_PLATFORM_PROTECTED_ROLE,
    inject: [BYMAX_AUTH_OPTIONS],
    useFactory: expect.any(Function)
  }
]

/** The guarded user repository the module provides for the account surface. */
const USERS_PROVIDER = {
  provide: BYMAX_AUTH_ADMIN_USERS,
  useFactory: expect.any(Function),
  inject: [BYMAX_AUTH_USER_REPOSITORY]
}

/** The guarded platform user repository the module provides, read only when the host bound one. */
const PLATFORM_USERS_PROVIDER = {
  provide: BYMAX_AUTH_ADMIN_PLATFORM_USERS,
  useFactory: expect.any(Function),
  inject: [{ token: BYMAX_AUTH_PLATFORM_USER_REPOSITORY, optional: true }]
}

/** Boots the admin module beside a main module with the platform plane on and, optionally, its repository. */
function compilePlatform(
  repository: object | undefined,
  hooks: object = {},
  setup: { admin?: object; auth?: object; hierarchy?: Record<string, string[]> } = {}
) {
  const auth = BymaxAuthModule.registerAsync({
    useFactory: () => ({
      jwt: { secret: 'xY9!kL2@mN5#pQ8$rS1%tU4^vW7&zA0B' },
      roles: { hierarchy: { MEMBER: [] }, platformHierarchy: setup.hierarchy ?? { SUPER: [] } },
      platform: { enabled: true },
      rateLimit: { enabled: false },
      ...setup.auth
    }),
    extraProviders: [
      { provide: BYMAX_AUTH_REDIS_CLIENT, useValue: {} },
      { provide: BYMAX_AUTH_USER_REPOSITORY, useValue: {} },
      { provide: BYMAX_AUTH_EMAIL_PROVIDER, useValue: completeEmailProvider() },
      { provide: BYMAX_AUTH_HOOKS, useValue: hooks },
      ...(repository === undefined
        ? []
        : [{ provide: BYMAX_AUTH_PLATFORM_USER_REPOSITORY, useValue: repository }])
    ]
  })
  return Test.createTestingModule({
    imports: [auth, BymaxAuthAdminModule.forRoot({ auth, ...setup.admin })]
  }).compile()
}

describe('BymaxAuthAdminModule platform administration', () => {
  // Scenario: a host row that carries its secrets, read through the booted module. Expected: the guarded
  // repository answers a plain copy and the service projects the safe view, so nothing replayable leaves.
  it('wires the platform repository and the password preparer', async () => {
    const row = {
      id: 'p1',
      email: 'a@b.co',
      name: 'A',
      role: 'SUPER',
      status: 'active',
      mfaEnabled: false,
      lastLoginAt: null,
      createdAt: new Date(0),
      updatedAt: new Date(0),
      passwordHash: 'HASH-SECRET'
    }
    const moduleRef = await compilePlatform({ findById: jest.fn().mockResolvedValue(row) })
    const service = moduleRef.get(PlatformAdminService)

    const view = await service.getAdministrator({ id: 'p1' }, { system: true, name: 'ops' })

    expect(JSON.stringify(view)).not.toContain('SECRET')
    expect(service.describeConfig()).toMatchObject({
      isPlatformEnabled: true,
      isRepositoryConfigured: true,
      canList: false,
      protectedRole: 'SUPER',
      roles: ['SUPER']
    })
  })

  // Scenario: the host stores the administrator and answers a row the guard cannot copy (no `passwordHash`).
  // Expected: the caller gets `auth.internal`, and the trail says the account was created, not failed.
  it('audits a create whose stored row the guard refuses as created', async () => {
    const outcomes: { outcome: string; details?: unknown }[] = []
    const create = jest.fn().mockResolvedValue({ id: 'p7', email: 'a@b.co' })
    const moduleRef = await compilePlatform(
      { create, findByEmail: jest.fn() },
      { onAdminAction: (e: { outcome: string; details?: unknown }) => void outcomes.push(e) }
    )
    const input = { email: 'a@b.co', name: 'Ada', password: 'a-long-enough-pass-1', role: 'SUPER' }

    const refused = moduleRef
      .get(PlatformAdminService)
      .createAdministrator(input, { system: true, name: 'ops' })

    await expect(refused).rejects.toMatchObject({ response: { error: { code: 'auth.internal' } } })
    expect(create).toHaveBeenCalledTimes(1)
    expect(outcomes.map((e) => e.outcome)).toEqual(['requested', 'succeeded'])
    expect(outcomes[1]?.details).toEqual({ role: 'SUPER', created: true, id: 'p7' })
  })

  // Scenario: the platform plane is on, with its own status names and protected role. Expected: the platform
  // tokens carry them, the account statuses keep their defaults, and the config reports the runtime values.
  it('resolves the platform statuses and protected role', async () => {
    const moduleRef = await compilePlatform(
      undefined,
      {},
      {
        admin: { platform: { statuses: { active: 'on' }, protectedRole: 'LOW' } },
        hierarchy: { TOP: ['LOW'], LOW: [] }
      }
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
    expect(moduleRef.get(PlatformAdminService).describeConfig()).toMatchObject({
      statuses: { active: 'on', suspended: 'suspended' },
      protectedRole: 'LOW'
    })
  })

  // Scenario: a platform hierarchy with no single top role, and no role named. Expected: boot fails, as the
  // account plane's does, naming the platform hierarchy.
  it('fails at boot when no single platform role includes every other', async () => {
    await expect(compilePlatform(undefined, {}, { hierarchy: { A: [], B: [] } })).rejects.toThrow(
      'BymaxAuthAdminModule: platform.protectedRole is not set and no single role of roles.platformHierarchy includes every other.'
    )
  })

  // Scenario: the plane is disabled, whatever `platform` says. Expected: it boots with no protected role.
  it('leaves the platform protected role unset when the plane is disabled', async () => {
    const moduleRef = await compileWith(undefined, false)

    expect(moduleRef.get(BYMAX_AUTH_ADMIN_PLATFORM_PROTECTED_ROLE)).toBeUndefined()
    expect(moduleRef.get(PlatformAdminService).describeConfig().protectedRole).toBeNull()
  })

  // Scenario: a platform repository is bound and the platform suspended status is not one the sign-in gate
  // blocks. Expected: boot fails naming both options; adding it to blockedStatuses, or binding no repository,
  // lets it boot.
  it('refuses a platform suspended status the sign-in gate does not block', async () => {
    const admin = { platform: { statuses: { suspended: 'frozen' } } }
    const repository = { findById: jest.fn() }

    await expect(compilePlatform(repository, {}, { admin })).rejects.toThrow(
      "platform.statuses.suspended ('frozen') is not in blockedStatuses"
    )
    await expect(
      compilePlatform(repository, {}, { admin, auth: { blockedStatuses: ['BANNED', 'frozen'] } })
    ).resolves.toBeDefined()
    await expect(compilePlatform(undefined, {}, { admin })).resolves.toBeDefined()
  })

  // Scenario: through `forRoot`, statuses.suspended 'held' with blockedStatuses
  // ['held'] leaves the platform default `suspended` unblocked; a plane that is off ignores a platform
  // hierarchy with no single top role. Expected: the first refuses at boot, the second boots.
  it('refuses the platform default suspended status a host never blocked, and ignores a disabled plane', async () => {
    const repository = { findById: jest.fn() }
    const admin = { statuses: { suspended: 'held' } }

    await expect(
      compilePlatform(repository, {}, { admin, auth: { blockedStatuses: ['held'] } })
    ).rejects.toThrow("platform.statuses.suspended ('suspended') is not in blockedStatuses")
    const off = await compilePlatform(
      repository,
      {},
      {
        hierarchy: { A: [], B: [] },
        auth: { platform: { enabled: false } }
      }
    )
    expect(off.get(BYMAX_AUTH_ADMIN_PLATFORM_PROTECTED_ROLE)).toBeUndefined()
  })

  // Scenario: no platform repository bound. Expected: the service still boots and reports it.
  it('boots without a platform repository', async () => {
    const moduleRef = await compilePlatform(undefined)

    expect(moduleRef.get(PlatformAdminService).describeConfig().isRepositoryConfigured).toBe(false)
  })
})

/** What `forRoot` registers, in order. */
const EXPECTED_PROVIDERS = [
  AdminAuditRunner,
  AuthAdminService,
  AuthAccountAdminService,
  AuthAuditExportService,
  AccountActions,
  AccountSessionActions,
  AccountSecurityActions,
  AccountDeletionActions,
  PlatformAdminActions,
  PlatformAdminCredentials,
  PlatformAdminService,
  TenantAdminActions,
  TenantStatusActions,
  TenantAdminService,
  ...WORKSPACE_PROVIDERS,
  {
    provide: AuthEventsAdminService,
    useFactory: expect.any(Function),
    inject: [
      BYMAX_AUTH_OPTIONS,
      { token: BYMAX_AUTH_EVENT_REPOSITORY, optional: true },
      AdminAuditRunner
    ]
  },
  {
    provide: BYMAX_AUTH_ADMIN_PROTECTED_ROLE,
    inject: [BYMAX_AUTH_OPTIONS],
    useFactory: expect.any(Function)
  },
  {
    provide: BYMAX_AUTH_ADMIN_STATUSES,
    useValue: { active: 'active', suspended: 'suspended' }
  },
  ...PLATFORM_OPTION_PROVIDERS,
  {
    provide: BYMAX_AUTH_ADMIN_DIRECTORY,
    useFactory: expect.any(Function),
    inject: [{ token: BYMAX_AUTH_USER_DIRECTORY_REPOSITORY, optional: true }]
  },
  USERS_PROVIDER,
  PLATFORM_USERS_PROVIDER
]

describe('BymaxAuthAdminModule', () => {
  // Scenario: the default registration, and a global one. Expected: it imports the registration it was
  // given, provides and exports the runner, and is global only when asked.
  it.each([
    [undefined, false],
    [false, false],
    [true, true]
  ])('registers the services against the main module (isGlobal %s)', (isGlobal, expected) => {
    const auth: DynamicModule = { module: FakeAuthModule }

    const registered = BymaxAuthAdminModule.forRoot({
      auth,
      ...(isGlobal === undefined ? {} : { isGlobal })
    })

    expect(registered).toEqual({
      module: BymaxAuthAdminModule,
      global: expected,
      imports: [auth],
      providers: EXPECTED_PROVIDERS,
      exports: [
        AdminAuditRunner,
        AuthAdminService,
        AuthAccountAdminService,
        AuthAuditExportService,
        AuthEventsAdminService,
        PlatformAdminService,
        TenantAdminService,
        WorkspaceAdminService
      ]
    })
  })

  // Scenario: booted beside a real main module whose host supplied an `onAdminAction` hook, and one that
  // supplied none. Expected: the runner resolves in both, audits through the host's hook, and fails closed
  // without one.
  it.each([
    [
      'audits through the hook the host registered',
      { onAdminAction: (e: { outcome: string }) => void seen.push(e.outcome) },
      ['requested', 'succeeded']
    ],
    ['fails closed when the host registered no hook', {}, null]
  ])('boots beside the main module and %s', async (_name, hooks, expected) => {
    seen.length = 0
    const auth = BymaxAuthModule.registerAsync({
      useFactory: () => ({
        jwt: { secret: 'xY9!kL2@mN5#pQ8$rS1%tU4^vW7&zA0B' },
        roles: { hierarchy: { MEMBER: [] } },
        rateLimit: { enabled: false }
      }),
      extraProviders: [
        { provide: BYMAX_AUTH_REDIS_CLIENT, useValue: {} },
        { provide: BYMAX_AUTH_USER_REPOSITORY, useValue: {} },
        { provide: BYMAX_AUTH_EMAIL_PROVIDER, useValue: completeEmailProvider() },
        { provide: BYMAX_AUTH_HOOKS, useValue: hooks }
      ]
    })
    const moduleRef = await Test.createTestingModule({
      imports: [auth, BymaxAuthAdminModule.forRoot({ auth })]
    }).compile()

    expect(moduleRef.get(AuthAdminService)).toBeInstanceOf(AuthAdminService)
    expect(moduleRef.get(AuthAuditExportService)).toBeInstanceOf(AuthAuditExportService)
    const call = moduleRef
      .get(AdminAuditRunner)
      .run(
        { action: 'auth.user.created', actor: { id: 'u1' }, target: { type: 'user' } },
        async () => 1
      )

    if (expected === null) await expect(call).rejects.toBeInstanceOf(AuthException)
    else await expect(call).resolves.toBe(1)
    expect(seen).toEqual(expected ?? [])
    await moduleRef.close()
  })

  // Scenario: the host binds a directory repository, and another host binds none. Expected: the account service
  // receives the repository in the first and reports none in the second.
  it.each([
    [true, { list: jest.fn(), count: jest.fn() }],
    [false, undefined]
  ])(
    'hands the directory repository to the account service (bound %s)',
    async (bound, directory) => {
      const auth = BymaxAuthModule.registerAsync({
        useFactory: () => ({
          jwt: { secret: 'xY9!kL2@mN5#pQ8$rS1%tU4^vW7&zA0B' },
          roles: { hierarchy: { MEMBER: [] } },
          rateLimit: { enabled: false }
        }),
        extraProviders: [
          { provide: BYMAX_AUTH_REDIS_CLIENT, useValue: {} },
          { provide: BYMAX_AUTH_USER_REPOSITORY, useValue: {} },
          { provide: BYMAX_AUTH_EMAIL_PROVIDER, useValue: completeEmailProvider() },
          { provide: BYMAX_AUTH_HOOKS, useValue: {} },
          ...(bound ? [{ provide: BYMAX_AUTH_USER_DIRECTORY_REPOSITORY, useValue: directory }] : [])
        ]
      })
      const moduleRef = await Test.createTestingModule({
        imports: [auth, BymaxAuthAdminModule.forRoot({ auth })]
      }).compile()

      expect(moduleRef.get(AuthAccountAdminService).describeConfig().isDirectoryConfigured).toBe(
        bound
      )
      await moduleRef.close()
    }
  )

  // Scenario: a host that uses only the admin actions, with a custom `blockedStatuses` that lacks the
  // suspended status, boots with no directory bound; with a directory bound it is refused; with the
  // default `blockedStatuses` it boots with a directory. Expected: the suspended-status check applies
  // only where the directory reads exist.
  it.each([
    ['boots with a custom blockedStatuses and no directory', ['BANNED'], false, null],
    [
      'refuses a custom blockedStatuses without the suspended status once a directory is bound',
      ['BANNED'],
      true,
      /statuses\.suspended \('suspended'\) is not in blockedStatuses/
    ],
    ['boots with the default blockedStatuses and a directory', undefined, true, null]
  ])('%s', async (_name, blocked, bound, refusal) => {
    const booted = compileWith(blocked, bound)

    if (refusal !== null) {
      await expect(booted).rejects.toThrow(refusal)
      return
    }
    const moduleRef = await booted
    expect(moduleRef.get(AuthAdminService)).toBeInstanceOf(AuthAdminService)
    await moduleRef.close()
  })

  // Scenario: a host directory whose method cannot even be read, whose answer holds a getter that throws, or
  // whose answer is not the shape it promised. Expected: the account service answers `auth.internal` for each,
  // as it does for every other repository, because it reads the directory through the same guard.
  describe('the directory is read through the guard', () => {
    const DASH = { plane: 'dashboard', userId: 'u1', tenantId: 't1', role: 'MEMBER' } as const
    const boom = (): never => {
      throw new Error('host failure')
    }

    async function serviceOver(
      directory: object,
      users: object = {},
      hooks: object = {}
    ): Promise<{
      service: AuthAccountAdminService
      close: () => Promise<void>
    }> {
      const auth = BymaxAuthModule.registerAsync({
        useFactory: () => ({
          jwt: { secret: 'xY9!kL2@mN5#pQ8$rS1%tU4^vW7&zA0B' },
          roles: { hierarchy: { MEMBER: [] } },
          rateLimit: { enabled: false }
        }),
        extraProviders: [
          { provide: BYMAX_AUTH_REDIS_CLIENT, useValue: {} },
          { provide: BYMAX_AUTH_USER_REPOSITORY, useValue: users },
          { provide: BYMAX_AUTH_EMAIL_PROVIDER, useValue: completeEmailProvider() },
          { provide: BYMAX_AUTH_HOOKS, useValue: hooks },
          { provide: BYMAX_AUTH_USER_DIRECTORY_REPOSITORY, useValue: directory }
        ]
      })
      const moduleRef = await Test.createTestingModule({
        imports: [auth, BymaxAuthAdminModule.forRoot({ auth })]
      }).compile()
      return { service: moduleRef.get(AuthAccountAdminService), close: () => moduleRef.close() }
    }

    it.each([
      [
        'count',
        (): object => ({
          list: jest.fn(),
          get count() {
            return boom()
          }
        }),
        'countUsers'
      ],
      [
        'list',
        (): object => ({
          count: jest.fn(),
          get list() {
            return boom()
          }
        }),
        'listUsers'
      ]
    ] as const)(
      'answers auth.internal when the %s method cannot be read',
      async (_n, make, call) => {
        const { service, close } = await serviceOver(make())

        await expect(service[call]({ tenantId: 't1' }, DASH)).rejects.toMatchObject({
          response: { error: { code: 'auth.internal' } }
        })
        await close()
      }
    )

    it('answers auth.internal when a count or a page holds a getter that throws', async () => {
      const counts = {
        get total() {
          return boom()
        }
      }
      const page = {
        items: [
          {
            get id() {
              return boom()
            }
          }
        ],
        nextCursor: null
      }
      const { service, close } = await serviceOver({
        count: jest.fn().mockResolvedValue(counts),
        list: jest.fn().mockResolvedValue(page)
      })

      await expect(service.countUsers({ tenantId: 't1' }, DASH)).rejects.toMatchObject({
        response: { error: { code: 'auth.internal' } }
      })
      await expect(service.listUsers({ tenantId: 't1' }, DASH)).rejects.toMatchObject({
        response: { error: { code: 'auth.internal' } }
      })
      await close()
    })

    // Scenario: a count by status or by role is a dictionary whose keys the host names, and an entry is a getter, a
    // throwing getter or not a count. Expected: a getter is read and counted, and a getter that throws or an entry that
    // is no finite non-negative number answers auth.internal, with the same on the cross-tenant count. Why: an entry
    // held by an accessor is as much a count as one held by a value, so none may be dropped or left unvalidated.
    describe('the entries of a count by key are read, whatever holds them', () => {
      const counts = (byStatus: object): object => ({
        total: 3,
        byStatus,
        byRole: {},
        emailUnverified: 0,
        mfaEnabled: 0
      })
      const calls = [
        ['countUsers', (s: AuthAccountAdminService) => s.countUsers({ tenantId: 't1' }, DASH)],
        [
          'countUsersAcrossTenants',
          (s: AuthAccountAdminService) =>
            s.countUsersAcrossTenants({}, { plane: 'platform', userId: 'p1', role: 'SUPER' })
        ]
      ] as const
      const directoryOf = (byStatus: object): object => ({
        count: jest.fn().mockResolvedValue(counts(byStatus)),
        countAcrossTenants: jest.fn().mockResolvedValue({ ...counts(byStatus), tenants: 1 })
      })

      it.each(calls)('counts an entry held by a getter, through %s', async (_n, call) => {
        const { service, close } = await serviceOver(
          directoryOf({
            get active() {
              return 3
            }
          })
        )

        await expect(call(service)).resolves.toMatchObject({ byStatus: { active: 3 } })
        await close()
      })

      it.each([
        [
          'a getter that throws',
          {
            get active(): number {
              return boom()
            }
          }
        ],
        ['a string', { active: '3' }],
        ['a negative number', { active: -1 }],
        ['a number that is not finite', { active: Infinity }],
        ['an object', { active: { n: 3 } }]
      ] as const)('answers auth.internal for an entry that is %s', async (_n, byStatus) => {
        for (const [, call] of calls) {
          const { service, close } = await serviceOver(directoryOf(byStatus))

          await expect(call(service)).rejects.toMatchObject({
            response: { error: { code: 'auth.internal' } }
          })
          await close()
        }
      })
    })

    // Scenario: the host's user repository has a method that cannot be read, and the admin module serves
    // the account detail and its configuration over it. Expected: the detail answers auth.internal through
    // the guard, and the optional `delete` is reported as wired only when the host has it.
    describe('the user repository is read through the guard', () => {
      const DASH = { plane: 'dashboard', userId: 'u1', tenantId: 't1', role: 'MEMBER' } as const

      it('answers auth.internal when findById cannot be read', async () => {
        const { service, close } = await serviceOver(
          {},
          {
            get findById() {
              throw new Error('host failure')
            }
          },
          { onAdminAction: jest.fn() }
        )

        await expect(service.getUser({ tenantId: 't1', userId: 'u1' }, DASH)).rejects.toMatchObject(
          {
            response: { error: { code: 'auth.internal' } }
          }
        )
        await close()
      })

      it.each([
        ['has', { list: jest.fn(), count: jest.fn(), deleteGuarded: jest.fn() }, true],
        ['lacks', { list: jest.fn(), count: jest.fn() }, false]
      ] as const)(
        'reports account deletion when the directory %s a deleteGuarded method',
        async (_n, directory, wired) => {
          const { service, close } = await serviceOver(directory)

          expect(service.describeConfig().isAccountDeletionConfigured).toBe(wired)
          await close()
        }
      )
    })
  })

  // Scenario: the protected role is derived from the hierarchy, named by the host, or cannot be settled.
  // Expected: the first two resolve to the role; the third refuses to boot.
  it.each([
    [
      'takes the role that includes every other',
      { OWNER: ['ADMIN'], ADMIN: [] },
      undefined,
      'OWNER',
      null
    ],
    ['takes the named role', { OWNER: ['ADMIN'], ADMIN: [] }, 'ADMIN', 'ADMIN', null],
    [
      'refuses to boot when no single role includes the others',
      { A: [], B: [] },
      undefined,
      null,
      /protectedRole is not set/
    ],
    [
      'refuses to boot for a role outside the hierarchy',
      { OWNER: ['ADMIN'], ADMIN: [] },
      'ROOT',
      null,
      /not a role of roles.hierarchy/
    ]
  ])('%s', async (_name, hierarchy, given, expected, refusal) => {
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
    const booted = Test.createTestingModule({
      imports: [
        auth,
        BymaxAuthAdminModule.forRoot({
          auth,
          ...(given === undefined ? {} : { protectedRole: given })
        })
      ]
    }).compile()
    if (refusal !== null) {
      await expect(booted).rejects.toThrow(refusal)
      return
    }
    const moduleRef = await booted
    expect(moduleRef.get(BYMAX_AUTH_ADMIN_PROTECTED_ROLE)).toBe(expected)
    expect(moduleRef.get(AccountActions)).toBeInstanceOf(AccountActions)
    await moduleRef.close()
  })
})
