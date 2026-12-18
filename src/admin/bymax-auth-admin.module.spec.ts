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
  BYMAX_AUTH_USER_REPOSITORY,
  BymaxAuthModule
} from '@bymax-one/nest-auth'

import { completeEmailProvider } from '../server/__tests__/complete-email-provider'

import { AdminAuditRunner } from './admin-audit-runner'
import { AuthAdminService } from './auth-admin.service'
import { BymaxAuthAdminModule } from './bymax-auth-admin.module'

@Module({})
class FakeAuthModule {}

/** The outcomes the hook of the booted module saw. */
const seen: string[] = []

describe('BymaxAuthAdminModule', () => {
  // Scenario: the default registration, and a global one. Expected: it imports the registration it was
  // given, provides and exports the runner, and is global only when asked.
  it.each([
    [undefined, false],
    [false, false],
    [true, true]
  ])('registers the runner against the main module (isGlobal %s)', (isGlobal, expected) => {
    const auth: DynamicModule = { module: FakeAuthModule }

    const registered = BymaxAuthAdminModule.forRoot({
      auth,
      ...(isGlobal === undefined ? {} : { isGlobal })
    })

    expect(registered).toEqual({
      module: BymaxAuthAdminModule,
      global: expected,
      imports: [auth],
      providers: [AdminAuditRunner, AuthAdminService],
      exports: [AdminAuditRunner, AuthAdminService]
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
})
