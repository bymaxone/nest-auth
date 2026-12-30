/**
 * @fileoverview The module wires the tenant gate into the services that read a credential, and a host
 * hooks class that injects one of those services still boots: the gate injects the hooks, so a service
 * that injects the gate and is itself injected by the hooks would close a provider cycle.
 *
 * @layer Test
 */

import { Inject, Injectable, Logger, Module } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import type { TestingModule } from '@nestjs/testing'

import {
  BYMAX_AUTH_HOOKS,
  BYMAX_AUTH_REDIS_CLIENT,
  BYMAX_AUTH_USER_REPOSITORY
} from '../bymax-auth.constants'
import { BymaxAuthModule } from '../bymax-auth.module'
import { AuthTokenVerifierService } from './auth-token-verifier.service'
import { TenantGateService } from './tenant-gate.service'
import { WsTicketService } from './ws-ticket.service'

/** Hooks of a host that keeps a reference to the ticket service, as a host that revokes sockets does. */
@Injectable()
class HostHooks {
  constructor(@Inject(WsTicketService) readonly tickets: WsTicketService) {}
}

async function boot(withHooks: boolean): Promise<TestingModule> {
  const auth = BymaxAuthModule.registerAsync({
    useFactory: () =>
      ({
        jwt: { secret: 'xY9!kL2@mN5#pQ8$rS1%tU4^vW7&zA0B' },
        roles: { hierarchy: { ADMIN: ['MEMBER'], MEMBER: [] } },
        rateLimit: { clientIpSource: 'peer' as const },
        tenants: { mode: 'off' as const }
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
      ...(withHooks ? [{ provide: BYMAX_AUTH_HOOKS, useClass: HostHooks }] : [])
    ] as never
  })

  @Module({ imports: [auth] })
  class Host {}

  const app = await Test.createTestingModule({ imports: [Host] }).compile()
  await app.init()
  return app
}

describe('the tenant gate of the services that read a credential', () => {
  beforeEach(() => {
    jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined)
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined)
  })

  it('is the gate of the module in the token verifier and the ticket service', async () => {
    const app = await boot(false)
    const gate = app.get(TenantGateService, { strict: false })

    expect(Reflect.get(app.get(AuthTokenVerifierService, { strict: false }), 'tenantGate')).toBe(
      gate
    )
    expect(Reflect.get(app.get(WsTicketService, { strict: false }), 'tenantGate')).toBe(gate)
  })

  it('boots when the hooks of the host inject the ticket service', async () => {
    const app = await boot(true)
    const hooks = app.get<HostHooks>(BYMAX_AUTH_HOOKS, { strict: false })

    expect(hooks.tickets).toBe(app.get(WsTicketService, { strict: false }))
  })
})
