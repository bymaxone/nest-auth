/**
 * @fileoverview A stored session detail that is the JSON value `null`.
 *
 * `null` parses without error and reads no field, so a record holding it must rank as the oldest
 * and list as unreadable, the same as an absent or malformed one.
 * @layer Test
 */

import { Test } from '@nestjs/testing'

import {
  BYMAX_AUTH_HOOKS,
  BYMAX_AUTH_OPTIONS,
  GUARDED_USER_REPOSITORY
} from '../bymax-auth.constants'
import { sha256 } from '../crypto/secure-token'
import { AuthRedisService } from '../redis/auth-redis.service'
import { parseStoredDetail } from '../utils/session-detail'
import { SessionService } from './session.service'
import { hooksRefProvider } from '../__tests__/hooks-ref-of'

const OLD = sha256('null-detail-old')
const NEW = sha256('null-detail-new')

const redis = {
  get: jest.fn().mockResolvedValue('null'),
  set: jest.fn().mockResolvedValue(undefined),
  del: jest.fn().mockResolvedValue(1),
  srem: jest.fn().mockResolvedValue(1),
  smembers: jest.fn(),
  eval: jest.fn().mockResolvedValue(1),
  pruneExpiredGraceMembers: jest.fn().mockResolvedValue(0),
  readSessionOwner: jest.fn().mockResolvedValue({})
}

const options = {
  hmacKey: 'test-hmac-key',
  jwt: { accessExpiresIn: '15m', refreshExpiresInDays: 7 },
  sessions: { enabled: true, defaultMaxSessions: 5, evictionStrategy: 'fifo' }
}

async function build(): Promise<SessionService> {
  const module = await Test.createTestingModule({
    providers: [
      SessionService,
      { provide: AuthRedisService, useValue: redis },
      { provide: BYMAX_AUTH_OPTIONS, useValue: options },
      { provide: GUARDED_USER_REPOSITORY, useValue: { findById: jest.fn() } },
      hooksRefProvider({ onSessionEvicted: jest.fn() })
    ]
  }).compile()
  return module.get(SessionService)
}

describe('a session detail record that is JSON null', () => {
  afterEach(() => {
    jest.clearAllMocks()
    redis.get.mockResolvedValue('null')
  })

  // Scenario: the detail of the session being rotated holds `null`.
  // Expected: the new detail is written with the current time as its creation time.
  // Why: a record with no creation time cannot carry one over, the same as an absent record.
  it('rotates as if the record were absent', async () => {
    const service = await build()
    const before = Date.now()

    await service.rotateSession(OLD, NEW, '127.0.0.1', 'jest')

    const written = JSON.stringify(redis.eval.mock.calls)
    expect(Number(/createdAt\\":(\d+)/.exec(written)?.[1])).toBeGreaterThanOrEqual(before)
  })

  // Scenario: six sessions are over a limit of five and every detail holds `null`.
  // Expected: the session is still created and one is evicted.
  // Why: an unreadable detail ranks every session as oldest; it must not stop the limit being enforced.
  it('ranks as oldest when the limit is enforced', async () => {
    const service = await build()
    const hashes = Array.from({ length: 6 }, (_, i) => sha256(`null-detail-${i}`))
    redis.smembers.mockResolvedValue(hashes.map((hash) => `rt:${hash}`))

    await service.createSession({
      userId: 'user-1',
      tenantId: 'tenant-1',
      rawRefreshToken: 'raw-refresh-token',
      ip: '127.0.0.1',
      userAgent: 'jest'
    })

    expect(redis.del).toHaveBeenCalledWith(`rt:${hashes[0]}`)
  })

  // Scenario: a stored detail holding `null` is parsed for the listing.
  // Expected: it is refused.
  // Why: it lacks every field the listing shows.
  it('is refused by the listing parser', () => {
    expect(parseStoredDetail('null')).toBeNull()
  })
})
