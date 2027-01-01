/**
 * @fileoverview The epoch a grace recovery is written and signed under, on both planes.
 *
 * @layer Test
 */

import { createHash } from 'node:crypto'

import { JwtService } from '@nestjs/jwt'
import { Test } from '@nestjs/testing'

import { TokenManagerService } from './token-manager.service'
import { BYMAX_AUTH_HOOKS, BYMAX_AUTH_OPTIONS } from '../bymax-auth.constants'
import { AUTH_ERROR_CODES } from '../errors/auth-error-codes'
import { AuthRedisService } from '../redis/auth-redis.service'
import { hooksRefProvider } from '../__tests__/hooks-ref-of'

const redis = {
  get: jest.fn(),
  set: jest.fn(),
  eval: jest.fn(),
  sadd: jest.fn(),
  srem: jest.fn(),
  expire: jest.fn(),
  getUserTokenEpoch: jest.fn(),
  rotateRefreshSession: jest.fn(),
  writeRecoveredSession: jest.fn()
}
const jwt = { sign: jest.fn() }
const options = {
  tenants: { mode: 'off' },
  jwt: {
    accessExpiresIn: '15m',
    accessCookieMaxAgeMs: 900_000,
    refreshExpiresInDays: 7,
    refreshGraceWindowSeconds: 30,
    algorithm: 'HS256',
    secret: 'test-jwt-secret-for-hmac-that-is-at-least-32-chars-long'
  },
  hmacKey: 'h'.repeat(48),
  previousHmacKeys: [],
  sessions: { enabled: false }
}
const HELD_HASH = createHash('sha256').update('old-refresh', 'utf8').digest('hex')
const SUCCESSOR = 'a'.repeat(64)

/** A session record of the given owner. */
function sessionOf(userId: string, tenantId: string): string {
  return JSON.stringify({
    userId,
    tenantId,
    role: 'member',
    device: 'Browser',
    ip: '1.2.3.4',
    createdAt: new Date().toISOString(),
    mfaEnabled: false,
    familyId: '4d6e1c2a-8b3f-4a5e-9c7d-0e1f2a3b4c5d'
  })
}

const PLANES = [
  {
    plane: 'dashboard',
    pointer: 'rp',
    owner: ['user-1', 'tenant-1'],
    record: sessionOf('user-1', 'tenant-1'),
    reissue: (service: TokenManagerService) =>
      service.reissueTokens('old-refresh', '1.2.3.4', 'Browser')
  },
  {
    plane: 'platform',
    pointer: 'prp',
    owner: ['admin-1', undefined],
    record: sessionOf('admin-1', ''),
    reissue: (service: TokenManagerService) =>
      service.reissuePlatformTokens('old-refresh', '1.2.3.4', 'Browser')
  }
] as const

describe('TokenManagerService grace recovery epoch', () => {
  let service: TokenManagerService

  beforeEach(async () => {
    jest.resetAllMocks()
    jwt.sign.mockReturnValue('jwt')
    redis.get.mockResolvedValue(null)
    redis.getUserTokenEpoch.mockResolvedValue(0)
    redis.writeRecoveredSession.mockResolvedValue(true)
    const module = await Test.createTestingModule({
      providers: [
        TokenManagerService,
        { provide: JwtService, useValue: jwt },
        { provide: BYMAX_AUTH_OPTIONS, useValue: options },
        { provide: AuthRedisService, useValue: redis },
        hooksRefProvider({})
      ]
    }).compile()
    service = module.get(TokenManagerService)
  })

  // The epoch the recovered session is written under and stamped with is the one read before the
  // rotation script, from the record the grace pointer holds.
  it.each(PLANES)(
    'recovers a $plane session under the epoch read before the rotation script',
    async ({ plane, pointer, owner, record, reissue }) => {
      const order: string[] = []
      redis.get.mockImplementation(async (key: string) =>
        key === `${pointer}:${HELD_HASH}` ? `${SUCCESSOR}:${record}` : null
      )
      redis.getUserTokenEpoch.mockImplementation(async () => {
        order.push('epoch')
        return 4
      })
      redis.rotateRefreshSession.mockImplementation(async () => {
        order.push('rotate')
        return { kind: 'grace', sessionJson: record }
      })

      await reissue(service)

      expect(order).toEqual(['epoch', 'rotate'])
      expect(redis.getUserTokenEpoch).toHaveBeenCalledWith(...owner, plane)
      expect(redis.writeRecoveredSession).toHaveBeenCalledWith(
        expect.objectContaining({ expectedEpoch: 4 })
      )
      expect(jwt.sign.mock.calls[0]?.[0]).toMatchObject({ epoch: 4 })
    }
  )

  // A pointer that holds no session record is refused before the rotation script, like a stored
  // session that does not parse.
  it('refuses a grace pointer that holds no session record', async () => {
    redis.get.mockImplementation(async (key: string) =>
      key.startsWith('rp:') ? `${SUCCESSOR}:not-json` : null
    )

    await expect(service.reissueTokens('old-refresh', '1.2.3.4', 'Browser')).rejects.toMatchObject({
      response: { error: { code: AUTH_ERROR_CODES.REFRESH_TOKEN_INVALID } }
    })
    expect(redis.rotateRefreshSession).not.toHaveBeenCalled()
  })

  // A pointer whose record names a user and no tenant is refused before the rotation script, which
  // would consume the pointer and leave the retry with nothing to recover from.
  it('refuses a grace pointer whose record names no tenant, and leaves it in place', async () => {
    redis.get.mockImplementation(async (key: string) =>
      key === `rp:${HELD_HASH}` ? `${SUCCESSOR}:${sessionOf('user-1', '')}` : null
    )

    await expect(service.reissueTokens('old-refresh', '1.2.3.4', 'Browser')).rejects.toMatchObject({
      response: { error: { code: AUTH_ERROR_CODES.REFRESH_TOKEN_INVALID } }
    })

    expect(redis.rotateRefreshSession).not.toHaveBeenCalled()
    expect(redis.writeRecoveredSession).not.toHaveBeenCalled()
  })

  // With neither a stored session nor a pointer there is no account to read an epoch for.
  it('passes epoch 0 and reads no epoch when there is no grace pointer', async () => {
    redis.rotateRefreshSession.mockResolvedValue({
      kind: 'grace',
      sessionJson: sessionOf('user-1', 'tenant-1')
    })

    await service.reissueTokens('old-refresh', '1.2.3.4', 'Browser')

    expect(redis.getUserTokenEpoch).not.toHaveBeenCalled()
    expect(redis.writeRecoveredSession).toHaveBeenCalledWith(
      expect.objectContaining({ expectedEpoch: 0 })
    )
  })
})
