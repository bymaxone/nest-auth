/**
 * @fileoverview `BymaxAuthModule` hands the event repository the host supplied to the consumer's injector, so the admin
 * subpath reads the same instance.
 *
 * @layer Test
 */

import { Inject, Injectable } from '@nestjs/common'
import { Test } from '@nestjs/testing'

import {
  BYMAX_AUTH_EVENT_REPOSITORY,
  BYMAX_AUTH_REDIS_CLIENT,
  BYMAX_AUTH_USER_REPOSITORY
} from './bymax-auth.constants'
import { BymaxAuthModule } from './bymax-auth.module'

const validOptions = {
  jwt: { secret: 'xY9!kL2@mN5#pQ8$rS1%tU4^vW7&zA0B' },
  roles: { hierarchy: { ADMIN: ['MEMBER'], MEMBER: [] } },
  rateLimit: { clientIpSource: 'peer' as const }
}

describe('BymaxAuthModule event repository export', () => {
  // Scenario: the host supplies an event repository and a host provider injects its token.
  // Expected: it resolves to the very object the host supplied. Why: the admin subpath reads the
  // event repository from the consumer's injector, so the token must leave this module with it.
  it('should export BYMAX_AUTH_EVENT_REPOSITORY as the instance supplied by the host', async () => {
    const eventRepo = { list: jest.fn() }

    @Injectable()
    class EventRepoProbe {
      constructor(@Inject(BYMAX_AUTH_EVENT_REPOSITORY) readonly repo: unknown) {}
    }

    const module = await Test.createTestingModule({
      imports: [
        BymaxAuthModule.registerAsync({
          useFactory: () => ({ ...validOptions, events: { enabled: true } }),
          extraProviders: [
            { provide: BYMAX_AUTH_REDIS_CLIENT, useValue: { get: jest.fn() } },
            { provide: BYMAX_AUTH_USER_REPOSITORY, useValue: { findById: jest.fn() } },
            { provide: BYMAX_AUTH_EVENT_REPOSITORY, useValue: eventRepo }
          ]
        })
      ],
      providers: [EventRepoProbe]
    }).compile()

    expect(module.get(EventRepoProbe).repo).toBe(eventRepo)
  })
})
