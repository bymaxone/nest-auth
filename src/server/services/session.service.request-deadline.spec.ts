/**
 * @fileoverview A session registration the host's deadline already cut evicts no session and
 * fires no hook.
 * @layer Test
 */

import { Test } from '@nestjs/testing'

import {
  BYMAX_AUTH_HOOKS,
  BYMAX_AUTH_OPTIONS,
  GUARDED_USER_REPOSITORY
} from '../bymax-auth.constants'
import { AuthRedisService } from '../redis/auth-redis.service'
import { underDeadline } from '../utils/request-deadline'
import { SessionService } from './session.service'

const redis = {
  get: jest.fn().mockResolvedValue(null),
  set: jest.fn().mockResolvedValue(undefined),
  del: jest.fn().mockResolvedValue(1),
  srem: jest.fn().mockResolvedValue(1),
  smembers: jest.fn().mockResolvedValue([]),
  eval: jest.fn().mockResolvedValue(1),
  pruneExpiredGraceMembers: jest.fn().mockResolvedValue(0),
  readSessionOwner: jest.fn().mockResolvedValue({})
}
const options = {
  hmacKey: 'test-hmac-key',
  jwt: { accessExpiresIn: '15m', refreshExpiresInDays: 7 },
  sessions: { enabled: true, defaultMaxSessions: 5, evictionStrategy: 'fifo' }
}
const hooks = { onNewSession: jest.fn() }
const params = {
  userId: 'user-1',
  tenantId: 'tenant-1',
  rawRefreshToken: 'raw-refresh-token',
  ip: '127.0.0.1',
  userAgent: 'jest'
}

describe('SessionService.createSession under a request deadline', () => {
  let service: SessionService

  beforeEach(async () => {
    jest.clearAllMocks()
    const module = await Test.createTestingModule({
      providers: [
        SessionService,
        { provide: AuthRedisService, useValue: redis },
        { provide: BYMAX_AUTH_OPTIONS, useValue: options },
        { provide: GUARDED_USER_REPOSITORY, useValue: { findById: jest.fn() } },
        { provide: BYMAX_AUTH_HOOKS, useValue: hooks }
      ]
    }).compile()
    service = module.get(SessionService)
  })

  // Scenario: the deadline aborted before the registration. Expected: it rejects with the host's
  // reason and the store is not read for eviction. Why: the client was told the login failed, so
  // it must not cost another session.
  it('refuses to enforce the limit once the deadline aborted', async () => {
    const controller = new AbortController()
    const reason = new Error('Request deadline exceeded')
    controller.abort(reason)

    await expect(
      underDeadline(controller.signal, () => service.createSession(params))
    ).rejects.toBe(reason)

    expect(redis.smembers).not.toHaveBeenCalled()
    expect(redis.del).not.toHaveBeenCalled()
  })

  // Scenario: a live deadline, and none. Expected: the limit is enforced both times.
  it('enforces the limit while the deadline has not passed, and outside a request', async () => {
    await underDeadline(new AbortController().signal, () => service.createSession(params))
    await service.createSession(params)

    expect(redis.smembers).toHaveBeenCalledTimes(2)
  })
})
