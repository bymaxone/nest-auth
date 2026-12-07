/**
 * @fileoverview The keys and arguments the recovered-session script is called with, and how its
 * reply is read.
 *
 * @layer Test
 */

import { Test } from '@nestjs/testing'

import { BYMAX_AUTH_OPTIONS, BYMAX_AUTH_REDIS_CLIENT } from '../bymax-auth.constants'
import { hmacSha256 } from '../crypto/secure-token'
import { AuthRedisService } from './auth-redis.service'

const HMAC_KEY = 'h'.repeat(48)

/** A key as the service sends it, under its namespace. */
function prefixed(key: string): string {
  return `auth:${key}`
}

describe('AuthRedisService.writeRecoveredSession', () => {
  const mockRedis = { eval: jest.fn() }
  let service: AuthRedisService

  beforeEach(async () => {
    jest.resetAllMocks()
    const module = await Test.createTestingModule({
      providers: [
        AuthRedisService,
        { provide: BYMAX_AUTH_REDIS_CLIENT, useValue: mockRedis },
        { provide: BYMAX_AUTH_OPTIONS, useValue: { redisNamespace: 'auth', hmacKey: HMAC_KEY } }
      ]
    }).compile()
    service = module.get(AuthRedisService)
  })

  const RECOVERED = {
    kind: 'dashboard' as const,
    tenantId: 'tenant-1',
    newHash: 'new-hash',
    newSessionJson: '{"userId":"u1","tenantId":"tenant-1"}',
    familyId: 'fam-1',
    userId: 'u1',
    refreshTtl: 604_800,
    expectedEpoch: 7
  }

  // The gate the whole script exists for: the token epoch and the session index witness that no
  // revocation has run since the rotation began, and the write and the check are one step.
  it('passes the four keys the script gates and writes on', async () => {
    mockRedis.eval.mockResolvedValue(1)

    await expect(service.writeRecoveredSession(RECOVERED)).resolves.toBe(true)

    expect(mockRedis.eval).toHaveBeenCalledWith(
      expect.stringContaining("redis.call('EXISTS', KEYS[2])"),
      4,
      prefixed('rt:new-hash'),
      prefixed(`sess:${hmacSha256('dashboard:8:tenant-1:u1', HMAC_KEY)}`),
      prefixed('fam:fam-1'),
      prefixed(`ep:${hmacSha256('dashboard:8:tenant-1:u1', HMAC_KEY)}`),
      '{"userId":"u1","tenantId":"tenant-1"}',
      '604800',
      'fam-1',
      'rt',
      'new-hash',
      '7'
    )
  })

  // `0` is the sweep: the account no longer has a session index, so a revoke-all ran between
  // the rotation script's return and this write.
  it('reports a sweep when the script refuses', async () => {
    mockRedis.eval.mockResolvedValue(0)

    await expect(service.writeRecoveredSession(RECOVERED)).resolves.toBe(false)
  })

  // `eval` answers `unknown`. A client that surfaced the Lua integer as a string would make a
  // bare `=== 1` false, reporting a successful write as a sweep and refusing a rotation whose
  // session was already stored — so the reply is narrowed rather than compared straight.
  it.each([
    ['the string "1"', '1', true],
    ['the string "0"', '0', false]
  ])('reads %s correctly', async (_label, reply, expected) => {
    mockRedis.eval.mockResolvedValue(reply)

    await expect(service.writeRecoveredSession(RECOVERED)).resolves.toBe(expected)
  })
})
