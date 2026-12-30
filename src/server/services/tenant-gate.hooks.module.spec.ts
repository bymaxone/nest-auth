/**
 * @fileoverview The auth module builds the tenant gate once, whatever the host's hooks class
 * injects: a hooks class that injects the token verifier or the ticket service gets the services
 * with the module's gate, the gate delivers its reports to that same hooks instance, and a module
 * with no hooks provider boots and refuses nothing extra.
 *
 * @layer Test
 */

import { Inject, Injectable, Logger, Module, Scope } from '@nestjs/common'
import type { Type } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import type { TestingModule } from '@nestjs/testing'

import { createInMemoryTenantRegistry } from '../../testing/in-memory-tenant-registry'
import {
  BYMAX_AUTH_HOOKS,
  BYMAX_AUTH_REDIS_CLIENT,
  BYMAX_AUTH_TENANT_REGISTRY,
  BYMAX_AUTH_USER_REPOSITORY
} from '../bymax-auth.constants'
import { BymaxAuthModule } from '../bymax-auth.module'
import type { AdminAuditEvent } from '../interfaces/admin-audit.interface'
import { AuthTokenVerifierService } from './auth-token-verifier.service'
import { TenantGateService } from './tenant-gate.service'
import { WsTicketService } from './ws-ticket.service'

/** The report the gate writes for a tenant whose deletion instant has passed. */
const DELETION_DUE = 'auth.tenant.deletion_due'

/** Hooks of a host that keeps the ticket service, as a host that revokes sockets does. */
@Injectable()
class TicketHooks {
  readonly actions: string[] = []
  constructor(@Inject(WsTicketService) readonly service: WsTicketService) {}
  onAdminAction(event: AdminAuditEvent): void {
    this.actions.push(event.action)
  }
}

/** Hooks of a host that keeps the token verifier. */
@Injectable()
class VerifierHooks {
  readonly actions: string[] = []
  constructor(@Inject(AuthTokenVerifierService) readonly service: AuthTokenVerifierService) {}
  onAdminAction(event: AdminAuditEvent): void {
    this.actions.push(event.action)
  }
}

/** Where the two hooks classes of the same-token test record what they receive. */
const received: { own: string[]; other: string[] } = { own: [], other: [] }

/** Hooks the auth module binds. */
@Injectable()
class OwnHooks {
  onAdminAction(event: AdminAuditEvent): void {
    received.own.push(event.action)
  }
}

/** Hooks another module of the host binds under the same token. */
@Injectable()
class OtherHooks {
  onAdminAction(event: AdminAuditEvent): void {
    received.other.push(event.action)
  }
}

/** A registry holding one tenant whose scheduled deletion has passed. */
async function dueRegistry() {
  const { registry } = createInMemoryTenantRegistry()
  await registry.create({
    id: 'acme-id',
    hostLabel: 'acme',
    domains: [],
    displayName: 'Acme',
    status: 'active',
    createdAt: new Date('2026-01-01T00:00:00Z'),
    suspendedAt: null,
    deletionScheduledFor: null,
    metadata: {}
  })
  const row = await registry.findById('acme-id')
  await registry.update?.('acme-id', row?.version ?? 0, {
    status: 'pending_deletion',
    deletionScheduledFor: new Date(Date.now() - 1000)
  })
  return registry
}

