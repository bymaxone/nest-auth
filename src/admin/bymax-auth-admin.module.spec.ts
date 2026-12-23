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
  BYMAX_AUTH_OPTIONS,
  BYMAX_AUTH_REDIS_CLIENT,
  BYMAX_AUTH_USER_DIRECTORY_REPOSITORY,
  BYMAX_AUTH_USER_REPOSITORY,
  BYMAX_AUTH_WORKSPACE_REPOSITORY,
  BymaxAuthModule,
  MembershipService,
  WorkspaceInvitationService
} from '@bymax-one/nest-auth'

import { completeEmailProvider } from '../server/__tests__/complete-email-provider'

import { AccountActions } from './account-actions'
import { AccountDeletionActions } from './account-deletion-actions'
import { AccountSecurityActions } from './account-security-actions'
import { AccountSessionActions } from './account-session-actions'
import { AuthAccountAdminService } from './account-admin.service'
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
      { token: MembershipService, optional: true },
      { token: WorkspaceInvitationService, optional: true }
    ]
  }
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
      providers: [
        AdminAuditRunner,
        AuthAdminService,
        AuthAccountAdminService,
        AccountActions,
        AccountSessionActions,
        AccountSecurityActions,
        AccountDeletionActions,
        ...WORKSPACE_PROVIDERS,
        {
          provide: BYMAX_AUTH_ADMIN_PROTECTED_ROLE,
          inject: [BYMAX_AUTH_OPTIONS],
          useFactory: expect.any(Function)
        },
        {
          provide: BYMAX_AUTH_ADMIN_STATUSES,
          useValue: { active: 'active', suspended: 'suspended' }
        },
        {
          provide: BYMAX_AUTH_ADMIN_DIRECTORY,
          useFactory: expect.any(Function),
          inject: [{ token: BYMAX_AUTH_USER_DIRECTORY_REPOSITORY, optional: true }]
        },
        {
          provide: BYMAX_AUTH_ADMIN_USERS,
          useFactory: expect.any(Function),
          inject: [BYMAX_AUTH_USER_REPOSITORY]
        }
      ],
      exports: [AdminAuditRunner, AuthAdminService, AuthAccountAdminService, WorkspaceAdminService]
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
