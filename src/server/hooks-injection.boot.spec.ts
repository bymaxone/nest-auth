/**
 * @fileoverview A hooks class may inject any library service. Every holder of the hooks, built
 * by the real module under every controller switch, reads the one instance the host's provider
 * produced, whatever the form of that provider, and a hooks provider a singleton cannot hold is
 * refused at boot with a message that names the token.
 *
 * @layer Test
 */

/// <reference path="../../test/e2e/ioredis-mock.d.ts" />

import { Injectable, Module, Scope } from '@nestjs/common'
import type { DynamicModule, Provider, Type } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import type { TestingModule } from '@nestjs/testing'
import RedisMock from 'ioredis-mock'

import { createInMemoryPlatformUserStore, createInMemoryWorkspaceStore } from '../testing'
import { completeEmailProvider } from './__tests__/complete-email-provider'
import { MemoryApiKeyRepository, PEPPER } from './services/__tests__/api-key-fixtures'
import {
  BYMAX_AUTH_API_KEY_REPOSITORY,
  BYMAX_AUTH_EMAIL_PROVIDER,
  BYMAX_AUTH_HOOKS,
  BYMAX_AUTH_MEMBERSHIP_REPOSITORY,
  BYMAX_AUTH_PLATFORM_USER_REPOSITORY,
  BYMAX_AUTH_REDIS_CLIENT,
  BYMAX_AUTH_USER_REPOSITORY,
  BYMAX_AUTH_WORKSPACE_REPOSITORY
} from './bymax-auth.constants'
import { BymaxAuthModule } from './bymax-auth.module'
import type { AdminAuditEvent } from './interfaces/admin-audit.interface'

const MFA_KEY = 'AQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQE='

/** The classes that read the hooks, by name: each must be found holding the host's instance. */
const HOLDERS = [
  'ApiKeyGuard',
  'OAuthService',
  'AccountDeletionCancelService',
  'AccountDeletionService',
  'ApiKeyService',
  'AuthService',
  'EmailChangeService',
  'InvitationService',
  'MfaChallengeService',
  'MfaManagementService',
  'MfaService',
  'PasswordResetService',
  'PasswordSetService',
  'PlatformAuthService',
  'ProfileService',
  'SessionService',
  'TokenManagerService',
  'WorkspaceEventsService',
  'WorkspaceInvitationAcceptService',
  'WorkspaceService',
  'TenantGateService'
]

/** What the hooks class of a host keeps when it injects every service of the auth module. */
interface HostHooks {
  readonly services: readonly unknown[]
  onAdminAction(event: AdminAuditEvent): void
}

/** Options that switch on every feature a holder belongs to. */
const FULL_OPTIONS = {
  jwt: { secret: 'xY9!kL2@mN5#pQ8$rS1%tU4^vW7&zA0B' },
  roles: {
    hierarchy: { ADMIN: ['MEMBER'], MEMBER: [] },
    platformHierarchy: { SUPER_ADMIN: [] }
  },
  rateLimit: { enabled: false },
  mfa: { encryptionKey: MFA_KEY, issuer: 'TestApp' },
  sessions: { enabled: true },
  apiKeys: { enabled: true, pepper: PEPPER, scopes: ['read', 'admin'] },
  invitations: { enabled: true },
  platform: { enabled: true },
  oauth: {
    google: {
      clientId: 'id',
      clientSecret: 'secret',
      callbackUrl: 'https://app.example.com/callback'
    }
  },
  workspaces: {
    enabled: true,
    roles: { hierarchy: { owner: ['viewer'], viewer: [] }, ownerRole: 'owner' }
  }
}

const FULL_CONTROLLERS = {
  mfa: true,
  sessions: true,
  platform: true,
  oauth: true,
  invitations: true,
  emailChange: true,
  workspaces: true,
  workspaceInvitations: true,
  accountDeletion: true,
  profile: true
}

