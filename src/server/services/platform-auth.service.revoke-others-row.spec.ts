/**
 * @fileoverview `PlatformAuthService.revokeOtherPlatformSessions` and its `sessions_revoked` row: the
 * row of the sessions the sweep ended is stored once they are gone, and a refused append is raised
 * after the sweep, never instead of it.
 *
 * @layer Test
 */

import { Test } from '@nestjs/testing'

import {
  BYMAX_AUTH_HOOKS,
  BYMAX_AUTH_OPTIONS,
  GUARDED_PLATFORM_USER_REPOSITORY
} from '../bymax-auth.constants'
import { AuthRedisService } from '../redis/auth-redis.service'
import { AuthEventsRecorder } from './auth-events.recorder'
import { BruteForceService } from './brute-force.service'
import { PasswordService } from './password.service'
import { PlatformAuthService } from './platform-auth.service'
import { TokenManagerService } from './token-manager.service'
import { hooksRefProvider } from '../__tests__/hooks-ref-of'

const SID = '11111111-2222-4333-8444-555555555555'
const redis = {
  smembers: jest.fn(),
  readSessionOwner: jest.fn(),
  revokeSessionsAndBumpEpoch: jest.fn(),
  bumpUserTokenEpoch: jest.fn()
}

/** An event store whose `settle` stores nothing, or refuses with `refuse`. */
function store(refuse?: Error): { events: AuthEventsRecorder; settle: jest.Mock } {
  const settle = jest.fn(async (_row: unknown) => {
    if (refuse) throw refuse
  })
  const events = Object.assign(Object.create(AuthEventsRecorder.prototype) as AuthEventsRecorder, {
    settle
  })
  return { events, settle }
}

/** A service over the stubbed Redis, with `events` as its event store. */
async function build(events: AuthEventsRecorder): Promise<PlatformAuthService> {
  const module = await Test.createTestingModule({
    providers: [
      PlatformAuthService,
      { provide: BYMAX_AUTH_OPTIONS, useValue: { hmacKey: 'k'.repeat(32), platform: {} } },
      { provide: GUARDED_PLATFORM_USER_REPOSITORY, useValue: {} },
      { provide: PasswordService, useValue: {} },
      { provide: TokenManagerService, useValue: {} },
      { provide: BruteForceService, useValue: {} },
      { provide: AuthRedisService, useValue: redis },
      hooksRefProvider({ onSessionsRevoked: jest.fn() }),
      { provide: AuthEventsRecorder, useValue: events }
    ]
  }).compile()
  return module.get(PlatformAuthService)
}

describe('PlatformAuthService.revokeOtherPlatformSessions — the sessions_revoked row', () => {
  beforeEach(() => {
    jest.resetAllMocks()
    redis.smembers.mockResolvedValue(['prt:a', 'prt:b'])
    redis.readSessionOwner.mockImplementation((key: string) =>
      Promise.resolve({
        userId: 'admin-1',
        tenantId: undefined,
        familyId: key === 'prt:b' ? SID : 'other-family'
      })
    )
    redis.revokeSessionsAndBumpEpoch.mockResolvedValue({ epoch: 2, revoked: ['a'] })
  })

  // Scenario: the sweep spares the caller's session and ends another. Expected: one row of the
  // platform plane, naming the administrator and the reason, stored once the sweep ran.
  it('stores one row for the sessions the sweep ended', async () => {
    const { events, settle } = store()
    const service = await build(events)

    await service.revokeOtherPlatformSessions('admin-1', SID)

    expect(settle).toHaveBeenCalledTimes(1)
    expect(settle.mock.calls[0]?.[0]).toMatchObject({
      type: 'sessions_revoked',
      plane: 'platform',
      userId: 'admin-1',
      reason: 'other_sessions_revoked'
    })
    expect(redis.revokeSessionsAndBumpEpoch.mock.invocationCallOrder[0]).toBeLessThan(
      settle.mock.invocationCallOrder[0]!
    )
  })

  // Scenario: the store refuses the row. Expected: the store's own error reaches the caller, and the
  // sweep had already run, so the other sessions are gone when it does.
  it('raises the refusal of the row after the other sessions were ended', async () => {
    const refused = new Error('append refused')
    const { events, settle } = store(refused)
    const service = await build(events)

    await expect(service.revokeOtherPlatformSessions('admin-1', SID)).rejects.toBe(refused)

    expect(redis.revokeSessionsAndBumpEpoch).toHaveBeenCalledTimes(1)
    expect(redis.revokeSessionsAndBumpEpoch.mock.invocationCallOrder[0]).toBeLessThan(
      settle.mock.invocationCallOrder[0]!
    )
  })
})