async function boot(hooks?: Type<unknown>, other?: Type<unknown>): Promise<TestingModule> {
  const registry = await dueRegistry()
  const auth = BymaxAuthModule.registerAsync({
    useFactory: () =>
      ({
        jwt: { secret: 'xY9!kL2@mN5#pQ8$rS1%tU4^vW7&zA0B' },
        roles: { hierarchy: { ADMIN: ['MEMBER'], MEMBER: [] } },
        rateLimit: { clientIpSource: 'peer' as const },
        tenants: { mode: 'observe' as const }
      }) as never,
    extraProviders: [
      {
        provide: BYMAX_AUTH_REDIS_CLIENT,
        useValue: {
          ping: jest.fn().mockResolvedValue('PONG'),
          get: jest.fn().mockResolvedValue(null),
          set: jest.fn().mockResolvedValue('OK'),
          eval: jest.fn().mockResolvedValue(1)
        }
      },
      {
        provide: BYMAX_AUTH_USER_REPOSITORY,
        useValue: { findById: jest.fn().mockResolvedValue(null) }
      },
      { provide: BYMAX_AUTH_TENANT_REGISTRY, useValue: registry },
      ...(hooks ? [{ provide: BYMAX_AUTH_HOOKS, useClass: hooks }] : [])
    ] as never
  })

  // A module of the host that binds the token under its own hooks, registered after the auth module.
  @Module({ providers: other ? [{ provide: BYMAX_AUTH_HOOKS, useClass: other }] : [] })
  class Other {}
  @Module({ imports: other ? [auth, Other] : [auth] })
  class Host {}

  const app = await Test.createTestingModule({ imports: [Host] }).compile()
  await app.init()
  return app
}

/** Hooks declared request scoped, which a singleton gate cannot hold. */
@Injectable({ scope: Scope.REQUEST })
class RequestHooks {
  onAdminAction(): void {}
}

/** Hooks declared transient, which a singleton gate cannot hold either. */
@Injectable({ scope: Scope.TRANSIENT })
class TransientHooks {
  onAdminAction(): void {}
}

describe('the tenant gate beside a hooks class of the host', () => {
  let warn: jest.SpyInstance

  beforeEach(() => {
    jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined)
    warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined)
  })

  it.each([
    ['the ticket service', TicketHooks, WsTicketService],
    ['the token verifier', VerifierHooks, AuthTokenVerifierService]
  ] as const)(
    'gives the gate to the service and delivers its report when the hooks inject %s',
    async (_name, Hooks, Service) => {
      const app = await boot(Hooks)
      const gate = app.get(TenantGateService, { strict: false })
      const hooks = app.get<TicketHooks | VerifierHooks>(BYMAX_AUTH_HOOKS, { strict: false })

      expect(Reflect.get(app.get(Service, { strict: false }), 'tenantGate')).toBe(gate)
      await gate.assertUsable('acme-id')

      expect(hooks.actions).toEqual([DELETION_DUE])
    }
  )

  it('boots with no hooks provider, and a refusal throws nothing extra', async () => {
    const app = await boot()
    const gate = app.get(TenantGateService, { strict: false })

    expect(Reflect.get(app.get(WsTicketService, { strict: false }), 'tenantGate')).toBe(gate)
    expect(Reflect.get(app.get(AuthTokenVerifierService, { strict: false }), 'tenantGate')).toBe(
      gate
    )
    await expect(gate.assertUsable('acme-id')).resolves.toBeUndefined()
    expect(warn.mock.calls.filter((call) => String(call[0]).includes('not a singleton'))).toEqual(
      []
    )
  })

  it('delivers to the hooks of the auth module when another module binds the token later', async () => {
    received.own = []
    received.other = []
    const app = await boot(OwnHooks, OtherHooks)
    const gate = app.get(TenantGateService, { strict: false })

    await gate.assertUsable('acme-id')

    expect(received).toEqual({ own: [DELETION_DUE], other: [] })
  })

  it.each([
    ['request scoped', RequestHooks],
    ['transient', TransientHooks]
  ])(
    'boots with %s hooks, throws nothing extra, and says the report cannot go',
    async (_name, hooks) => {
      const app = await boot(hooks)
      const gate = app.get(TenantGateService, { strict: false })

      await expect(gate.assertUsable('acme-id')).resolves.toBeUndefined()
      await gate.assertUsable('acme-id')
      const said = warn.mock.calls.filter((call) => String(call[0]).includes('not a singleton'))
      expect(said.map((call) => call[0])).toEqual([
        'BYMAX_AUTH_HOOKS is not a singleton provider, so the tenant gate cannot deliver ' +
          'auth.tenant.deletion_due to it. Declare the hooks class without a request or transient scope.'
      ])
    }
  )
})