/** The providers the full module needs from the host. */
function hostProviders(): Provider[] {
  const workspaces = createInMemoryWorkspaceStore()
  return [
    { provide: BYMAX_AUTH_REDIS_CLIENT, useValue: new RedisMock() },
    {
      provide: BYMAX_AUTH_USER_REPOSITORY,
      useValue: {
        findById: jest.fn(),
        findByEmail: jest.fn(),
        delete: jest.fn(),
        updateProfile: jest.fn()
      }
    },
    {
      provide: BYMAX_AUTH_EMAIL_PROVIDER,
      useValue: completeEmailProvider({
        sendEmailChangeVerification: jest.fn(),
        sendWorkspaceInvitation: jest.fn()
      })
    },
    {
      provide: BYMAX_AUTH_PLATFORM_USER_REPOSITORY,
      useValue: createInMemoryPlatformUserStore({ emailTaken: () => new Error('taken') })
    },
    { provide: BYMAX_AUTH_WORKSPACE_REPOSITORY, useValue: workspaces.workspaces },
    { provide: BYMAX_AUTH_MEMBERSHIP_REPOSITORY, useValue: workspaces.memberships },
    { provide: BYMAX_AUTH_API_KEY_REPOSITORY, useValue: new MemoryApiKeyRepository() }
  ]
}

/** How the host binds its hooks. */
type Binding = (services: Type<unknown>[]) => Provider

const BINDINGS: Array<[string, Binding]> = [
  [
    'a factory',
    (services) => ({
      provide: BYMAX_AUTH_HOOKS,
      inject: services,
      useFactory: (...injected: unknown[]): HostHooks => ({
        services: injected,
        onAdminAction: () => undefined
      })
    })
  ],
  [
    'a class',
    (services) => {
      @Injectable()
      class Hooks {
        constructor(...injected: unknown[]) {
          this.services = injected
        }
        readonly services: readonly unknown[]
        onAdminAction(): void {}
      }
      Reflect.defineMetadata(
        'self:paramtypes',
        services.map((service, index) => ({ index, param: service })),
        Hooks
      )
      return { provide: BYMAX_AUTH_HOOKS, useClass: Hooks }
    }
  ]
]

/** The classes among a dynamic module's providers. */
function classProviders(module: DynamicModule): Type<unknown>[] {
  return (module.providers ?? []).filter((p): p is Type<unknown> => typeof p === 'function')
}

/** The `hooks` a service reads, for the services that read any. */
function hooksOf(service: unknown): unknown {
  const holder = service as { hooks?: unknown; hooksRef?: { get(): unknown } }
  return holder.hooksRef?.get() ?? holder.hooks
}

/** Boots the full module with the host's hooks injecting every class provider of the module. */
async function bootFull(binding: Binding): Promise<{ app: TestingModule; hooks: HostHooks }> {
  const build = (services: Type<unknown>[]) =>
    BymaxAuthModule.registerAsync({
      useFactory: () => FULL_OPTIONS as never,
      controllers: FULL_CONTROLLERS,
      extraProviders: [...hostProviders(), binding(services)]
    })
  const services = classProviders(build([]))
  const app = await Test.createTestingModule({ imports: [build(services)] }).compile()
  await app.init()
  return { app, hooks: app.get<HostHooks>(BYMAX_AUTH_HOOKS, { strict: false }) }
}

