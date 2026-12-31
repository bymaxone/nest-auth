/**
 * @fileoverview How the session service reads a stored detail record that is valid JSON but not an
 * object.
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
import { SessionService } from './session.service'
import { hooksRefProvider } from '../__tests__/hooks-ref-of'

const redis = {
  get: jest.fn(),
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

/** JSON text that parses to a value with no `createdAt`: `null`, a number, a string. */
const NOT_AN_OBJECT = [['null'], ['42'], ['"text"']]

/** A service over the mocked store. */
async function serviceOverStore(): Promise<SessionService> {
  const module = await Test.createTestingModule({
    providers: [
      SessionService,
      { provide: AuthRedisService, useValue: redis },
      { provide: BYMAX_AUTH_OPTIONS, useValue: options },
      { provide: GUARDED_USER_REPOSITORY, useValue: { findById: jest.fn() } },
      hooksRefProvider({})
    ]
  }).compile()
  return module.get(SessionService)
}

describe('SessionService stored detail that is not an object', () => {
  beforeEach(() => {
    jest.clearAllMocks()
  })

  // Scenario: the old detail record parses to `null` or a scalar. Expected: the rotation reads no
  // createdAt from it and stamps the current time, as it does for a missing record.
  it.each(NOT_AN_OBJECT)(
    'stamps the current time on rotation when the old record is the JSON value %s',
    async (stored) => {
      redis.get.mockResolvedValue(stored)
      const service = await serviceOverStore()

      const before = Date.now()
      await service.rotateSession(sha256('old'), sha256('new'), '1.2.3.4', 'Browser')
      const after = Date.now()

      const args = redis.eval.mock.calls[0] as [string, string[], string[]]
      const written = JSON.parse(args[2][0] as string) as { createdAt: number }
      expect(written.createdAt).toBeGreaterThanOrEqual(before)
      expect(written.createdAt).toBeLessThanOrEqual(after)
    }
  )

  // Scenario: one of six listed sessions has such a detail record, over a limit of five. Expected:
  // it ranks oldest and is the one ended, like a missing or unparseable record.
  it.each(NOT_AN_OBJECT)(
    'ranks a session whose detail is the JSON value %s oldest when the limit is exceeded',
    async (stored) => {
      const hashes = Array.from({ length: 6 }, (_, i) => sha256(`stored-json-${i}`))
      redis.smembers.mockResolvedValue(hashes.map((h) => `rt:${h}`))
      redis.get.mockImplementation((key: string) => {
        const index = hashes.indexOf(key.replace(/^sd:/, ''))
        return Promise.resolve(index === 0 ? stored : JSON.stringify({ createdAt: index * 100 }))
      })
      const service = await serviceOverStore()

      await service.createSession({
        userId: 'user-1',
        tenantId: 'tenant-1',
        rawRefreshToken: 'raw-refresh-token',
        ip: '127.0.0.1',
        userAgent: 'jest'
      })

      expect(redis.del).toHaveBeenCalledWith(`rt:${hashes[0]}`)
    }
  )
})
