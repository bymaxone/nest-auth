/**
 * @fileoverview `AuthEventsAdminService` booted through the two real modules: the admin module sees the host's event
 * repository, reads from it, audits the read, and answers `501` for a host that records no events.
 *
 * @layer Test
 */

/// <reference path="../../test/e2e/ioredis-mock.d.ts" />

import RedisMock from 'ioredis-mock'
import { Test } from '@nestjs/testing'
import type { DynamicModule } from '@nestjs/common'

import {
  BYMAX_AUTH_EMAIL_PROVIDER,
  BYMAX_AUTH_EVENT_REPOSITORY,
  BYMAX_AUTH_HOOKS,
  BYMAX_AUTH_REDIS_CLIENT,
  BYMAX_AUTH_USER_REPOSITORY
} from '@bymax-one/nest-auth'
import type { AdminAuditEvent, AuthEventRecord } from '@bymax-one/nest-auth'
import { BymaxAuthModule } from '@bymax-one/nest-auth'

import { completeEmailProvider } from '../server/__tests__/complete-email-provider'

import { AuthEventsAdminService } from './auth-events-admin.service'
import { BymaxAuthAdminModule } from './bymax-auth-admin.module'

const ADMIN = { plane: 'dashboard', userId: 'a1', role: 'ADMIN', tenantId: 't1' } as const
const QUERY = { tenantId: 't1', from: '2026-12-19T00:00:00.000Z', to: '2026-12-21T00:00:00.000Z' }
const ROW: AuthEventRecord = {
  id: 'e1',
  at: '2026-12-20T10:00:00.000Z',
  type: 'login_failed',
  plane: 'dashboard',
  tenantId: 't1',
  userId: 'u1',
  email: 'u1@example.com',
  reason: 'invalid_credentials',
  ip: '198.51.100.7',
  userAgent: 'agent',
  sessionFamily: null,
  via: null
}

/** Boots the real main module, with or without the host's event repository, and a hook that records admin actions. */
function mainModule(on: boolean, seen: AdminAuditEvent[]): DynamicModule {
  return BymaxAuthModule.registerAsync({
    useFactory: () => ({
      jwt: { secret: 'xY9!kL2@mN5#pQ8$rS1%tU4^vW7&zA0B' },
      roles: { hierarchy: { ADMIN: ['MEMBER'], MEMBER: [] } },
      rateLimit: { enabled: false },
      ...(on ? { events: { enabled: true } } : {})
    }),
    extraProviders: [
      { provide: BYMAX_AUTH_REDIS_CLIENT, useValue: new RedisMock() },
      {
        provide: BYMAX_AUTH_USER_REPOSITORY,
        useValue: { findById: async () => null, findByEmail: async () => null }
      },
      { provide: BYMAX_AUTH_EMAIL_PROVIDER, useValue: completeEmailProvider() },
      {
        provide: BYMAX_AUTH_HOOKS,
        useValue: { onAdminAction: (event: AdminAuditEvent): void => void seen.push(event) }
      },
      ...(on
        ? [
            {
              provide: BYMAX_AUTH_EVENT_REPOSITORY,
              useValue: {
                list: async () => ({ items: [ROW], nextCursor: null }),
                append: async () => undefined
              }
            }
          ]
        : [])
    ]
  })
}

describe('AuthEventsAdminService in the real modules', () => {
  describe.each([
    ['forRoot', (auth: DynamicModule) => BymaxAuthAdminModule.forRoot({ auth })],
    [
      'forRootAsync',
      (auth: DynamicModule) => BymaxAuthAdminModule.forRootAsync({ auth, useFactory: () => ({}) })
    ]
  ])('%s', (_name, admin) => {
    // Scenario: events on and a host repository bound.
    // Expected: the service reads from it, audits the read, and reports the store as configured and reachable.
    it('reads from the host repository and audits the read', async () => {
      const seen: AdminAuditEvent[] = []
      const auth = mainModule(true, seen)
      const module = await Test.createTestingModule({ imports: [auth, admin(auth)] }).compile()
      const service = module.get(AuthEventsAdminService, { strict: false })

      const page = await service.listEvents(QUERY, ADMIN)
      const config = await service.describeConfig()

      expect(page.items.map((item) => item.id)).toEqual(['e1'])
      expect(seen.map((event) => event.action)).toEqual(['auth.events.read', 'auth.events.read'])
      expect(config).toMatchObject({ isStoreConfigured: true, isStoreReachable: true })
      await module.close()
    })

    // Scenario: events off, no repository.
    // Expected: the service exists, reads answer 501 and the config reports no store.
    it('answers 501 and reports no store for a host that records no events', async () => {
      const seen: AdminAuditEvent[] = []
      const auth = mainModule(false, seen)
      const module = await Test.createTestingModule({ imports: [auth, admin(auth)] }).compile()
      const service = module.get(AuthEventsAdminService, { strict: false })

      await expect(service.listEvents(QUERY, ADMIN)).rejects.toMatchObject({ status: 501 })
      expect(await service.describeConfig()).toMatchObject({
        isStoreConfigured: false,
        isStoreReachable: false
      })
      expect(seen).toHaveLength(0)
      await module.close()
    })
  })
})
