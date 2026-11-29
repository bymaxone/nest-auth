/**
 * @fileoverview The scripts that revoke, and the calls that run them.
 *
 * @layer Test
 */

import { Test } from '@nestjs/testing'

import { BYMAX_AUTH_OPTIONS, BYMAX_AUTH_REDIS_CLIENT } from '../bymax-auth.constants'
import { AuthRedisService } from './auth-redis.service'
import { BUMP_EPOCH_LUA, REVOKE_FAMILY_LUA, SET_REVOCATION_LUA } from './revocation-scripts'

const mockRedis = { get: jest.fn(), set: jest.fn(), smembers: jest.fn(), eval: jest.fn() }
const options = { redisNamespace: 'auth', hmacKey: 'test-hmac-key' }

describe('writes that revoke', () => {
  let service: AuthRedisService

  beforeEach(async () => {
    jest.clearAllMocks()
    const module = await Test.createTestingModule({
      providers: [
        AuthRedisService,
        { provide: BYMAX_AUTH_REDIS_CLIENT, useValue: mockRedis },
        { provide: BYMAX_AUTH_OPTIONS, useValue: options }
      ]
    }).compile()
    service = module.get(AuthRedisService)
  })

  // Scenario: an access entry. Expected: written by the script a server at its memory limit still
  // runs, under the namespace, and never by a plain SET.
  it('writes a revocation entry by script, under the namespace', async () => {
    mockRedis.eval.mockResolvedValue('OK')

    await service.setRevocation('rv:jti-1', '1', 90)

    expect(mockRedis.eval).toHaveBeenCalledWith(SET_REVOCATION_LUA, 1, 'auth:rv:jti-1', '1', '90')
    expect(mockRedis.set).not.toHaveBeenCalled()
  })

  // Scenario: a removal that carries its entry. Expected: the entry is a second key of the one
  // script, with its lifetime as the last argument.
  it('removes a family and writes its entry in one script', async () => {
    mockRedis.smembers.mockResolvedValue(['h1'])
    mockRedis.get.mockResolvedValue(null)
    mockRedis.eval.mockResolvedValue([])

    await service.revokeFamily('fam-1', 'dashboard', { key: 'rvs:fam-1', ttlSeconds: 360 })

    expect(mockRedis.eval).toHaveBeenCalledWith(
      REVOKE_FAMILY_LUA,
      2,
      'auth:fam:fam-1',
      'auth:rvs:fam-1',
      'auth',
      'rt',
      'sd',
      '',
      '360'
    )
  })

  // Scenario: a server over its memory limit. Expected: each script frees memory before it adds
  // any, which is what such a server asks of the first write of a script.
  it.each([
    ['an entry', SET_REVOCATION_LUA],
    ['the epoch', BUMP_EPOCH_LUA]
  ])('opens the script that writes %s with an expiry on its own key', (_name, script) => {
    expect(script.trimStart().startsWith("redis.call('EXPIRE', KEYS[1]")).toBe(true)
  })
})