describe('hooks injected into the services of the auth module', () => {
  describe.each(BINDINGS)('a hooks provider bound as %s that injects every service', (_n, bind) => {
    // Scenario: the host's hooks inject every class provider of the module, all features on.
    // Expected: each holder reads the instance the provider produced, not an empty slot.
    it('hands every holder of the hooks the host instance', async () => {
      const { app, hooks } = await bootFull(bind)
      const holders = hooks.services.filter(
        (s) => hooksOf(s) !== undefined || 'hooks' in (s as object) || 'hooksRef' in (s as object)
      )
      const found = new Set(holders.map((s) => (s as object).constructor.name))

      for (const name of HOLDERS) expect(found).toContain(name)
      for (const holder of holders) expect(hooksOf(holder)).toBe(hooks)
      await app.close()
    })
  })

  describe('a hooks provider a singleton cannot hold', () => {
    /** Hooks that are request scoped. */
    @Injectable({ scope: Scope.REQUEST })
    class RequestHooks {
      onAdminAction(): void {}
    }
    /** Hooks that are transient. */
    @Injectable({ scope: Scope.TRANSIENT })
    class TransientHooks {
      onAdminAction(): void {}
    }
    /** A request-scoped provider the hooks depend on. */
    @Injectable({ scope: Scope.REQUEST })
    class PerRequest {}
    /** Singleton-looking hooks with a request-scoped dependency. */
    @Injectable()
    class DependentHooks {
      constructor(readonly dep: PerRequest) {}
      onAdminAction(): void {}
    }

    const OPTIONS = {
      jwt: { secret: 'xY9!kL2@mN5#pQ8$rS1%tU4^vW7&zA0B' },
      roles: { hierarchy: { ADMIN: ['MEMBER'], MEMBER: [] } },
      rateLimit: { enabled: false }
    }

    async function boot(provider: Provider): Promise<TestingModule> {
      const auth = BymaxAuthModule.registerAsync({
        useFactory: () => OPTIONS as never,
        extraProviders: [
          { provide: BYMAX_AUTH_REDIS_CLIENT, useValue: new RedisMock() },
          { provide: BYMAX_AUTH_USER_REPOSITORY, useValue: { findById: jest.fn() } },
          PerRequest,
          provider
        ]
      })
      const app = await Test.createTestingModule({ imports: [auth] }).compile()
      await app.init()
      return app
    }

    // Scenario: the hooks are request scoped, transient, or depend on a request-scoped provider.
    // Expected: init rejects with a message that names BYMAX_AUTH_HOOKS.
    it.each([
      ['request scoped', { provide: BYMAX_AUTH_HOOKS, useClass: RequestHooks }],
      ['transient', { provide: BYMAX_AUTH_HOOKS, useClass: TransientHooks }],
      [
        'dependent on a request-scoped provider',
        { provide: BYMAX_AUTH_HOOKS, useClass: DependentHooks }
      ]
    ] as Array<[string, Provider]>)('refuses hooks that are %s', async (_name, provider) => {
      await expect(boot(provider)).rejects.toThrow(/must be a singleton provider/)
    })
  })

  describe('the lookup', () => {
    /** Hooks the auth module binds. */
    @Injectable()
    class OwnHooks {
      onAdminAction(): void {}
    }
    /** Hooks another module of the host binds under the same token. */
    @Injectable()
    class OtherHooks {
      onAdminAction(): void {}
    }

    // Scenario: a second module binds the same token after the auth module.
    // Expected: every holder still reads the auth module's own binding.
    it('reads the binding of the auth module, never another module’s', async () => {
      const auth = BymaxAuthModule.registerAsync({
        useFactory: () =>
          ({
            jwt: { secret: 'xY9!kL2@mN5#pQ8$rS1%tU4^vW7&zA0B' },
            roles: { hierarchy: { ADMIN: ['MEMBER'], MEMBER: [] } },
            rateLimit: { enabled: false }
          }) as never,
        extraProviders: [
          { provide: BYMAX_AUTH_REDIS_CLIENT, useValue: new RedisMock() },
          { provide: BYMAX_AUTH_USER_REPOSITORY, useValue: { findById: jest.fn() } },
          { provide: BYMAX_AUTH_HOOKS, useClass: OwnHooks }
        ]
      })
      @Module({ providers: [{ provide: BYMAX_AUTH_HOOKS, useClass: OtherHooks }] })
      class Other {}
      const app = await Test.createTestingModule({ imports: [auth, Other] }).compile()
      await app.init()
      const { AuthService } = await import('./services/auth.service')
      const service = app.get(AuthService, { strict: false })

      expect(hooksOf(service)).toBeInstanceOf(OwnHooks)
      await app.close()
    })
  })
})
