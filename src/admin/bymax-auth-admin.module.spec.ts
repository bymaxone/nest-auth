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
  BYMAX_AUTH_REDIS_CLIENT,
  BYMAX_AUTH_USER_DIRECTORY_REPOSITORY,
  BYMAX_AUTH_USER_REPOSITORY,
  BymaxAuthModule
} from '@bymax-one/nest-auth'

import { completeEmailProvider } from '../server/__tests__/complete-email-provider'

import { AuthAccountAdminService } from './account-admin.service'
import { AdminAuditRunner } from './admin-audit-runner'
import { BYMAX_AUTH_ADMIN_STATUSES } from './admin-options'
import { AuthAdminService } from './auth-admin.service'
import { BymaxAuthAdminModule } from './bymax-auth-admin.module'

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
        {
          provide: BYMAX_AUTH_ADMIN_STATUSES,
          useValue: { active: 'active', suspended: 'suspended' }
        }
      ],
      exports: [AdminAuditRunner, AuthAdminService, AuthAccountAdminService]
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
})
